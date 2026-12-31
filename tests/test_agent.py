"""Drives the whole loop with a scripted model, so the control flow is tested without one."""

import json

import httpx
import pytest

from goldseam.agent import REVIEW, Limits
from goldseam.github import GitHubError, Issue, parse_issue_url
from goldseam.jury import solve
from goldseam.llm import LLM, LLMError, Reply, ToolCall

ISSUE = Issue(
    "me/tiny", 1, "last() ignores default", "last([], 5) gives None", "https://github.com/me/tiny/issues/1", "HEAD"
)
TEST = "from tiny import last\n\ndef test_default():\n    assert last([], default=5) == 5\n"


class Script:
    """Plays back a fixed list of tool calls."""

    tokens_in = tokens_out = 0
    review = ""  # what the second look at a test sends back

    def __init__(self, *calls):
        self.calls, self.seen = list(calls), []

    def usage(self):
        return {}

    def chat(self, messages, tools=None, max_tokens=0):
        self.seen.append((messages[-1]["content"], [t["function"]["name"] for t in tools or []]))
        if not tools:
            return Reply("Because the default was ignored.", [], {})
        if messages[0]["content"] == REVIEW:
            return Reply("", [ToolCall("r", "write_test", {"code": self.review})] if self.review else [], {})
        if not self.calls:
            return Reply("I am done.", [], {})
        name, args = self.calls.pop(0)
        return Reply("", [ToolCall("1", name, args)], {"role": "assistant", "content": ""})


def run(work, *calls, tries=1, **limits):
    work.checkout = work.install = lambda: None
    events, llm = [], Script(*calls)
    return solve(ISSUE, work, llm, events.append, Limits(**limits), tries), events, llm


def test_full_repair(work):
    out, events, _ = run(
        work,
        ("search", {"query": "def last"}),
        ("write_test", {"code": TEST}),
        ("edit_file", {"path": "tiny.py", "old": "        return None", "new": "        return default"}),
        ("check_fix", {}),
    )
    assert out.verdict == "verified"
    assert "+        return default" in out.patch
    assert out.summary
    assert [e["ok"] for e in events if e["kind"] == "gate"] == [True, True]


def test_nothing_can_be_edited_before_the_bug_is_proven(work):
    out, events, _ = run(work, ("edit_file", {"path": "tiny.py", "old": "return None", "new": "return default"}))
    assert out.verdict == "unproven"
    assert out.patch == ""
    assert "not available now" in next(e["text"] for e in events if e["kind"] == "result")


def test_claiming_success_in_words_is_not_success(work):
    out, _, _ = run(work, ("write_test", {"code": TEST}))
    assert out.verdict == "reproduced"


def test_bad_arguments_are_reported_not_raised(work):
    out, events, _ = run(work, ("search", {}), ("read_file", {"path": "../../secret"}))
    texts = [e["text"] for e in events if e["kind"] == "result"]
    assert "Missing argument" in texts[0]
    assert "inside the repository" in texts[1]
    assert out.verdict == "unproven"


def test_repeating_the_same_call_is_blocked(work):
    _, events, _ = run(work, *[("search", {"query": "last"})] * 3)
    assert "already ran" in [e["text"] for e in events if e["kind"] == "result"][-1]


def test_step_limit(work):
    out, _, _ = run(work, *[("search", {"query": str(i)}) for i in range(9)], reproduce_steps=4)
    assert out.verdict == "unproven"
    assert out.steps == 4


@pytest.mark.parametrize("url", ["https://github.com/a/b/issues/12", "github.com/a/b/issues/12#issuecomment-1"])
def test_issue_links(url):
    assert parse_issue_url(url) == ("a/b", 12)


@pytest.mark.parametrize(
    "url", ["https://github.com/a/b/pull/12", "https://evil.com/github.com/a/b/issues/1", "a/b#1", ""]
)
def test_other_links_are_refused(url):
    with pytest.raises(GitHubError):
        parse_issue_url(url)


def fake_llm(handler):
    return LLM("local", _client=httpx.Client(base_url="http://x", transport=httpx.MockTransport(handler)))


def test_llm_retries_when_rate_limited(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda _: None)
    answers = iter([httpx.Response(429), httpx.Response(200, json={"choices": [{"message": {"content": "hi"}}]})])
    assert fake_llm(lambda _: next(answers)).chat([]).text == "hi"


def test_llm_does_not_retry_a_rejected_request():
    seen = []
    with pytest.raises(LLMError, match="400"):
        fake_llm(lambda r: seen.append(r) or httpx.Response(400, text="bad")).chat([])
    assert len(seen) == 1


def test_llm_survives_malformed_tool_arguments():
    call = {"id": "1", "function": {"name": "search", "arguments": "{not json"}}
    reply = fake_llm(lambda _: httpx.Response(200, json={"choices": [{"message": {"tool_calls": [call]}}]})).chat([])
    assert reply.tool_calls[0].error
    assert json.dumps(reply.message)


def test_other_names_for_the_line_numbers_are_understood(work):
    _, events, _ = run(
        work,
        ("read_file", {"path": "tiny.py", "line_start": 4, "line_end": 5}),
        ("read_file", {"path": "tiny.py", "offset": 4}),
    )
    first, second = [e for e in events if e["kind"] == "result"][:2]
    assert "lines 4 to 5" in first["text"]
    assert not second["ok"] and "offset" in second["text"]


@pytest.mark.parametrize("code", ["tool_use_failed", "output_parse_failed"])
def test_a_malformed_tool_call_refused_by_the_provider_is_asked_for_again(code):
    answers = iter(
        [
            httpx.Response(400, json={"error": {"code": code}}),
            httpx.Response(200, json={"choices": [{"message": {"content": "hi"}}]}),
        ]
    )
    assert fake_llm(lambda _: next(answers)).chat([]).text == "hi"


def test_a_reply_that_stays_malformed_is_handed_back_as_plain_text():
    error = {"code": "output_parse_failed", "failed_generation": "We need to see last."}
    llm = fake_llm(lambda _: httpx.Response(400, json={"error": error}))
    reply = llm.chat([], tools=[{"type": "function"}])
    assert reply.text == "We need to see last." and not reply.tool_calls
    with pytest.raises(LLMError):
        llm.chat([])  # without tools the text would be taken for an answer


def test_an_attempt_that_keeps_failing_is_stopped(work):
    wrong = [
        ("edit_file", {"path": "tiny.py", "old": f"return {a}", "new": f"return {b}"})
        for a, b in (("None", "1"), ("1", "2"), ("2", "3"))
    ]
    steps = [step for edit in wrong for step in (edit, ("check_fix", {}))]
    out, _, _ = run(work, ("write_test", {"code": TEST}), *steps, *steps, failed_checks=3)
    assert out.verdict == "reproduced"
    assert "3 fixes failed" in out.reason
    assert out.steps == 7


def test_every_request_fits_a_tight_plan(work):
    (long, sizes) = "def last(x):\n" + "    pass  # filler\n" * 400, []
    work.read = lambda *_: long
    calls = [("read_file", {"path": "tiny.py", "start": n}) for n in range(1, 15)]
    script = Script(*calls)
    chat = script.chat
    script.chat = lambda m, *a: sizes.append(sum(len(str(x)) for x in m) // 4) or chat(m, *a)
    work.checkout = work.install = lambda: None
    solve(ISSUE, work, script, lambda _: None, Limits(steps=14, context_tokens=4500), 1)
    assert max(sizes) <= 4600
