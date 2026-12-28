"""A fix only counts when a separate attempt's test agrees with it."""

import pytest
from test_agent import ISSUE, TEST, Script, run

from goldseam.agent import Limits
from goldseam.jury import solve
from goldseam.sandbox import lifetime

EDIT = {"path": "tiny.py", "old": "        return None", "new": "        return default"}
# Asserts the bug's fix and also a detail nobody asked for, then bends the code to match.
SELF_SERVING = "from tiny import last\n\ndef test_default():\n    assert last([], default=5) == '5'\n"
BENT = {**EDIT, "new": "        return str(default)"}


def attempt(test, edit):
    return [("write_test", {"code": test}), ("edit_file", edit), ("check_fix", {})]


def crosses(events):
    return [(e["patch"], e["test"], e["ok"]) for e in events if e["kind"] == "cross"]


def test_two_that_agree_are_enough(work):
    out, events, _ = run(work, *attempt(TEST, EDIT), *attempt(TEST, EDIT), tries=3)
    assert out.verdict == "verified"
    assert len(out.attempts) == 2
    assert crosses(events) == [(2, 1, True), (1, 2, True)]


def test_a_self_serving_fix_is_outvoted(work):
    out, _, _ = run(work, *attempt(SELF_SERVING, BENT), *attempt(TEST, EDIT), *attempt(TEST, EDIT), tries=3)
    assert out.verdict == "verified"
    assert "str(default)" not in out.patch


def test_disagreement_is_not_a_fix(work):
    out, _, _ = run(work, *attempt(SELF_SERVING, BENT), *attempt(TEST, EDIT), tries=2)
    assert out.verdict == "unconfirmed"
    assert out.patch


def test_a_lone_fix_is_not_confirmed(work):
    out, _, _ = run(work, *attempt(TEST, EDIT), tries=2)
    assert out.verdict == "unconfirmed"
    assert "Only one attempt" in out.reason


def test_attempts_start_from_a_clean_copy(work):
    _, events, _ = run(work, *attempt(TEST, EDIT), ("search", {"query": "return default"}), tries=2)
    assert next(e["text"] for e in reversed(events) if e.get("tool") == "search" and "text" in e).startswith("No match")


@pytest.mark.parametrize("target", ["tests/test_tiny.py", "tiny.py", "new_file.py"])
def test_a_script_cannot_change_the_repository(work, target):
    work.edit(EDIT["path"], EDIT["old"], EDIT["new"])
    before = work.diff()
    code = f"import tiny, pathlib\npathlib.Path(tiny.__file__).parent.joinpath({target!r}).write_text('x = 1')\n"
    work.run_python(code)
    assert work.diff() == before
    work.reset()
    assert work.diff() == ""
    assert not work._untracked()


def test_the_test_can_be_corrected_during_repair_but_not_weakened(work):
    weak = "def test_x():\n    assert True\n"
    out, events, _ = run(
        work, ("write_test", {"code": SELF_SERVING}), ("edit_file", EDIT), ("write_test", {"code": weak}),
        ("check_fix", {}), ("write_test", {"code": TEST}), ("check_fix", {}),
    )  # fmt: skip
    assert [e["ok"] for e in events if e["kind"] == "gate"] == [True, False, False, True, True]
    assert out.verdict == "verified"
    assert out.test == TEST


def test_the_sandbox_outlives_the_benchmark_and_fits_its_job():
    """Three benchmark runs were lost because the container was removed after two hours."""
    needed = 3 * 75 * 60
    assert needed + 3600 < lifetime(75 * 60, 3) <= 350 * 60


def test_a_tight_plan_gives_up_when_agreement_is_out_of_reach(work):
    look = [("search", {"query": "x"}), ("search", {"query": "y"})]
    out, _, _ = run(work, *look, *look, tries=3, steps=2, context_tokens=4500)
    assert len(out.attempts) == 2
    out, _, _ = run(work, *look, *look, *look, tries=3, steps=2)
    assert len(out.attempts) == 3


def test_two_models_take_turns(work):
    work.checkout = work.install = lambda: None
    one, two = Script(*attempt(TEST, EDIT)), Script(*attempt(TEST, EDIT))
    one.model, two.model = "big", "small"
    out = solve(ISSUE, work, one, lambda _: None, Limits(), 3, two)
    assert out.verdict == "verified"
    assert [a.model for a in out.attempts] == ["big", "small"]
