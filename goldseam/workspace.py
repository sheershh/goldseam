"""The repository under repair: checkout, dependencies, tests, edits and the two gates.

Nothing in this file asks a model for an opinion. The gates are ordinary code, so a
"verified" result means the same thing no matter which model proposed the fix.
"""

from __future__ import annotations

import ast
import difflib
import posixpath
import re
import shlex
import warnings
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field

from .sandbox import AUX, REPO, Sandbox, write_file

PY = "/tmp/work/venv/bin/python"
REPRO = f"{AUX}/repro/test_goldseam_repro.py"
TEST_PATH = re.compile(r"(^|/)(tests?|testing)(/|$)|(^|/)(test_[^/]*|[^/]*_test|conftest)\.py$")
# A reproduction that dies this way is a broken test, not evidence of the bug.
BROKEN_TEST = re.compile(
    r"\b(SyntaxError|IndentationError|ImportError|ModuleNotFoundError|NameError|fixture '[^']+' not found)\b"
    r"|Unexpected keyword arguments passed to pytest\."
)

LOCATION = re.compile(r"^(\S+\.py):\d+: ", re.MULTILINE)

INSTALL = r"""
set -e
cd {repo}
uv venv -q --python 3.13 /tmp/work/venv
export VIRTUAL_ENV=/tmp/work/venv SETUPTOOLS_SCM_PRETEND_VERSION=99.0 UV_LINK_MODE=copy
uv pip install -q pytest pytest-cov setuptools
uv pip install -q -e . || {{ echo "editable install failed"; exit 9; }}
/tmp/work/venv/bin/python - > /tmp/work/extras <<'PYEOF' || true
import re, tomllib
d = tomllib.load(open("pyproject.toml", "rb"))
for kind, names in (("extra", d.get("project", {{}}).get("optional-dependencies", {{}})), ("group", d.get("dependency-groups", {{}}))):
    for n in names:
        if re.fullmatch(r"[\w.-]+", n) and re.search(r"test|dev|cli|all", n):
            print(kind, n)
PYEOF
while read -r kind name; do
  if [ "$kind" = extra ]; then uv pip install -q -e ".[$name]" 2>/dev/null || true
  else uv pip install -q --group "$name" 2>/dev/null || true; fi
done < /tmp/work/extras
for f in requirements/tests.txt requirements/test.txt requirements-test.txt test-requirements.txt requirements-dev.txt requirements_dev.txt requirements.txt; do
  [ -f "$f" ] && uv pip install -q -r "$f" 2>/dev/null || true
done
true
"""
# Import names that differ from the package that provides them.
PACKAGES = {"bs4": "beautifulsoup4", "yaml": "pyyaml", "dateutil": "python-dateutil", "PIL": "pillow", "attr": "attrs"}
MISSING = re.compile(r"No module named '([A-Za-z_][\w]*)")


@dataclass
class TestRun:
    __test__ = False
    passed: set[str] = field(default_factory=set)
    failed: dict[str, str] = field(default_factory=dict)
    errored: set[str] = field(default_factory=set)  # never reached an assertion: collection or fixture errors
    code: int = 0
    out: str = ""


@dataclass
class Gate:
    ok: bool
    reason: str
    detail: str = ""


