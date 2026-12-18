"""AI engine adapter. Set AI_ENGINE to "gemini" (default, free tier) or "claude".

Both engines take the same prompt and return parsed JSON, so switching needs no other change.
  gemini: GEMINI_API_KEY, optional GEMINI_MODEL
  claude: ANTHROPIC_API_KEY, optional CLAUDE_MODEL
"""
from __future__ import annotations

import json
import os
import re
import time

import requests

GEMINI_MODELS = [m for m in [os.environ.get("GEMINI_MODEL"), "gemini-flash-latest", "gemini-2.5-flash"] if m]
CLAUDE_MODEL = os.environ.get("CLAUDE_MODEL") or "claude-sonnet-5-5"


class AIError(Exception):
    pass


def engine() -> str:
    return (os.environ.get("AI_ENGINE") or "gemini").strip().lower()


def generate_json(system: str, prompt: str, models: list[str] | None = None, tries: int = 4,
                  claude_model: str | None = None) -> tuple[dict, str]:
    """Returns (parsed JSON, engine/model used). Raises AIError if every attempt fails.
    models: Gemini models to try in order (default GEMINI_MODELS). tries: attempts per model."""
    e = engine()
    if e == "claude":
        m = claude_model or CLAUDE_MODEL
        return _claude(system, prompt, m), f"claude:{m}"
    if e == "gemini":
        errors = []
        for model in models or GEMINI_MODELS:
            for attempt in range(tries):
                try:
                    return _gemini(model, system, prompt), f"gemini:{model}"
                except AIError as ex:
                    errors.append(f"{model} try {attempt + 1}: {ex}")
                    print(f"  {errors[-1]}")
                    if "HTTP 404" in str(ex) or "HTTP 400" in str(ex):  # model not available: try the next one
                        break
                    if attempt + 1 < tries:
                        time.sleep(20 * (attempt + 1))  # busy or rate-limited: wait longer each time
        raise AIError(" | ".join(errors))
    raise AIError(f"Unknown AI_ENGINE '{e}' (use gemini or claude)")


def _short(r: requests.Response) -> str:
    try:
        return str(r.json().get("error", {}).get("message", ""))[:200].replace("\n", " ")
    except ValueError:
        return r.text[:200].replace("\n", " ")


def _parse(text: str) -> dict:
    text = text.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        return json.loads(text)
    except json.JSONDecodeError as ex:
        raise AIError(f"not valid JSON ({ex})") from None


def _gemini(model: str, system: str, prompt: str) -> dict:
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        raise AIError("GEMINI_API_KEY is not set")
    try:
        r = _post_gemini(model, key, system, prompt)
    except requests.RequestException as ex:  # timed out or the connection dropped: counts as one failed try
        raise AIError(f"no answer ({type(ex).__name__})") from None
    if r.status_code != 200:
        raise AIError(f"HTTP {r.status_code}: {_short(r)}")
    try:
        parts = r.json()["candidates"][0]["content"]["parts"]
    except (KeyError, IndexError, ValueError):
        raise AIError(f"no answer: {r.text[:300]}") from None
    return _parse("".join(p.get("text", "") for p in parts))


def _post_gemini(model: str, key: str, system: str, prompt: str) -> requests.Response:
    return requests.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": key, "Content-Type": "application/json"},
        json={
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.3},
        },
        timeout=180,
    )


def _claude(system: str, prompt: str, model: str = CLAUDE_MODEL) -> dict:
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not key:
        raise AIError("ANTHROPIC_API_KEY is not set")
    try:
        r = _post_claude(model, key, system, prompt)
    except requests.RequestException as ex:
        raise AIError(f"no answer ({type(ex).__name__})") from None
    if r.status_code != 200:
        raise AIError(f"HTTP {r.status_code}: {r.text[:300]}")
    text = "".join(b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text")
    return _parse(text)


def _post_claude(model: str, key: str, system: str, prompt: str) -> requests.Response:
    return requests.post(
        "https://api.anthropic.com/v1/messages",
        headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
        json={"model": model, "max_tokens": 8000, "system": system,
              "messages": [{"role": "user", "content": prompt + "\n\nReply with the JSON object only."}]},
        timeout=300,
    )
