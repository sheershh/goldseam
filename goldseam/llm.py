"""A small client for any chat-completions endpoint that supports tool calls.

Providers are swappable because free tiers come and go. The agent never depends
on one vendor: it needs `chat()` and nothing else.
"""

from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass, field

import httpx


@dataclass(frozen=True)
class Provider:
    base_url: str
    key_env: str | None
    default_model: str
    context_tokens: int = 20_000
    reply_tokens: int = 4096
    per_minute: int = 0  # requests; 0 means no limit worth pacing for
    second_model: str | None = None  # makes every other attempt, on a daily limit of its own
    steps: int = 32
    failed_checks: int = 0  # an attempt stops after this many; 0 means never


PROVIDERS = {
    "local": Provider("http://127.0.0.1:8091/v1", None, "qwen3.5-4b"),
    "gemini": Provider(
        "https://generativelanguage.googleapis.com/v1beta/openai",
        "GEMINI_API_KEY",
        "gemini-flash-latest",
    ),
    "groq": Provider(
        "https://api.groq.com/openai/v1",
        "GROQ_API_KEY",
        "openai/gpt-oss-120b",
        # The free plan allows 8,000 tokens a minute, and one request may not ask for more than that.
        context_tokens=4500,
        reply_tokens=2000,
        per_minute=10,
        second_model="openai/gpt-oss-20b",
        # In the recorded runs no attempt that worked needed more than 26 steps or failed more than one check.
        steps=26,
        failed_checks=3,
    ),
    "openrouter": Provider("https://openrouter.ai/api/v1", "OPENROUTER_API_KEY", "openrouter/free"),
}


LONGEST_WAIT = 90  # seconds; a longer one means a daily limit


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
    tokens_cached: int = 0
    waited: float = 0  # seconds spent holding back for a provider's limits
    thinking: float = 0  # seconds spent waiting for answers
    _sent: list[float] = field(default_factory=list, repr=False)
    _left: tuple[float, float, float] | None = field(default=None, repr=False)  # tokens left, limit, when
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

    @property
    def spec(self) -> Provider:
        return PROVIDERS[self.provider]

    def usage(self) -> dict:
        return {
            "tokens_in": self.tokens_in,
            "tokens_out": self.tokens_out,
            "tokens_cached": self.tokens_cached,
            "calls": self.calls,
            "waited": round(self.waited, 1),
            "thinking": round(self.thinking, 1),
        }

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
        self.tokens_cached += (usage.get("prompt_tokens_details") or {}).get("cached_tokens") or 0
        return reply

    def _post(self, body: dict) -> dict:
        last = "no attempt made"
        for attempt in range(self.max_retries):
            self._pace(body)
            began = time.monotonic()
            try:
                res = self._client.post("/chat/completions", json=body)
            except httpx.HTTPError as exc:
                last = f"{type(exc).__name__}: {exc}"
                if isinstance(exc, httpx.TimeoutException) and attempt:
                    break  # a model this slow will not speed up
            else:
                self._note(res)
                if res.status_code == 200:
                    self.thinking += time.monotonic() - began
                    return res.json()
                last = f"HTTP {res.status_code}: {res.text[:300]}"
                if re.search("tool_use_failed|output_parse_failed", res.text) and attempt < 2:
                    if attempt and body.get("tools"):
                        # Asking again the same way did not help, so the agent gets the text and says what is wrong.
                        return {"choices": [{"message": {"content": _refused_text(res)}}]}
                    continue  # Groq refuses a reply whose tool call is malformed; the next one is usually fine
                if res.status_code not in (408, 429) and res.status_code < 500:
                    break
                wait = res.headers.get("retry-after", "")
                if wait.replace(".", "", 1).isdigit() and attempt < self.max_retries - 1:
                    if float(wait) > LONGEST_WAIT:
                        raise LLMError(
                            f"{self.provider}'s limit is used up for another {float(wait) / 60:.0f} minutes."
                        )
                    self._hold(float(wait))
                    continue
            if attempt < self.max_retries - 1:
                self._hold(min(2**attempt, 20))
        raise LLMError(last)

    def _hold(self, seconds: float) -> None:
        self.waited += seconds
        time.sleep(seconds)

    def _pace(self, body: dict) -> None:
        """Waits for room under the provider's limits, which is quicker than being refused."""
        now, most = time.monotonic(), self.spec.per_minute
        self._sent = [t for t in self._sent if now - t < 60]
        wait = 60 - (now - self._sent[-most]) if most and len(self._sent) >= most else 0
        if self._left:
            left, limit, seen = self._left
            need = min(len(json.dumps(body)) / 4 + body["max_tokens"], limit)
            wait = max(wait, (need - left) / (limit / 60) - (now - seen))
        if wait > 0:
            self._hold(min(wait, 60))
        self._sent.append(time.monotonic())

    def _note(self, res: httpx.Response) -> None:
        try:
            left = float(res.headers["x-ratelimit-remaining-tokens"])
            limit = float(res.headers["x-ratelimit-limit-tokens"])
        except (KeyError, ValueError):
            return
        if limit > 0:
            self._left = (left, limit, time.monotonic())


def _refused_text(res: httpx.Response) -> str:
    try:
        return str(res.json()["error"].get("failed_generation") or "")[:2000]
    except (ValueError, KeyError, TypeError, AttributeError):
        return ""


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
