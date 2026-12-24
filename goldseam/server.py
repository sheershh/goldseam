"""Streams a live run to the browser as server-sent events."""

from __future__ import annotations

import json
import os
import queue
import threading
from collections.abc import Iterator

from fastapi import FastAPI
from fastapi.responses import StreamingResponse

from .agent import Limits
from .github import GitHubError, fetch_issue
from .llm import LLM, LLMError
from .runner import repair

app = FastAPI(title="Goldseam", docs_url=None, redoc_url=None, openapi_url=None)
# One run at a time: a laptop has room for one model, and free quotas for few sandboxes.
_busy = threading.Lock()


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "busy": _busy.locked()}


def _frame(event: dict) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


def _stream(url: str) -> Iterator[str]:
    if not _busy.acquire(blocking=False):
        yield _frame({"kind": "problem", "text": "Another run is in progress. Try again when it has finished."})
        return
    events: queue.Queue[dict | None] = queue.Queue()

    def work() -> None:
        try:
            llm = LLM(os.environ.get("GOLDSEAM_PROVIDER", "local"))
            repair(fetch_issue(url), llm, os.environ.get("GOLDSEAM_SANDBOX", "vercel"), Limits(), events.put)
        except (GitHubError, LLMError, RuntimeError, ValueError) as exc:
            events.put({"kind": "problem", "text": str(exc)})
        except Exception:
            events.put({"kind": "problem", "text": "The run stopped because of an internal error. See the server log."})
            raise
        finally:
            events.put(None)
            _busy.release()

    threading.Thread(target=work, daemon=True).start()
    while True:
        try:
            event = events.get(timeout=15)
        except queue.Empty:
            yield ": still working\n\n"  # keeps proxies from closing a quiet connection
            continue
        if event is None:
            return
        yield _frame(event)


@app.get("/api/live")
def live(issue: str) -> StreamingResponse:
    return StreamingResponse(
        _stream(issue), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )
