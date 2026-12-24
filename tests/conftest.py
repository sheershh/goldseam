import subprocess

import pytest

from goldseam import sandbox, workspace
from goldseam.sandbox import Result
from goldseam.workspace import Workspace

BUGGY = '''"""A tiny library with one bug."""


def last(items, default=None):
    """Return the last item, or `default` when there are none."""
    if items:
        return items[-1]
    else:
        return None


def first(items):
    return items[0]
'''
SUITE = """from tiny import first, last


def test_last():
    assert last([1, 2]) == 2


def test_first():
    assert first([1, 2]) == 1


def test_already_broken():
    assert first([1]) == 99
"""


class LocalBox:
    """Runs commands on this machine. Only for tests, where all the code is our own."""

    def sh(self, script, timeout=60):
        done = subprocess.run(["bash", "-c", script], capture_output=True, timeout=timeout, check=False)
        return Result(done.returncode, (done.stdout + done.stderr).decode())

    def cut_network(self):
        pass

    def close(self):
        pass


@pytest.fixture
def work(tmp_path, monkeypatch):
    import sys

    repo, aux = tmp_path / "repo", tmp_path / "aux"
    (repo / "tests").mkdir(parents=True)
    (aux / "repro").mkdir(parents=True)
    (repo / "tiny.py").write_text(BUGGY)
    (repo / "tests" / "test_tiny.py").write_text(SUITE)
    (repo / "conftest.py").write_text("")
    for module in (sandbox, workspace):
        monkeypatch.setattr(module, "REPO", str(repo))
        monkeypatch.setattr(module, "AUX", str(aux))
    monkeypatch.setattr(workspace, "REPRO", f"{aux}/repro/test_goldseam_repro.py")
    monkeypatch.setattr(workspace, "PY", f"PYTHONDONTWRITEBYTECODE=1 PYTHONPATH={repo} {sys.executable}")
    box = LocalBox()
    box.sh(
        f"cd {repo} && git init -q && git add -A && git -c user.name=t -c user.email=t@t commit -qm base "
        "&& git config user.name t && git config user.email t@t"
    )
    w = Workspace(box, "me/tiny", "HEAD")
    w.measure_baseline()
    return w
