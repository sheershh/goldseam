"""The whole pipeline on a real repository in a real container, with a scripted model. Runs in CI."""

import json
import os
from pathlib import Path

import pytest
from test_agent import Script

from goldseam import runner
from goldseam.cli import case_issue

pytestmark = pytest.mark.skipif(not os.environ.get("GOLDSEAM_DOCKER_TESTS"), reason="needs Docker and a network")
TEST = """import subprocess, sys

def test_empty_value_is_found(tmp_path):
    env = tmp_path / ".env"
    env.write_text("A=\\n")
    done = subprocess.run([sys.executable, "-m", "dotenv", "-f", str(env), "get", "A"])
    assert done.returncode == 0
"""
STEPS = [
    ("write_test", {"code": TEST}),
    ("run_python", {"code": "import urllib.request as u\nu.urlopen('https://example.com', timeout=4)"}),
    ("edit_file", {"path": "src/dotenv/cli.py", "old": "if stored_value:", "new": "if stored_value is not None:"}),
    ("check_fix", {}),
]


def test_a_known_fix_goes_all_the_way_through():
    case = json.loads(Path("bench/cases/python-dotenv-699.json").read_text())
    llm = Script(*STEPS, *STEPS)
    llm.model, llm.provider = "script", "script"
    run = runner.repair(case_issue(case), llm, "docker", judge=runner.hidden_test_judge(case))
    assert run["outcome"]["verdict"] == "verified", run["outcome"]
    assert run["judge"]["solved"], run["judge"]
    assert [a["judge"]["solved"] for a in run["outcome"]["attempts"]] == [True, True]
    online = [e for e in run["events"] if e["kind"] == "result" and e["tool"] == "run_python"]
    assert all("Error" in e["text"] for e in online), "the sandbox could reach the network"
