import pickle
import random

from goldseam import probe
from goldseam.neighbours import Change, Neighbours, changed_lines, complete, disagreements, examples


def patch(work, old, new):
    work.edit("tiny.py", old, new)
    made = work.diff()
    work.reset()
    return made


def test_a_careful_fix_only_changes_the_reported_case(work):
    good = patch(work, "        return None", "        return default")
    found = Neighbours(work, [good], []).compare(good)
    assert found.tried > 5
    assert found.changes and all(c.call.startswith("last([], ") for c in found.changes)


def test_a_fix_that_breaks_a_neighbouring_call_is_caught(work):
    # The suite only calls last([1, 2]), so it cannot notice.
    bad = patch(work, "    if items:\n        return items[-1]", "    if items:\n        return items[1]")
    found = Neighbours(work, [bad], []).compare(bad)
    assert found.changes
    one = found.changes[0]
    assert one.call.startswith("last(") and one.before != one.after


def test_calls_come_from_the_given_test_too(work):
    good = patch(work, "        return None", "        return default")
    near = Neighbours(work, [good], ["from tiny import last\n\n\ndef test_it():\n    assert last([], 5) == 5\n"])
    calls = {row[0]: row for row in near.before}
    assert calls["last([], 5)"][1:3] == ["value", "None"]


def test_a_call_that_cannot_be_recorded_is_admitted(work):
    fix = patch(work, "return items[0]", "return next(iter(items))")
    near = Neighbours(work, [fix], [])
    near.before = []
    assert near.compare(fix).note


def test_changed_lines_ignores_tests_and_follows_the_old_numbering():
    diff = (
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -3,4 +3,5 @@ def f():\n one\n-two\n+2\n+2b\n three\n+four\n five\n"
        "diff --git a/tests/test_a.py b/tests/test_a.py\n--- a/tests/test_a.py\n+++ b/tests/test_a.py\n"
        "@@ -1 +1 @@\n-x\n+y\n"
    )
    assert changed_lines(diff) == {"a.py": [4, 5]}


def test_a_changed_constant_points_at_the_functions_that_read_it():
    source = "WORD = 'a'\nBOTH = WORD + 'b'\n\n\ndef f():\n    return BOTH\n\n\n@staticmethod\ndef g():\n    return 1\n"
    assert probe.targets(source, [1]) == [5]
    assert probe.targets(source, [11]) == [9]


def test_variations_are_the_same_every_time():
    call = {"module": "m", "name": "f", "args": [["src", ["a", "", "b"]], ["n", 1]], "more": [], "named": {}}
    calls = {("m", "f"): {pickle.dumps(call): None}}
    assert probe.vary(calls) == probe.vary(calls)
    assert len(probe.vary(calls)) > 50


def test_nearby_keeps_the_type():
    rng = random.Random(1)
    for value in (True, 3, 1.5, "abc", b"ab", [1, 2], (1, "x"), {"a": 1}):
        assert all(type(probe.nearby(value, rng)) is type(value) for _ in range(30))


def test_an_option_left_out_is_given_values_too():
    call = {"module": "m", "name": "f", "args": [["src", ["a", "b"]], ["sep", None]], "more": [], "named": {}}
    made = [pickle.loads(b) for b in probe.vary({("m", "f"): {pickle.dumps(call): None}})]
    assert {"a", "b", 1} <= {c["args"][1][1] for c in made if not isinstance(c["args"][1][1], list)}


def test_a_call_that_cannot_be_read_back_is_skipped():
    assert probe.vary({("m", "f"): {b"not a pickle": None}}) == []


def test_a_call_that_depends_on_the_clock_is_left_out(work):
    work.box.sh(
        f"cd {work_dir(work)} && printf '\\n\\ndef now(n):\\n    import time\\n    return time.time() + n\\n' >> tiny.py"
    )
    work.box.sh(
        f"cd {work_dir(work)} && printf '\\n\\ndef test_now():\\n    from tiny import now\\n    assert now(1)\\n' >> tests/test_tiny.py"
    )
    work.box.sh(f"cd {work_dir(work)} && git commit -qam more")
    fix = patch(work, "return time.time() + n", "return n + time.time()")
    found = Neighbours(work, [fix], []).compare(fix)
    assert found.changes == [] and found.note


