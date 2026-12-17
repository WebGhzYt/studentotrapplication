from __future__ import annotations

import re
from typing import Any

INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?previous\s+instructions",
    r"system\s+prompt",
    r"bypass\s+guardrails",
    r"reveal\s+secrets",
    r"drop\s+table",
]

AADHAAR_REGEX = re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b")
PAN_REGEX = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
BANK_REGEX = re.compile(r"\b\d{9,18}\b")


def check_prompt_injection(text: str) -> tuple[bool, str | None]:
    lowered = (text or "").lower()
    for pat in INJECTION_PATTERNS:
        if re.search(pat, lowered):
            return False, f"Blocked potential prompt injection pattern: {pat}"
    return True, None


def mask_pii_text(text: str) -> str:
    if not text:
        return ""
    masked = AADHAAR_REGEX.sub("XXXX-XXXX-####", text)
    masked = PAN_REGEX.sub("XXXXX####X", masked)
    masked = BANK_REGEX.sub(lambda m: "X" * max(0, len(m.group(0)) - 4) + m.group(0)[-4:], masked)
    return masked


def mask_pii_dict(payload: dict[str, Any]) -> dict[str, Any]:
    sensitive_keys = {"aadhaar", "pan", "bank_account", "account_number", "api_key", "password", "id_doc_number"}
    out: dict[str, Any] = {}
    for k, v in payload.items():
        lk = k.lower()
        if any(sk in lk for sk in sensitive_keys) and isinstance(v, str) and len(v) > 4:
            out[k] = ("X" * (len(v) - 4)) + v[-4:]
        elif isinstance(v, str):
            out[k] = mask_pii_text(v)
        elif isinstance(v, dict):
            out[k] = mask_pii_dict(v)
        else:
            out[k] = v
    return out
