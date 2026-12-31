"""What else did the fix change?

The project's tests only cover what somebody thought to test. This makes the calls they make,
and hundreds of close variations, against the code before and after the fix, and lists every
call that used to work and now gives something else. No model takes part.

Two fixes that were written separately can also be held against each other. Where one changes
a call that worked and the other does not, at least one of them has gone wrong.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from . import workspace
from .sandbox import write_file
from .workspace import Workspace, is_test_path

PROBE = Path(__file__).with_name("probe.py")
RECORD_SECONDS = 60
PREPARE_SECONDS = 60
REPLAY_SECONDS = 30
HUNK = re.compile(r"^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@")


@dataclass
class Change:
    call: str
    before: str
    after: str
    shape: str = ""


@dataclass
class Comparison:
    tried: int = 0  # calls that worked before the fix, and gave the same answer twice
    changes: list[Change] = field(default_factory=list)
    note: str = ""


def changed_lines(patch: str) -> dict[str, list[int]]:
    """Lines of the original source files that a patch removes, or adds something after."""
    found: dict[str, set[int]] = {}
    path, at = "", 0
    for line in patch.splitlines():
        if line.startswith("--- "):
            path, at = line[4:].split("\t")[0].removeprefix("a/"), 0
        elif match := HUNK.match(line):
            at = int(match[1])
        elif at and line.startswith("-"):
            found.setdefault(path, set()).add(at)
            at += 1
        elif at and line.startswith("+"):
            if not line.startswith("+++ "):
                found.setdefault(path, set()).add(max(1, at - 1))
        elif at and not line.startswith("\\"):
            at += 1
    return {p: sorted(n) for p, n in found.items() if p.endswith(".py") and not is_test_path(p)}


class Neighbours:
    """Records calls on the original code once, then makes them against any version of it."""

    def __init__(self, work: Workspace, patches: list[str], tests: list[str]) -> None:
        self.work, self.dir = work, f"{workspace.AUX}/probe"
        work.box.sh(f"rm -rf {self.dir} && mkdir -p {self.dir}")
        write_file(work.box, f"{self.dir}/probe.py", PROBE.read_text())
        write_file(work.box, f"{self.dir}/changed.json", json.dumps(merged(patches)))
        work.reset()
        self._record(workspace.REPO, "-q -p no:cacheprovider --continue-on-collection-errors")
        for n, test in enumerate(tests):
            path = f"{self.dir}/test_seed_{n}.py"
            write_file(work.box, path, test)
            self._record(self.dir, f"{path} -q -c /dev/null --rootdir={self.dir} -p no:cacheprovider")
        work.box.sh(f"cd {self.dir} && {workspace.PY} probe.py prepare calls.pkl inputs.pkl", PREPARE_SECONDS)
        self.before = self.observe()

    def _record(self, folder: str, args: str) -> None:
        self.log = self.work.box.sh(
            f"cd {folder} && {workspace.PY} {self.dir}/probe.py record {workspace.REPO} {self.dir}/changed.json "
            f"{self.dir}/calls.pkl {args}",
            RECORD_SECONDS,
        ).out[-600:]

    def observe(self) -> list[list]:
        """What every call does on the code as it stands."""
        out = f"{self.dir}/seen.json"
        self.work.box.sh(
            f"rm -f {out}; cd {self.dir} && ulimit -v 3000000 2>/dev/null; {workspace.PY} {self.dir}/probe.py replay "
            f"{self.dir}/inputs.pkl {out} >/dev/null 2>{self.dir}/err",
            REPLAY_SECONDS,
        )
        # Read separately, so a slow machine that runs out of time still shows the calls it made.
        return complete(self.work.box.sh(f"cat {out} 2>/dev/null").out)

    def watch(self, patches: list[str]) -> tuple[list[list], list[list[list]]]:
        """What every call that can be relied on did before, and what it does with each patch.

        The original code runs again at the end, so a call that depends on the clock or on chance is left out.
        """
        seen, steady = [], []
        for patch in patches:
            self.work.reset()
            self.work.apply(patch)
            after = self.observe()
            # A difference has to show twice.
            again = self.observe() if any(map(differs, self.before, after)) else after
            seen.append(after)
            steady.append(again)
        self.work.reset()
        last = self.observe()
        size = min(map(len, [self.before, last, *seen, *steady]))
        good = [
            i
            for i in range(size)
            if not differs(self.before[i], last[i])
            and not any(differs(a[i], b[i]) for a, b in zip(seen, steady, strict=True))
            and all(rows[i][1] not in ("slow", "lost") for rows in [self.before, *seen])
        ]
        return [self.before[i] for i in good], [[rows[i] for i in good] for rows in seen]

    def compare(self, patch: str) -> Comparison:
        before, (after,) = self.watch([patch])
        tried, changes = summary(before, after)
        return Comparison(tried, changes, "" if tried else "No call to the changed code could be repeated.")


def disagreements(before: list, one: list, two: list) -> dict[str, list[int]]:
    """Calls that two fixes treat differently, by which of the two went its own way.

    When a call used to fail, both may have repaired it but with different answers. That counts for both.
    """
    found: dict[str, list[int]] = {"one": [], "two": [], "both": []}
    for i, (old, a, b) in enumerate(zip(before, one, two, strict=True)):
        if not differs(a, b):
            continue
        if old[1] == "value":
            found["two" if not differs(old, a) else "one" if not differs(old, b) else "both"].append(i)
        elif a[1] == b[1] == "value":
            found["both"].append(i)
    return found


def summary(before: list, after: list) -> tuple[int, list[Change]]:
    """How many calls worked before, and the ones that now give something else."""
    worked = [(a, b) for a, b in zip(before, after, strict=True) if a[1] == "value"]
    return len(worked), [_change(a, b) for a, b in worked if differs(a, b)]


def merged(patches: list[str]) -> dict[str, list[int]]:
    lines: dict[str, set[int]] = {}
    for patch in patches:
        for path, numbers in changed_lines(patch).items():
            lines.setdefault(path, set()).update(numbers)
    return {path: sorted(numbers) for path, numbers in lines.items()}


def _change(a: list, b: list) -> Change:
    return Change(a[0][:600], say(a)[:600], say(b)[:600], a[4])


def complete(lines: str) -> list[list]:
    """One result a line. The last one is dropped when it was cut short."""
    rows = []
    for line in lines.splitlines():
        try:
            rows.append(json.loads(line))
        except ValueError:
            break
    return rows


def differs(a: list, b: list) -> bool:
    return a[1:4] != b[1:4]


def examples(changes: list[Change], most: int = 6) -> list[Change]:
    """The shortest call of each kind, the kinds taken in turn, so that one common change cannot hide a rare one."""
    kinds: dict[tuple[str, bool], list[Change]] = {}
    for c in sorted(changes, key=lambda c: (len(c.call), c.call)):
        kinds.setdefault((c.shape, c.after.startswith("raises ")), []).append(c)
    ranked = sorted(kinds.values(), key=lambda k: -len(k))
    return [k[turn] for turn in range(most) for k in ranked if turn < len(k)][:most]


def say(seen: list) -> str:
    kind, text, changed = seen[1:4]
    if kind != "value":
        return f"raises {text}"
    return text if text != "None" or not changed else f"leaves {'; '.join(changed)}"
