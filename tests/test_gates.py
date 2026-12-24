"""The gates decide what counts as proof, so each way of cheating them gets a test."""

import pytest

GOOD = "from tiny import last\n\ndef test_default():\n    assert last([], default=5) == 5\n"
FIX = ("        return None", "        return default")


def test_baseline_records_what_already_passed(work):
    assert {n.split("::")[1] for n in work.baseline.passed} == {"test_last", "test_first"}
    assert len(work.baseline.failed) == 1


def test_a_failing_test_is_accepted_as_a_reproduction(work):
    assert work.gate_reproduction(GOOD).ok


@pytest.mark.parametrize(
    ("code", "reason"),
    [
        ("from tiny import last\ndef test_x():\n    assert last([1]) == 1\n", "passes on the unfixed code"),
        ("def test_x(:\n", "broken"),
        ("from tiny import nope\ndef test_x():\n    assert nope\n", "broken"),
        ("def test_x():\n    assert undefined_name\n", "broken"),
        ("def test_x(no_such_fixture):\n    pass\n", "broken"),
        ("x = 1\n", "could not run"),
        (
            "import os\ndef test_x(tmp_path_factory):\n    p = '" + "{marker}" + "'\n"
            "    seen = os.path.exists(p)\n    open(p, 'w').close()\n    assert seen\n",
            "different results",
        ),
    ],
)
def test_bad_reproductions_are_rejected(work, tmp_path, code, reason):
    gate = work.gate_reproduction(code.replace("{marker}", str(tmp_path / "marker")))
    assert not gate.ok
    assert reason in gate.reason


def test_reproduction_is_judged_on_untouched_code_and_edits_survive(work):
    work.edit("tiny.py", *FIX)
    assert work.gate_reproduction(GOOD).ok
    assert "return default" in work.diff()


def test_a_real_fix_passes(work):
    work.gate_reproduction(GOOD)
    work.edit("tiny.py", *FIX)
    gate = work.gate_repair()
    assert gate.ok, gate


def test_no_edit_is_not_a_fix(work):
    work.gate_reproduction(GOOD)
    assert "No source file" in work.gate_repair().reason


def test_a_fix_that_breaks_something_else_is_rejected(work):
    work.gate_reproduction(GOOD)
    work.edit("tiny.py", *FIX)
    work.edit("tiny.py", "    return items[0]", "    return items[1]")
    gate = work.gate_repair()
    assert not gate.ok
    assert "test_first" in gate.reason


def test_an_edit_that_misses_the_bug_is_rejected(work):
    work.gate_reproduction(GOOD)
    work.edit("tiny.py", "        return items[-1]", "        return items[len(items) - 1]")
    assert "still fails" in work.gate_repair().reason
