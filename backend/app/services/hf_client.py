from __future__ import annotations

from typing import Any

import httpx

from app.core.config import get_settings


def strip_hf_prefix(model_id: str | None, *, vision: bool = False) -> str:
    settings = get_settings()
    raw = (model_id or "").strip()
    for prefix in ("huggingface/", "hf/", "ollama/"):
        if raw.startswith(prefix):
            raw = raw[len(prefix) :]
    if not raw or ":" in raw:
        # Local Ollama tags (e.g. gemma4:e2b) map to configured HF hub model
        return settings.DEFAULT_HUGGINGFACE_VISION_MODEL if vision else settings.DEFAULT_HUGGINGFACE_MODEL
    return raw


async def call_huggingface_chat(
    prompt: str,
    *,
    model_id: str | None = None,
    image_b64: str | None = None,
    image_mime: str = "image/jpeg",
    temperature: float = 0.2,
    max_tokens: int = 260,
    timeout_sec: float = 12.0,
) -> tuple[str | None, str, dict[str, int]]:
    """
    Call Hugging Face Router OpenAI-compatible Chat Completions API
    when HUGGINGFACE_API_KEY is configured. Returns (text, model_used, token_usage).
    """
    settings = get_settings()
    api_key = (settings.HUGGINGFACE_API_KEY or "").strip()
    hf_model = strip_hf_prefix(model_id, vision=bool(image_b64))
    empty_usage = {"prompt_tokens": max(40, len(prompt.split())), "completion_tokens": 0}
    if not api_key:
        return None, f"huggingface/{hf_model}", empty_usage

    content: Any = prompt
    if image_b64:
        content = [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": f"data:{image_mime};base64,{image_b64}"}},
        ]

    base_url = settings.HUGGINGFACE_API_BASE_URL.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": hf_model,
                    "messages": [{"role": "user", "content": content}],
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                    "stream": False,
                },
            )
            if resp.status_code == 200:
                data = resp.json()
                choices = data.get("choices") or []
                msg = (choices[0].get("message") or {}) if choices else {}
                raw = (msg.get("content") or "").strip()
                if raw:
                    usage = data.get("usage") or {}
                    tok = {
                        "prompt_tokens": int(usage.get("prompt_tokens", empty_usage["prompt_tokens"])),
                        "completion_tokens": int(usage.get("completion_tokens", len(raw.split()))),
                    }
                    return raw, f"huggingface/{hf_model}", tok
    except Exception:
        pass
    return None, f"huggingface/{hf_model}", empty_usage