class Workspace:
    def __init__(self, box: Sandbox, repo: str, base: str) -> None:
        self.box, self.repo, self.base = box, repo, base
        self.baseline = TestRun()
        self.repro_code = ""
        self.untracked: set[str] = set()

    # Setup

    def checkout(self) -> None:
        url = shlex.quote(f"https://github.com/{self.repo}.git")
        res = self.box.sh(
            f"mkdir -p {REPO} {AUX}/repro && cd {REPO} && git init -q && git remote add origin {url} "
            f"&& git fetch -q --depth 1 origin {shlex.quote(self.base)} && git checkout -q FETCH_HEAD "
            "&& git config user.email bot@localhost && git config user.name goldseam",
            120,
        )
        if not res.ok:
            raise RuntimeError(f"Could not check out {self.repo}: {res.out[-300:]}")

    def install(self) -> None:
        res = self.box.sh(INSTALL.format(repo=REPO), 300)
        if not res.ok:
            raise RuntimeError(f"Could not install {self.repo}: {res.out[-400:]}")
        self._install_undeclared()

    def _install_undeclared(self) -> None:
        """Some projects never declare what their tests import. Collect once and fill the gaps."""
        tried: set[str] = set()
        for _ in range(4):
            out = self.box.sh(f"cd {REPO} && {PY} -m pytest --co -q -p no:cacheprovider", 90).out
            missing = {PACKAGES.get(m, m) for m in MISSING.findall(out)} - tried
            if not missing:
                return
            tried |= missing
            names = " ".join(sorted(missing))
            self.box.sh(f"VIRTUAL_ENV=/tmp/work/venv uv pip install -q {names}", 90)

    def source_files(self) -> list[dict]:
        out = self.box.sh(f"cd {REPO} && git ls-files '*.py' | head -400 | tr '\\n' '\\0' | xargs -0 wc -l").out
        files = []
        for line in out.splitlines():
            count, _, path = line.strip().partition(" ")
            if count.isdigit() and path != "total" and not is_test_path(path) and not path.startswith("docs/"):
                files.append({"path": path, "lines": int(count)})
        return sorted(files, key=lambda f: -f["lines"])

    def measure_baseline(self) -> TestRun:
        """Two runs, so a test that only passes sometimes is never held against a fix."""
        self.baseline, again = self.run_suite(), self.run_suite()
        self.baseline.passed &= again.passed
        self.untracked = self._untracked()
        return self.baseline

    def _untracked(self) -> set[str]:
        return set(self.box.sh(f"cd {REPO} && git ls-files --others --exclude-standard").out.splitlines())

    def reset(self) -> None:
        """Back to the original checkout, so attempts cannot learn from or damage each other."""
        new = " ".join(shlex.quote(p) for p in sorted(self._untracked() - self.untracked))
        res = self.box.sh(
            f"cd {REPO} && git checkout -q -f HEAD -- . && rm -rf {AUX}/repro/* {new and '&& rm -f -- ' + new}"
        )
        if not res.ok:
            raise RuntimeError(f"Could not reset the repository: {res.out[-200:]}")
        self.repro_code = ""

    def apply(self, patch: str) -> None:
        write_file(self.box, f"{AUX}/fix.patch", patch)
        res = self.box.sh(f"cd {REPO} && git apply --whitespace=nowarn {AUX}/fix.patch")
        if not res.ok:
            raise RuntimeError(f"Could not apply a recorded patch: {res.out[-200:]}")

    def passes(self, test: str) -> bool:
        """Whether the code as it stands passes a given reproduction test."""
        run = self.sit(test)
        return bool(run.passed) and not run.failed

    def sit(self, test: str) -> TestRun:
        """Runs a reproduction test against the code as it stands."""
        write_file(self.box, REPRO, test)
        return self.run_repro()

    # Tests

    def run_suite(self, targets: str = "", timeout: int = 240) -> TestRun:
        report = f"{AUX}/suite.xml"
        res = self.box.sh(
            f"rm -f {report}; cd {REPO} && {PY} -m pytest {targets} -q --continue-on-collection-errors -p no:cacheprovider "
            f"--tb=short --junitxml={report}",
            timeout,
        )
        return self._report(report, res.code, res.out)

    def run_repro(self) -> TestRun:
        report = f"{AUX}/repro.xml"
        res = self.box.sh(
            f"rm -f {report}; cd {AUX}/repro && {PY} -m pytest {REPRO} -q -c /dev/null --rootdir={AUX}/repro "
            f"-p no:cacheprovider --tb=short --junitxml={report}",
            60,
        )
        return self._report(report, res.code, res.out)

    def _report(self, path: str, code: int, out: str) -> TestRun:
        xml = self.box.sh(f"cat {path} 2>/dev/null").out
        run = TestRun(code=code, out=out)
        try:
            root = ET.fromstring(xml)
        except ET.ParseError:
            return run
        for case in root.iter("testcase"):
            name = f"{case.get('classname')}::{case.get('name')}"
            bad = case.find("failure") if case.find("failure") is not None else case.find("error")
            if case.find("error") is not None:
                run.errored.add(name)
            if bad is not None:
                run.failed[name] = f"{bad.get('message') or ''}\n{bad.text or ''}"
            elif case.find("skipped") is None:
                run.passed.add(name)
        run.passed -= run.failed.keys()
        return run

    # Gates

    def gate_reproduction(self, code: str, strict: bool = False) -> Gate:
        """Pass only if the test fails, twice, on untouched code, for a reason that is not the test's own fault.

        `strict` is for tests that will judge other people's fixes: every test function must fail, because one that
        passes on the broken code either proves nothing or asserts the bug.
        """
        gate = _flaws(code) if strict else None
        gate = gate or self._try_reproduction(code, strict)
        if gate.ok:
            self.repro_code = code
        elif self.repro_code:
            write_file(self.box, REPRO, self.repro_code)
        return gate

    def _try_reproduction(self, code: str, strict: bool = False) -> Gate:
        write_file(self.box, REPRO, code)
        with self._pristine():
            first, second = self.run_repro(), self.run_repro()
        if first.code == 124:
            return Gate(False, "The test did not finish within 60 seconds.", first.out[-1200:])
        if not first.failed and first.passed:
            return Gate(False, "The test passes on the unfixed code, so it does not show the bug.", first.out[-800:])
        if not first.failed:
            return Gate(False, "pytest could not run the test.", first.out[-1500:])
        broken = [m for n, m in first.failed.items() if n in first.errored or _own_fault(m)]
        if broken:
            return Gate(False, "The test itself is broken, so its failure proves nothing.", broken[0][-1500:])
        if first.failed.keys() != second.failed.keys():
            return Gate(False, "The test gives different results on each run.", first.out[-800:])
        idle = sorted({_function(n) for n in first.passed} - {_function(n) for n in first.failed})
        if strict and idle:
            return Gate(
                False,
                f"These pass on the unfixed code, so they do not show the bug: {', '.join(idle[:6])}. Remove them, and "
                "check that nothing in the file expects the buggy behaviour.",
            )
        return Gate(True, "The test fails on the unfixed code.", next(iter(first.failed.values()))[-1500:])

    def gate_repair(self) -> Gate:
        """Pass only if the reproduction now passes and no test that used to pass has stopped passing."""
        if not self.diff():
            return Gate(False, "No source file has been changed yet.")
        repro = self.run_repro()
        if repro.failed or not repro.passed:
            detail = next(iter(repro.failed.values()), repro.out)
            return Gate(False, "The reproduction test still fails.", detail[-1800:])
        regressed, suite = self.regressions()
        if regressed:
            detail = "\n".join(suite.failed.get(n, f"{n} did not run")[-700:] for n in regressed[:3])
            return Gate(
                False, f"{len(regressed)} test(s) that passed before now fail: {', '.join(regressed[:5])}", detail
            )
        return Gate(
            True, f"The reproduction passes and all {len(self.baseline.passed)} earlier passing tests still pass."
        )

    def regressions(self, confirm: bool = False) -> tuple[list[str], TestRun]:
        """Tests that passed before and do not pass now. `confirm` runs them again, so one unlucky run is not a break."""
        suite = self.run_suite()
        lost = self.baseline.passed - suite.passed
        if lost and confirm and suite.code != 124:
            lost -= self.run_suite().passed
        return sorted(lost), suite

    def _pristine(self):
        return _Stash(self.box)

    # Reading and editing

    def list_files(self, path: str = ".") -> str:
        rel = safe_path(path)
        return self.box.sh(f"cd {REPO} && git ls-files {shlex.quote(rel)} | head -120").out or "No tracked files there."

    def search(self, query: str, path: str = ".") -> str:
        rel = safe_path(path)
        res = self.box.sh(
            f"cd {REPO} && git grep -nIF -e {shlex.quote(query)} -- {shlex.quote(rel)} | cut -c1-200 | head -40"
        )
        return res.out or "No matches. The search is for exact text, so try a shorter phrase."

    def mentioned(self, text: str, budget: int) -> str:
        """The source around names the issue mentions, so the model need not spend steps finding them."""
        found, used = [], 0
        for name in names_in(text)[:12]:
            pattern = shlex.quote(rf"^[[:space:]]*(async +)?(def|class) +{name}([^A-Za-z0-9_]|$)")
            hits = self.box.sh(f"cd {REPO} && git grep -nIE -e {pattern} -- '*.py' | head -20").out.splitlines()
            places = [h.split(":", 2)[:2] for h in hits if h.count(":") >= 2]
            places = [(p, int(n)) for p, n in places if n.isdigit() and not is_test_path(p)]
            for path, line in places[:2]:
                block = self.read(path, max(1, line - 2), line + 45)
                if used + len(block) > budget:
                    continue
                found.append(block)
                used += len(block)
        return "\n\n".join(found)

    def read(self, path: str, start: int = 1, end: int | None = None, span: int = 140) -> str:
        rel = safe_path(path)
        start = max(1, int(start))
        end = min(int(end) if end else start + span - 1, start + span - 1)
        full = shlex.quote(f"{REPO}/{rel}")
        res = self.box.sh(f"test -f {full} && wc -l < {full} && sed -n '{start},{end}p' {full}")
        if not res.ok:
            return f"There is no file at {rel}."
        total, _, text = res.out.partition("\n")
        body = "\n".join(f"{start + i:>5}  {line}" for i, line in enumerate(text.splitlines()))
        return f"{rel}, lines {start} to {min(end, int(total))} of {total.strip()}\n{body}"

    def edit(self, path: str, old: str, new: str) -> str:
        rel = safe_path(path)
        if is_test_path(rel):
            raise ValueError("Test files cannot be edited. Fix the source code instead.")
        res = self.box.sh(f"cat {shlex.quote(f'{REPO}/{rel}')}")
        if not res.ok:
            raise ValueError(f"There is no file at {rel}.")
        text = res.out
        count = text.count(old) if old else 0
        if count == 0 and (shifted := match_ignoring_indent(text, old, new)):
            old, new = shifted
            count = text.count(old)
        if count > 1:
            lines = [text.count("\n", 0, m.start()) + 1 for m in re.finditer(re.escape(old), text)]
            raise ValueError(
                f"`old` appears {count} times in {rel}, at lines {', '.join(map(str, lines[:8]))}. "
                "Add the line above or below the one you mean to both `old` and `new`, so that it matches only there."
            )
        if count != 1:
            raise ValueError(
                f"`old` must match exactly one place in {rel}, but it matches {count}. "
                f"Copy it from read_file without the line numbers.{nearest(text, old)}"
            )
        after = text.replace(old, new)
        if rel.endswith(".py"):
            try:
                compile(after, rel, "exec", dont_inherit=True)
            except SyntaxError as exc:
                raise ValueError(
                    f"That edit would break the file: {exc.msg} on line {exc.lineno}. Nothing was changed."
                ) from exc
        write_file(self.box, f"{REPO}/{rel}", after)
        return "".join(difflib.unified_diff(text.splitlines(True), after.splitlines(True), rel, rel, n=2))

    def run_python(self, code: str) -> str:
        """Runs a script. Anything it changes in the repository is undone: edits only count through `edit`."""
        before = self.diff()
        write_file(self.box, f"{AUX}/scratch.py", code)
        res = self.box.sh(f"cd {AUX} && {PY} scratch.py", 30)
        if self.diff() != before:
            self.box.sh(f"cd {REPO} && git checkout -q -f HEAD -- .")
            if before:
                self.apply(before)
            return f"exit code {res.code}\n{res.out[-2300:]}\nThe script changed repository files. That was undone; use edit_file."
        return f"exit code {res.code}\n{res.out[-2500:]}"

    def diff(self) -> str:
        return self.box.sh(f"cd {REPO} && git diff").out


