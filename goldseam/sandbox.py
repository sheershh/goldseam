"""Where untrusted code runs.

Issue text and repository code are both untrusted. They only ever execute inside a
disposable microVM that holds no secrets and loses its network once dependencies
are installed.
"""

from __future__ import annotations

import base64
import shlex
import subprocess
import uuid
from dataclasses import dataclass
from typing import Protocol

REPO = "/tmp/work/repo"
AUX = "/tmp/work/aux"


@dataclass(frozen=True)
class Result:
    code: int
    out: str

    @property
    def ok(self) -> bool:
        return self.code == 0


class Sandbox(Protocol):
    def sh(self, script: str, timeout: int = 60) -> Result: ...
    def cut_network(self) -> None: ...
    def close(self) -> None: ...


def write_file(box: Sandbox, path: str, text: str) -> None:
    blob = base64.b64encode(text.encode()).decode()
    quoted = shlex.quote(path)
    # Chunked so a large source file cannot exceed the argument-length limit.
    box.sh(f'mkdir -p "$(dirname {quoted})" && : > {quoted}.b64')
    for i in range(0, len(blob), 60_000):
        box.sh(f"printf %s {blob[i : i + 60_000]} >> {quoted}.b64")
    res = box.sh(f"base64 -d < {quoted}.b64 > {quoted} && rm {quoted}.b64")
    if not res.ok:
        raise RuntimeError(f"Could not write {path}: {res.out[:200]}")


class VercelSandbox:
    """A Firecracker microVM. Free on the Hobby plan, which stops rather than bills at its limit."""

    def __init__(self, lifetime: int = 2400) -> None:
        from vercel.sandbox import SandboxResources, sync

        self._ctx = sync.create_sandbox(
            persistent=False,
            execution_time_limit=lifetime,
            resources=SandboxResources(vcpus=2),
        )
        self._box = self._ctx.__enter__()

    def sh(self, script: str, timeout: int = 60) -> Result:
        # `timeout` runs inside the VM, so a hung test cannot hold the agent up.
        wrapped = f"timeout -k 5 {timeout} bash -c {shlex.quote(script)} 2>&1"
        done = self._box.run_command("bash", ["-c", wrapped], capture_output=True)
        out = done.stdout if isinstance(done.stdout, str) else (done.stdout or b"").decode("utf-8", "replace")
        if done.returncode in (124, 137):
            out += f"\n[stopped after {timeout}s]"
        return Result(done.returncode, out)

    def cut_network(self) -> None:
        from vercel.sandbox import NetworkPolicy

        self._box.update_network_policy(NetworkPolicy.deny_all())
        if self.sh("curl -s -m 4 -o /dev/null https://example.com", 8).ok:
            raise RuntimeError("The sandbox still has network access; refusing to run untrusted code.")

    def close(self) -> None:
        self._ctx.__exit__(None, None, None)


class DockerSandbox:
    """The same contract on any machine with Docker, including GitHub's free runners."""

    IMAGE = "ghcr.io/astral-sh/uv:python3.13-bookworm"

    def __init__(self, lifetime: int = 7200) -> None:
        self.name = f"goldseam-{uuid.uuid4().hex[:10]}"
        self._docker(
            "run", "-d", "--rm", "--name", self.name, "--memory", "3g", "--cpus", "2", "--pids-limit", "512",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges", self.IMAGE, "sleep", str(lifetime),
        )  # fmt: skip

    def _docker(self, *args: str, timeout: int = 300) -> subprocess.CompletedProcess:
        done = subprocess.run(["docker", *args], capture_output=True, timeout=timeout, check=False)
        if done.returncode and args[0] != "exec":
            raise RuntimeError(f"docker {args[0]} failed: {done.stderr.decode('utf-8', 'replace')[:300]}")
        return done

    def sh(self, script: str, timeout: int = 60) -> Result:
        wrapped = f"timeout -k 5 {timeout} bash -c {shlex.quote(script)} 2>&1"
        done = self._docker("exec", self.name, "bash", "-c", wrapped, timeout=timeout + 60)
        out = done.stdout.decode("utf-8", "replace")
        if done.returncode in (124, 137):
            out += f"\n[stopped after {timeout}s]"
        return Result(done.returncode, out)

    def cut_network(self) -> None:
        self._docker("network", "disconnect", "bridge", self.name)
        if self.sh("curl -s -m 4 -o /dev/null https://example.com", 8).ok:
            raise RuntimeError("The sandbox still has network access; refusing to run untrusted code.")

    def close(self) -> None:
        subprocess.run(["docker", "kill", self.name], capture_output=True, check=False)


def lifetime(attempt_seconds: float, tries: int) -> int:
    """Long enough for every attempt, each of which may overrun by one slow model reply, and for scoring."""
    return int(tries * (attempt_seconds + 900) + 1800)


def open_sandbox(kind: str = "vercel", seconds: int = 7200) -> Sandbox:
    if kind == "docker":
        return DockerSandbox(seconds)
    if kind == "vercel":
        return VercelSandbox(min(seconds, 2700))  # the free plan allows 45 minutes
    raise ValueError(f"Unknown sandbox {kind!r}. Use docker or vercel.")
