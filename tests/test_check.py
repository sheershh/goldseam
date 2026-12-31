"""A fix written elsewhere is judged by tests that were written without seeing it."""

from dataclasses import asdict

import httpx
import pytest
from test_agent import ISSUE, TEST, Script, fake_llm

from goldseam import cli, github, summary
from goldseam.agent import Limits
from goldseam.check import check, split
from goldseam.github import GitHubError, linked_issue, parse_pull_url
from goldseam.llm import LLMError
from goldseam.runner import known_fixes
from goldseam.workspace import names_in

OTHER = "from tiny import last\n\ndef test_zero():\n    assert last([], 0) == 0\n"
GUESS = "from tiny import last\n\ndef test_text():\n    assert last([], 5) == '5'\n"


def patch(work, *edits, tests=""):
    """A git diff with these edits, made in the repository and then taken back."""
    from goldseam import workspace

    for old, new in edits:
        work.edit("tiny.py", old, new)
    if tests:
        workspace.write_file(work.box, f"{workspace.REPO}/tests/test_tiny.py", tests)
    text = work.diff()
    work.reset()
    return text


GOOD = ("        return None", "        return default")
USELESS = ("Return the last item", "Return the final item")
BREAKS_FIRST = ("    return items[0]", "    return items[1]")


def judge(work, fix, *tests, **limits):
    work.checkout = work.install = lambda: None
    events, llm = [], Script(*[("write_test", {"code": t}) for t in tests])
    result = check(ISSUE, {"fix": fix}, work, llm, events.append, Limits(**limits))
    return result["reports"]["fix"], events, llm


def test_a_right_fix_holds(work):
    report, _, _ = judge(work, patch(work, GOOD), TEST, OTHER)
    assert report.verdict == "holds"
    assert [e.ok for e in report.exams] == [True, True]
    assert all(e.before for e in report.exams)


def test_a_fix_that_only_fails_the_new_tests_is_left_to_a_person(work):
    report, _, _ = judge(work, patch(work, USELESS), TEST, OTHER)
    assert report.verdict == "unclear"
    assert "still fail" in report.reason
    assert report.exams[0].after


def test_a_fix_that_breaks_something_else_does_not_hold(work):
    report, _, _ = judge(work, patch(work, GOOD, BREAKS_FIRST), TEST, OTHER)
    assert report.verdict == "fails"
    assert report.broke == ["tests.test_tiny::test_first"]
    assert report.detail


def test_a_break_counts_even_without_new_tests(work):
    report, _, _ = judge(work, patch(work, BREAKS_FIRST))
    assert report.verdict == "fails"


def test_disagreement_without_a_third_test_is_unclear(work):
    report, _, _ = judge(work, patch(work, GOOD), TEST, GUESS)
    assert report.verdict == "unclear"


def test_a_third_test_settles_a_disagreement(work):
    fix = patch(work, GOOD)
    assert judge(work, fix, TEST, GUESS, OTHER)[0].verdict == "holds"
    assert judge(work, fix, TEST, GUESS, GUESS)[0].verdict == "unclear"


def test_one_test_is_not_enough(work):
    report, _, _ = judge(work, patch(work, GOOD), TEST)
    assert report.verdict == "unclear"
    assert "Only 1" in report.reason


def test_a_third_attempt_makes_up_for_a_failed_one(work):
    weak = [("search", {"query": str(i)}) for i in range(2)]
    work.checkout = work.install = lambda: None
    llm = Script(*weak, ("write_test", {"code": TEST}), ("write_test", {"code": OTHER}))
    result = check(ISSUE, {"fix": patch(work, GOOD)}, work, llm, lambda _: None, Limits(reproduce_steps=2))
    assert [e.verdict for e in result["exams"]] == ["unproven", "proven", "proven"]
    assert result["reports"]["fix"].verdict == "holds"


def test_older_tests_the_fix_rewrites_are_left_to_a_person(work):
    changed = "from tiny import first\n\n\ndef test_first():\n    assert first([1, 2]) == 2\n"
    report, _, _ = judge(work, patch(work, GOOD, BREAKS_FIRST, tests=changed), TEST, OTHER)
    assert report.verdict == "holds"
    assert report.review == ["tests.test_tiny::test_first"]
    assert report.broke == []


@pytest.mark.parametrize(
    "bad", ["hello", "", "diff --git a/tiny.py b/tiny.py\n--- a/tiny.py\n+++ b/tiny.py\n@@ -90,1 +90,1 @@\n-x\n+y\n"]
)
def test_a_patch_that_does_not_apply_is_an_error_not_a_verdict(work, bad):
    report, _, _ = judge(work, bad, TEST, OTHER)
    assert report.verdict == "error"