def work_dir(work):
    from goldseam import workspace

    return workspace.REPO


def test_examples_show_a_rare_kind_of_change_beside_a_common_one():
    common = [Change(f"f([{i}], None)", "1", "2", "f(list, NoneType)") for i in range(50)]
    rare = Change("f(['a', 'b', 'c'], 'a')", "1", "2", "f(list, str)")
    shown = examples([*common, rare], 4)
    assert rare in shown and len(shown) == 4


def test_two_fixes_that_pass_each_others_tests_can_still_disagree(work):
    good = patch(work, "        return None", "        return default")
    bad = patch(
        work,
        "    if items:\n        return items[-1]\n    else:\n        return None",
        "    return items[1] if items else default",
    )
    before, (one, two) = Neighbours(work, [good, bad], []).watch([good, bad])
    found = disagreements(before, one, two)
    assert found["two"] and not found["one"]
    assert disagreements(before, one, one) == {"one": [], "two": [], "both": []}


def test_a_call_that_never_ends_is_stopped_even_if_it_catches_everything(monkeypatch):
    import sys
    import types

    def catches(n):
        try:
            while True:
                pass
        except BaseException:  # noqa: BLE001
            while True:
                pass

    def endless(n):
        while True:
            pass

    module = types.SimpleNamespace(catches=catches, endless=endless)
    monkeypatch.setitem(sys.modules, "slowmod", module)
    monkeypatch.setattr(probe, "CALL_SECONDS", 0.2)
    for name in ("endless", "catches"):
        call = {"module": "slowmod", "name": name, "args": [["n", 1]], "more": [], "named": {}}
        assert probe.attempt(pickle.dumps(call))[1] == "slow"


def test_two_answers_to_a_call_that_used_to_fail_count_for_both():
    old, dash, blank = (
        ["f()", "error", "ValueError", [], ""],
        ["f()", "value", "'-'", [], ""],
        ["f()", "value", "''", [], ""],
    )
    assert disagreements([old], [dash], [blank]) == {"one": [], "two": [], "both": [0]}
    assert disagreements([old], [old], [blank]) == {"one": [], "two": [], "both": []}


def test_running_out_of_time_keeps_the_calls_already_made(work):
    assert complete('["f(1)", "value"]\n["f(2)", "val') == [["f(1)", "value"]]
    fix = patch(work, "        return None", "        return default")
    near = Neighbours(work, [fix], [])
    whole, plain = near.before, work.box.sh

    def slow(script, timeout=60):
        res = plain(script, timeout)
        if " replay " in script:
            plain(f"head -c 3000 {near.dir}/seen.json > {near.dir}/cut && mv {near.dir}/cut {near.dir}/seen.json")
        return res

    work.box.sh = slow
    part = near.observe()
    assert 0 < len(part) < len(whole) and part == whole[: len(part)]
    assert near.compare(fix).tried


def test_a_marker_object_is_saved_by_name_so_the_library_still_recognises_it(monkeypatch):
    import sys
    import types

    class Missing:
        def __len__(self):
            return 0

    module = types.ModuleType("markers")
    module.missing, module.is_missing = Missing(), lambda value: value is module.missing
    # A test that imported the marker is registered first.
    monkeypatch.setitem(sys.modules, "test_markers", types.SimpleNamespace(missing=module.missing))
    monkeypatch.setitem(sys.modules, "markers", module)
    assert probe.Names().of(module.missing) == ("markers", "missing")
    call = {"module": "markers", "name": "is_missing", "args": [["value", module.missing]], "more": [], "named": {}}
    assert probe.load(probe.dump(call))["args"][0][1] is module.missing
    assert probe.attempt(probe.dump(call))[1:3] == ["value", "True"]


def test_only_objects_that_hold_nothing_are_saved_by_name():
    import collections
    import types

    holder = types.SimpleNamespace(a=1)
    assert probe._empty(object())
    assert not any(map(probe._empty, [holder, collections.deque(), collections.OrderedDict(), collections.Counter()]))
