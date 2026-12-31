import json

import httpx
import pytest

from goldseam import live
from goldseam.github import Issue

ISSUE = Issue("a/b", 1, "t", "b", "u", "sha")


def site(refuse=0):
    got, left = [], [refuse]

    def answer(request):
        assert request.headers["authorization"] == "Bearer tok"
        if left[0]:
            left[0] -= 1
            return httpx.Response(500)
        got.append(json.loads(request.content))
        return httpx.Response(200)

    return got, httpx.Client(transport=httpx.MockTransport(answer))


def outcome(verdict, *reasons):
    return {"outcome": {"verdict": verdict, "reason": reasons[0], "attempts": [{"reason": r} for r in reasons]}} | {
        "model": "m",
        "usage": {},
    }


@pytest.mark.parametrize("refuse", [0, 2])
def test_events_arrive_once_in_order_and_before_the_end(refuse, monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "x")
    got, client = site(refuse)

    def mend(issue, llm, sandbox, limits, on_event, second):
        assert second.model != llm.model
        for n in range(95):
            on_event({"n": n})
        return outcome("verified", "ok")

    live.work(ISSUE, live.Reporter("http://site/x", "tok", client, pause=0), mend=mend)
    assert [e["n"] for body in got[:-1] for e in body["events"]] == list(range(95))
    assert [body["from"] for body in got[:-1]] == [0, 40, 80]
    assert got[-1]["end"]["run"]["outcome"]["verdict"] == "verified"


def test_a_crash_is_reported_without_its_details(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "x")
    got, client = site()

    def mend(*_, **__):
        raise ValueError("secret inside")

    live.work(ISSUE, live.Reporter("http://site/x", "tok", client, pause=0), mend=mend)
    assert got == [{"end": {"problem": "error"}}]


def test_a_used_up_limit_is_not_a_result_about_the_bug():
    cut = "groq's limit is used up for another 14 minutes."
    assert live.ending(outcome("unproven", "x", cut)) == {"problem": "limit"}
    assert live.ending(outcome("error", "HTTP 500"))["problem"] == "error"
    assert "run" in live.ending(outcome("verified", "ok", cut))
    assert "run" in live.ending(outcome("reproduced", "not fixed"))


def checked(verdict, reason="ok", *exams):
    report = {"verdict": verdict, "reason": reason}
    return {"model": "m", "baseline_passed": 5, "reports": {"fix": report}, "exams": [{"reason": r} for r in exams]}


def test_a_check_goes_the_same_way(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "x")
    got, client = site()

    def look(issue, patches, llm, sandbox, limits, on_event, second):
        assert patches == {"fix": "diff"} and second.model != llm.model
        on_event({"n": 0})
        return checked("holds")

    live.examine(ISSUE, "diff", live.Reporter("http://site/x", "tok", client, pause=0), look=look)
    assert got[-1]["end"]["run"]["check"] == {"verdict": "holds", "reason": "ok", "baseline_passed": 5}


def test_a_check_cut_short_gives_no_verdict_but_a_break_still_counts():
    cut = "groq's limit is used up for another 14 minutes."
    assert live.ending_check(checked("unclear", "x", cut)) == {"problem": "limit"}
    assert live.ending_check(checked("error", "no"))["problem"] == "error"
    assert live.ending_check(checked("fails", "x", cut))["run"]["check"]["verdict"] == "fails"