def test_several_fixes_share_the_tests_and_not_each_other(work):
    work.checkout = work.install = lambda: None
    fixes = {"bad": patch(work, USELESS), "good": patch(work, GOOD), "worse": patch(work, BREAKS_FIRST)}
    llm = Script(("write_test", {"code": TEST}), ("write_test", {"code": OTHER}))
    result = check(ISSUE, fixes, work, llm, lambda _: None)
    assert {k: r.verdict for k, r in result["reports"].items()} == {"bad": "unclear", "good": "holds", "worse": "fails"}


def test_the_model_never_sees_the_fix_and_cannot_edit(work):
    _, _, llm = judge(work, patch(work, ("        return None", "        return default  # SECRET")), TEST, OTHER)
    assert "SECRET" not in str(llm.seen)
    assert all("edit_file" not in tools for _, tools in llm.seen)


def test_split_sorts_source_from_tests():
    diff = "diff --git a/tests/test_a.py b/tests/test_a.py\n+1\ndiff --git a/src/a.py b/src/a.py\n+2\n"
    assert split(diff) == ("diff --git a/src/a.py b/src/a.py\n+2\n", ["src/a.py"], ["tests/test_a.py"])


def test_the_issue_leads_to_the_code(work):
    assert names_in("`last` is wrong, see tiny.last([], 5) and last()")[0] == "last"
    assert "def last" in work.mentioned("last() ignores default", 4000)
    assert work.mentioned("last() ignores default", 10) == ""


@pytest.mark.parametrize(
    ("text", "issue"),
    [
        ("Fixes #12", 12), ("this closes: #7.", 7), ("Resolves me/tiny#3", 3), ("see #4", None),
        ("fixes https://github.com/me/tiny/issues/9", 9), ("Fixes other/repo#5", None), ("<!-- Fixes #1 -->", None),
        ("prefixes #8", None),
    ],
)  # fmt: skip
def test_linked_issue(text, issue):
    assert linked_issue("me/tiny", text) == issue


def test_a_pull_request_is_compared_with_where_it_started(monkeypatch):
    def answer(path, accept=""):
        if "compare" in path:
            return httpx.Response(200, json={"merge_base_commit": {"sha": "start"}})
        if accept.endswith("diff"):
            return httpx.Response(200, text="diff --git a/a b/a\n")
        return httpx.Response(
            200, json={"title": "t", "body": "Fixes #2", "base": {"sha": "moved"}, "head": {"sha": "new"}}
        )

    monkeypatch.setattr(github, "_get", answer)
    pull = github.fetch_pull("https://github.com/me/tiny/pull/3")
    assert (pull.base, pull.issue, pull.patch) == ("start", 2, "diff --git a/a b/a\n")
    with pytest.raises(GitHubError):
        parse_pull_url("https://github.com/me/tiny/issues/3")


OK = {"choices": [{"message": {"content": "hi"}}]}


def test_llm_waits_for_room_instead_of_being_refused(monkeypatch):
    slept = []
    monkeypatch.setattr("time.sleep", slept.append)
    headers = {"x-ratelimit-remaining-tokens": "1000", "x-ratelimit-limit-tokens": "8000"}
    llm = fake_llm(lambda _: httpx.Response(200, json=OK, headers=headers))
    llm.chat([], max_tokens=2000)
    assert slept == []
    llm.chat([], max_tokens=2000)
    assert 7 < slept[0] < 9  # about 1,000 tokens short, at 8,000 a minute
    assert llm.usage()["waited"] > 7


def test_llm_says_when_the_daily_limit_is_used_up(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda _: pytest.fail("should not wait"))
    with pytest.raises(LLMError, match="20 minutes"):
        fake_llm(lambda _: httpx.Response(429, headers={"retry-after": "1200"})).chat([])


def test_recorded_fixes_keep_what_is_known_of_them():
    case = {"maintainer_diff": "m"}
    tries = [
        {"n": 1, "patch": "", "verdict": "unproven", "judge": {"solved": False}},
        {"n": 2, "patch": "p", "verdict": "verified", "judge": {"solved": False}},
    ]
    patches, truth = known_fixes(case, {"outcome": {"attempts": tries}})
    assert patches == {"maintainers": "m", "attempt-2": "p"}
    assert truth["attempt-2"] == {"right": False, "claimed": True}


def test_the_summary_shows_the_evidence_and_cannot_be_hijacked(work):
    fix = patch(work, GOOD, BREAKS_FIRST)
    report, _, _ = judge(work, fix, TEST + "\n# ``` </details> [click](http://x)\n", OTHER)
    report.reason = "<img src=x> [a](b)"
    run = {"reports": {"fix": asdict(report)}, "issue": ISSUE.as_dict(), "seconds": 90, "model": "m"}
    text = summary.page(run)
    assert text.startswith("## The fix does not hold")
    assert "<img" not in text.replace("\\<img", "")
    assert "````python" in text
    assert "test\\_first" in text
    assert "1.5 minutes" in text


def test_a_pull_request_without_an_issue_is_explained(monkeypatch, tmp_path):
    monkeypatch.setattr(cli, "fetch_pull", lambda _: github.Pull("me/tiny", 3, "start", "", None))
    monkeypatch.setattr(cli.env, "load", lambda: None)
    page = tmp_path / "summary.md"
    assert cli.main(["check", "--pr", "https://github.com/me/tiny/pull/3", "--summary", str(page)]) == 2
    assert "does not name an issue" in page.read_text()


def test_a_partial_fix_says_which_part_is_missing(work):
    both = TEST + "\ndef test_first_of_none():\n    from tiny import first\n    assert first([]) is None\n"
    report, _, _ = judge(work, patch(work, GOOD), both, both)
    assert report.verdict == "unclear"
    assert "part of what the issue asks" in report.reason
    assert report.exams[0].cases == {"test_default": True, "test_first_of_none": False}
    run = {"reports": {"fix": asdict(report)}, "issue": ISSUE.as_dict(), "seconds": 9, "model": "m"}
    assert "| test\\_first\\_of\\_none | Fails |" in summary.page(run)


def test_a_chained_comparison_is_a_broken_test(work):
    slip = "from tiny import last\n\n\ndef test_default():\n    assert last([], 5) == None is False\n"
    report, events, _ = judge(work, patch(work, GOOD), slip, TEST, OTHER)
    gates = [e for e in events if e["kind"] == "gate"]
    assert "two comparisons" in gates[0]["detail"]
    assert report.verdict == "holds"


def test_a_test_that_asserts_the_bug_is_refused(work):
    bug = TEST + "\ndef test_now():\n    assert last([], 5) is None\n"
    report, events, _ = judge(work, patch(work, GOOD), bug, TEST, OTHER)
    gates = [e for e in events if e["kind"] == "gate"]
    assert "test_now" in gates[0]["reason"]
    assert report.verdict == "holds"


@pytest.mark.parametrize(
    "line", ["assert last([], 5) == '\\%'", "import pytest; pytest.raises(ValueError, msg='x').__enter__()"]
)
def test_a_test_with_its_own_mistake_is_refused(work, line):
    gate = work.gate_reproduction(f"from tiny import last\n\ndef test_x():\n    {line}\n", strict=True)
    assert not gate.ok
    assert "itself is broken" in gate.reason


def test_a_review_can_correct_a_test_but_not_disarm_it(work):
    work.checkout = work.install = lambda: None
    fix = {"fix": patch(work, GOOD)}
    for review, kept in ((TEST, TEST), ("def test_x():\n    assert True\n", GUESS)):
        llm = Script(("write_test", {"code": GUESS}))
        llm.review = review
        assert check(ISSUE, fix, work, llm, lambda _: None)["exams"][0].test == kept


def test_a_check_lists_what_else_the_fix_changes(work):
    greedy = patch(work, GOOD, ("        return items[-1]", "        return items[-1] or default"))
    got, _, _ = judge(work, greedy, TEST, OTHER)
    assert got.verdict == "holds"  # it informs the reader, and never alters the verdict
    assert got.tried and got.changed
    assert all(c["before"] != c["after"] for c in got.changes)


def test_a_model_that_fails_after_one_good_test_leaves_a_doubt_not_an_error(work):
    work.checkout = work.install = lambda: None
    good = Script(("write_test", {"code": TEST}))
    answers, good.review_done = good.chat, False

    def chat(*args, **kwargs):
        if good.review_done and not good.calls:
            raise LLMError("HTTP 500")
        good.review_done = not good.calls
        return answers(*args, **kwargs)

    good.chat = chat
    result = check(ISSUE, {"fix": patch(work, GOOD)}, work, good, lambda _: None)
    report = result["reports"]["fix"]
    assert [e.verdict for e in result["exams"]] == ["proven", "error", "error"]
    assert report.verdict == "unclear" and len(report.exams) == 1