class _Stash:
    """Temporarily puts the checkout back to its original state."""

    def __init__(self, box: Sandbox) -> None:
        self.box, self.held = box, False

    def __enter__(self) -> None:
        self.held = bool(self.box.sh(f"cd {REPO} && git diff --name-only").out.strip())
        if self.held and not self.box.sh(f"cd {REPO} && git stash -q").ok:
            raise RuntimeError("Could not set the current edits aside.")

    def __exit__(self, *_: object) -> None:
        if self.held and not self.box.sh(f"cd {REPO} && git stash pop -q").ok:
            raise RuntimeError("Could not restore the current edits.")


def _function(name: str) -> str:
    return name.rpartition("::")[2].partition("[")[0]


def _flaws(code: str) -> Gate | None:
    """Mistakes Python itself warns about, such as an unknown escape in a string, and `a == b is False`."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            tree = ast.parse(code)
            compile(tree, "test", "exec", dont_inherit=True)
    except (SyntaxError, SyntaxWarning, DeprecationWarning, ValueError) as exc:
        return Gate(False, "The test itself is broken, so its failure proves nothing.", str(exc))
    for node in ast.walk(tree):
        chained = isinstance(node, ast.Compare) and len(node.ops) > 1
        if chained and any(isinstance(op, ast.Is | ast.IsNot) for op in node.ops):
            return Gate(
                False,
                "The test itself is broken, so its failure proves nothing.",
                f"Python reads `{ast.unparse(node)}` as two comparisons joined by `and`. "
                "Put brackets around the first one.",
            )
    return None


def _own_fault(message: str) -> bool:
    """True when the test died of a coding mistake in the test file, not of the bug."""
    if not BROKEN_TEST.search(message.splitlines()[0] if message else ""):
        return False
    where = LOCATION.findall(message)
    return not where or where[-1].endswith(posixpath.basename(REPRO))


def names_in(text: str) -> list[str]:
    """Identifiers an issue is likely about: called, dotted or in backticks, most mentioned first."""
    parts = re.findall(r"`([^`\n]{2,80})`|\b([A-Za-z_][\w.]*)\s*\(|\b([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)", text)
    names = [n for groups in parts for g in groups for n in re.findall(r"[A-Za-z_]\w{2,}", g)]
    return sorted(dict.fromkeys(names), key=lambda n: -names.count(n))


def safe_path(path: str) -> str:
    rel = posixpath.normpath(str(path or ".").removeprefix(REPO).lstrip("/") or ".")
    if rel == ".." or rel.startswith("../") or rel.split("/")[0] == ".git":
        raise ValueError("Paths must stay inside the repository.")
    return rel


def is_test_path(path: str) -> bool:
    return bool(TEST_PATH.search(path))


def match_ignoring_indent(text: str, old: str, new: str) -> tuple[str, str] | None:
    """Accept a block whose only mistake is its overall indentation.

    The lines must match exactly once apart from a constant shift. The replacement is
    moved by the same amount, so relative indentation is never guessed at.
    """
    want = old.strip("\n").split("\n")
    have = text.split("\n")
    if not any(line.strip() for line in want):
        return None
    hits = [
        i
        for i in range(len(have) - len(want) + 1)
        if all(a.strip() == b.strip() for a, b in zip(have[i : i + len(want)], want, strict=True))
    ]
    if len(hits) != 1:
        return None
    real = have[hits[0] : hits[0] + len(want)]
    shifts = {_indent(a) - _indent(b) for a, b in zip(real, want, strict=True) if b.strip()}
    first = shifts.pop() if len(shifts) == 1 else None
    if first is None:
        # Models often trim only the first line; the rest then show the true offset.
        rest = {_indent(a) - _indent(b) for a, b in zip(real[1:], want[1:], strict=True) if b.strip()}
        if rest != {0} or not new.strip("\n"):
            return None
        return "\n".join(real), " " * _indent(real[0]) + new.strip("\n").lstrip(" ")
    moved = [_shift(line, first) for line in new.strip("\n").split("\n")]
    return None if None in moved else ("\n".join(real), "\n".join(moved))


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def _shift(line: str, by: int) -> str | None:
    if not line.strip():
        return ""
    if by >= 0:
        return " " * by + line
    return line[-by:] if _indent(line) >= -by else None


def nearest(text: str, old: str) -> str:
    """When an edit misses, show the closest real line so the model can correct itself."""
    first = next((line for line in old.splitlines() if line.strip()), "")
    close = difflib.get_close_matches(first, text.splitlines(), n=1, cutoff=0.6)
    if not close:
        return ""
    return f" The closest line is {text.splitlines().index(close[0]) + 1}: {close[0]!r}"
