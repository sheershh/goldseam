"""A small client for any chat-completions endpoint that supports tool calls.

Providers are swappable because free tiers come and go. The agent never depends
on one vendor: it needs `chat()` and nothing else.
"""

from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass, field

import httpx


@dataclass(frozen=True)
class Provider:
    base_url: str
    key_env: str | None
    default_model: str


PROVIDERS = {
    "local": Provider("http://127.0.0.1:8091/v1", None, "qwen3.5-4b"),
    "gemini": Provider(
        "https://generativelanguage.googleapis.com/v1beta/openai",
        "GEMINI_API_KEY",
        "gemini-flash-latest",
    ),
    "groq": Provider("https://api.groq.com/openai/v1", "GROQ_API_KEY", "openai/gpt-oss-120b"),
    "openrouter": Provider("https://openrouter.ai/api/v1", "OPENROUTER_API_KEY", "openrouter/free"),
}


class LLMError(RuntimeError):
    """The model could not be reached or refused the request."""


@dataclass
class ToolCall:
    id: str
    name: str
    args: dict
    error: str | None = None


@dataclass
class Reply:
    text: str
    tool_calls: list[ToolCall]
    message: dict
    tokens_in: int = 0
    tokens_out: int = 0


@dataclass
class LLM:
    provider: str = "local"
    model: str | None = None
    timeout: float = float(os.environ.get("GOLDSEAM_LLM_TIMEOUT", "300"))
    max_retries: int = 5
    tokens_in: int = 0
    tokens_out: int = 0
    calls: int = 0
    _client: httpx.Client | None = field(default=None, repr=False)

    def __post_init__(self) -> None:
        if self.provider not in PROVIDERS:
            raise LLMError(f"Unknown provider {self.provider!r}. Use one of {sorted(PROVIDERS)}.")
        spec = PROVIDERS[self.provider]
        self.model = self.model or os.environ.get("GOLDSEAM_MODEL") or spec.default_model
        headers = {}
        if spec.key_env:
            key = os.environ.get(spec.key_env)
            if not key:
                raise LLMError(f"{spec.key_env} is not set, so {self.provider} cannot be used.")
            headers["Authorization"] = f"Bearer {key}"
        self._client = self._client or httpx.Client(base_url=spec.base_url, headers=headers, timeout=self.timeout)

    def chat(self, messages: list[dict], tools: list[dict] | None = None, max_tokens: int = 4096) -> Reply:
        body: dict = {"model": self.model, "messages": messages, "max_tokens": max_tokens}
        if tools:
            body["tools"] = tools
        data = self._post(body)
        try:
            message = data["choices"][0]["message"]
        except (KeyError, IndexError) as exc:
            raise LLMError(f"Unexpected response shape: {str(data)[:200]}") from exc
        usage = data.get("usage") or {}
        reply = Reply(
            text=(message.get("content") or "").strip(),
            tool_calls=[_parse_call(c) for c in message.get("tool_calls") or []],
            message=_clean(message),
            tokens_in=usage.get("prompt_tokens", 0),
            tokens_out=usage.get("completion_tokens", 0),
        )
        self.calls += 1
        self.tokens_in += reply.tokens_in
        self.tokens_out += reply.tokens_out
        return reply

    def _post(self, body: dict) -> dict:
        last = "no attempt made"
        for attempt in range(self.max_retries):
            try:
                res = self._client.post("/chat/completions", json=body)
            except httpx.HTTPError as exc:
                last = f"{type(exc).__name__}: {exc}"
                if isinstance(exc, httpx.TimeoutException) and attempt:
                    break  # a model this slow will not speed up
            else:
                if res.status_code == 200:
                    return res.json()
                last = f"HTTP {res.status_code}: {res.text[:300]}"
                if res.status_code not in (408, 429) and res.status_code < 500:
                    break
                wait = res.headers.get("retry-after", "")
                if wait.replace(".", "", 1).isdigit() and attempt < self.max_retries - 1:
                    time.sleep(min(float(wait), 60))
                    continue
            if attempt < self.max_retries - 1:
                time.sleep(min(2**attempt, 20))
        raise LLMError(last)


def _parse_call(raw: dict) -> ToolCall:
    fn = raw.get("function") or {}
    name, text = fn.get("name", ""), fn.get("arguments") or "{}"
    try:
        args = json.loads(text) if isinstance(text, str) else text
        if not isinstance(args, dict):
            raise ValueError("arguments must be an object")  # noqa: TRY004
        return ToolCall(raw.get("id") or name, name, args)
    except ValueError as exc:
        return ToolCall(raw.get("id") or name, name, {}, error=f"Arguments were not valid JSON: {exc}")


def _clean(message: dict) -> dict:
    """Keep only what has to be sent back. Reasoning text is dropped; signatures are kept."""
    out = {"role": "assistant", "content": message.get("content") or ""}
    if message.get("tool_calls"):
        out["tool_calls"] = message["tool_calls"]
    return out
