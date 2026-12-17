from __future__ import annotations

import base64
import json
import os
import struct
import time
from typing import Any

import httpx
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import AIFlowConfig, LLMProviderConfig, PortalBrandingConfig
from app.services.hf_client import call_huggingface_chat
from app.services.observability import trace_ai_operation


class PhotoInspectionSchema(BaseModel):
    is_valid_profile_photo: bool = Field(
        description="True only if the image is a valid student portrait/passport-style face photo."
    )
    detected_subject: str = Field(
        description="PERSON_PORTRAIT | ID_DOCUMENT | OBJECT_OR_SCENE | SCREENSHOT_OR_TEXT | BLANK_OR_CORRUPT"
    )
    whats_in_pic: str = Field(
        description="Short, clear description of what is visible in the uploaded picture."
    )
    issues: list[str] = Field(default_factory=list)
    confidence: float = Field(default=0.9, ge=0.0, le=1.0)


def _sniff_image_metadata(raw_bytes: bytes, mime_type: str) -> tuple[bool, str, int | None, int | None]:
    """
    Validate binary image magic bytes (PNG/JPEG/WEBP/GIF) and extract width/height
    without external native dependencies.
    """
    if not raw_bytes or len(raw_bytes) < 24:
        return False, "empty_or_too_small", None, None

    # PNG: 8-byte signature + IHDR chunk (width/height at bytes 16..24)
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n") and len(raw_bytes) >= 24:
        w, h = struct.unpack(">II", raw_bytes[16:24])
        return True, "image/png", w, h

    # JPEG: starts with FFD8, scan SOF0/SOF2 markers for dimensions
    if raw_bytes[:2] == b"\xff\xd8":
        i = 2
        n = len(raw_bytes)
        while i + 9 < n:
            if raw_bytes[i] != 0xFF:
                i += 1
                continue
            marker = raw_bytes[i + 1]
            if marker in (0xC0, 0xC1, 0xC2):
                h, w = struct.unpack(">HH", raw_bytes[i + 5 : i + 9])
                return True, "image/jpeg", w, h
            if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                i += 2
                continue
            if i + 4 > n:
                break
            seg_len = struct.unpack(">H", raw_bytes[i + 2 : i + 4])[0]
            if seg_len < 2:
                break
            i += 2 + seg_len
        return True, "image/jpeg", None, None

    # WEBP: RIFF....WEBP
    if raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return True, "image/webp", None, None

    # GIF: GIF87a / GIF89a
    if raw_bytes[:6] in (b"GIF87a", b"GIF89a") and len(raw_bytes) >= 10:
        w, h = struct.unpack("<HH", raw_bytes[6:10])
        return True, "image/gif", w, h

    return False, (mime_type or "unknown"), None, None


def _heuristic_photo_inspect(
    *,
    raw_bytes: bytes,
    filename: str,
    detected_mime: str,
    width: int | None,
    height: int | None,
) -> PhotoInspectionSchema:
    """Deterministic fallback inspection when Vision LLM/SLM is offline or LOCAL_ONLY."""
    fname = (filename or "").lower()
    issues: list[str] = []

    if any(k in fname for k in ("pan", "aadhar", "aadhaar", "marksheet", "receipt", "invoice", "doc", "card")):
        return PhotoInspectionSchema(
            is_valid_profile_photo=False,
            detected_subject="ID_DOCUMENT",
            whats_in_pic="Filename/layout suggests an ID card or document scan rather than a student passport portrait.",
            issues=["Looks like an ID card or document instead of a student face photo."],
            confidence=0.88,
        )

    if any(k in fname for k in ("screen", "screenshot", "chart", "diagram", "meme")):
        return PhotoInspectionSchema(
            is_valid_profile_photo=False,
            detected_subject="SCREENSHOT_OR_TEXT",
            whats_in_pic="Appears to be a screenshot or graphic rather than a student portrait photo.",
            issues=["Screenshots or graphics cannot be used as an official student profile photo."],
            confidence=0.85,
        )

    if width is not None and height is not None:
        if width < 80 or height < 80:
            issues.append(f"Image resolution is very small ({width}x{height}px).")
        aspect = width / max(1, height)
        if aspect > 1.85 or aspect < 0.45:
            return PhotoInspectionSchema(
                is_valid_profile_photo=False,
                detected_subject="OBJECT_OR_SCENE",
                whats_in_pic=f"Wide or banner-shaped image ({width}x{height}px, aspect {aspect:.2f}); does not match passport/portrait framing.",
                issues=issues + ["Unusual aspect ratio for a student passport photo."],
                confidence=0.82,
            )

    dim_text = f" ({width}x{height}px, {detected_mime})" if width and height else f" ({detected_mime}, {len(raw_bytes)} bytes)"
    return PhotoInspectionSchema(
        is_valid_profile_photo=len(issues) == 0,
        detected_subject="PERSON_PORTRAIT" if len(issues) == 0 else "OBJECT_OR_SCENE",
        whats_in_pic=f"Portrait-framed student photo candidate{dim_text}. Please confirm this clearly shows your face.",
        issues=issues,
        confidence=0.86 if len(issues) == 0 else 0.72,
    )


async def inspect_student_profile_photo(
    db: AsyncSession,
    *,
    raw_bytes: bytes,
    filename: str,
    mime_type: str = "image/png",
) -> dict[str, Any]:
    """
    Inspect an uploaded student profile picture using Admin-configured AI policy:
    - Honors `ai_photo_check_enabled` (Admin toggle ON/OFF)
    - Honors `ai_photo_strict_block` (Block non-portraits vs allow user confirmation)
    - Routes via `ai_photo_provider` (AUTO | OLLAMA | LOCAL_ONLY)
    """
    t0 = time.perf_counter()
    settings = get_settings()

    branding = (await db.execute(select(PortalBrandingConfig).where(PortalBrandingConfig.id == 1))).scalar_one_or_none()
    ai_enabled = branding.ai_photo_check_enabled if branding else True
    strict_block = branding.ai_photo_strict_block if branding else False
    preferred_provider = (branding.ai_photo_provider if branding else "AUTO").upper()

    is_image, detected_mime, width, height = _sniff_image_metadata(raw_bytes, mime_type)

    if not ai_enabled:
        if not is_image:
            return {
                "ai_enabled": False,
                "strict_block": strict_block,
                "is_valid_profile_photo": False,
                "detected_subject": "BLANK_OR_CORRUPT",
                "whats_in_pic": "Uploaded file is not a valid PNG, JPEG, WEBP, or GIF image.",
                "issues": ["Invalid image format."],
                "confidence": 0.99,
                "requires_user_confirmation": False,
                "confirmation_prompt": "Please upload a valid PNG or JPG photo.",
                "model_used": "magic-bytes-check",
                "execution_mode": "ADMIN_AI_DISABLED",
                "latency_ms": max(1, int((time.perf_counter() - t0) * 1000)),
            }
        return {
            "ai_enabled": False,
            "strict_block": False,
            "is_valid_profile_photo": True,
            "detected_subject": "SKIPPED",
            "whats_in_pic": "AI photo inspection is currently disabled by Admin.",
            "issues": [],
            "confidence": 1.0,
            "requires_user_confirmation": False,
            "confirmation_prompt": "",
            "model_used": "disabled-by-admin",
            "execution_mode": "ADMIN_AI_DISABLED",
            "latency_ms": max(1, int((time.perf_counter() - t0) * 1000)),
        }

    # AI Check is ON — first verify valid image binary
    if not is_image:
        return {
            "ai_enabled": True,
            "strict_block": strict_block,
            "is_valid_profile_photo": False,
            "detected_subject": "BLANK_OR_CORRUPT",
            "whats_in_pic": "Not a valid image file (corrupted or unsupported non-image file such as PDF/text).",
            "issues": ["File header is not a valid PNG, JPEG, WEBP, or GIF photo."],
            "confidence": 0.99,
            "requires_user_confirmation": True,
            "confirmation_prompt": "This file does not appear to be a valid photo. Please upload a clear JPG or PNG student portrait.",
            "model_used": "binary-image-validator",
            "execution_mode": "BINARY_REJECT",
            "latency_ms": max(1, int((time.perf_counter() - t0) * 1000)),
        }

    vision_prompt = (
        "You are verifying a student's profile photo for an academic registration portal. "
        "Describe briefly what is in this picture, and decide if it is a valid single-person student portrait/passport photo "
        "(NOT an ID card, document scan, screenshot, landscape, animal, meme, or blank image). "
        "Return ONLY valid JSON with keys: "
        "is_valid_profile_photo (boolean), "
        "detected_subject (PERSON_PORTRAIT | ID_DOCUMENT | OBJECT_OR_SCENE | SCREENSHOT_OR_TEXT | BLANK_OR_CORRUPT), "
        "whats_in_pic (1-2 crisp sentences describing what is in the picture), "
        "issues (array of strings, empty if valid), "
        "confidence (float 0.0-1.0)."
    )

    vision_b64 = raw_bytes
    try:
        import io
        from PIL import Image

        with Image.open(io.BytesIO(raw_bytes)) as im:
            if max(im.size) > 384:
                im = im.convert("RGB")
                im.thumbnail((384, 384))
                buf = io.BytesIO()
                im.save(buf, format="JPEG", quality=75)
                vision_b64 = buf.getvalue()
    except Exception:
        vision_b64 = raw_bytes

    b64_img = base64.b64encode(vision_b64).decode("ascii")
    parsed_result: PhotoInspectionSchema | None = None
    model_used = "local-vision-heuristic"
    execution_mode = "LOCAL_HEURISTIC"

    flow_cfg = (
        await db.execute(
            select(AIFlowConfig).where(AIFlowConfig.flow_key == "PHOTO_INSPECTION", AIFlowConfig.is_deleted == False)  # noqa: E712
        )
    ).scalar_one_or_none()
    use_hf = (preferred_provider != "LOCAL_ONLY") and settings.huggingface_enabled and (
        (flow_cfg and flow_cfg.is_enabled and flow_cfg.engine_type == "HUGGINGFACE")
        or (settings.is_vercel and (flow_cfg is None or flow_cfg.is_enabled))
    )
    use_ollama = (preferred_provider != "LOCAL_ONLY") and (not use_hf) and (
        flow_cfg is None or (flow_cfg.is_enabled and flow_cfg.engine_type == "OLLAMA")
    )

    if use_hf:
        hf_raw, hf_used, _ = await call_huggingface_chat(
            vision_prompt,
            model_id=(flow_cfg.model_id if flow_cfg else None),
            image_b64=b64_img,
            image_mime=detected_mime or "image/jpeg",
            temperature=0.0,
            max_tokens=160,
            timeout_sec=6.0,
        )
        if hf_raw:
            try:
                clean = hf_raw.strip().strip("`")
                if clean.lower().startswith("json"):
                    clean = clean[4:].strip()
                parsed_result = PhotoInspectionSchema.model_validate(json.loads(clean))
                model_used = hf_used
                execution_mode = "LIVE_HUGGINGFACE_VISION"
            except Exception:
                parsed_result = None

    if use_ollama and parsed_result is None:
        rows = (
            await db.execute(
                select(LLMProviderConfig)
                .where(
                    LLMProviderConfig.is_enabled == True,  # noqa: E712
                    LLMProviderConfig.is_deleted == False,  # noqa: E712
                    LLMProviderConfig.provider == "OLLAMA",
                )
                .order_by(LLMProviderConfig.priority_order.asc())
            )
        ).scalars().all()

        target_models: list[tuple[str, str, float]] = []
        if flow_cfg and flow_cfg.model_id:
            target_models.append((flow_cfg.model_id, settings.OLLAMA_BASE_URL, min(3.5, max(1.5, (flow_cfg.timeout_ms or 3500) / 1000.0))))
        for cfg in rows:
            if not any(m[0] == cfg.model_id for m in target_models):
                target_models.append((cfg.model_id, cfg.endpoint_url or settings.OLLAMA_BASE_URL, 3.5))

        for m_id, ep_url, t_sec in target_models:
            if parsed_result is not None:
                break
            ollama_name = m_id.replace("ollama/", "")
            base_url = ep_url.rstrip("/")
            try:
                async with httpx.AsyncClient(timeout=t_sec) as client:
                    resp = await client.post(
                        f"{base_url}/api/generate",
                        json={
                            "model": ollama_name,
                            "prompt": vision_prompt,
                            "images": [b64_img],
                            "stream": False,
                            "format": "json",
                            "keep_alive": "10m",
                            "options": {"num_predict": 140},
                        },
                    )
                    if resp.status_code == 200:
                        raw_resp = (resp.json().get("response") or "").strip()
                        if raw_resp:
                            parsed_result = PhotoInspectionSchema.model_validate(json.loads(raw_resp))
                            model_used = m_id
                            execution_mode = "LIVE_LOCAL_OLLAMA_VISION"
            except Exception:
                parsed_result = None

    if parsed_result is None:
        parsed_result = _heuristic_photo_inspect(
            raw_bytes=raw_bytes,
            filename=filename,
            detected_mime=detected_mime,
            width=width,
            height=height,
        )

    confirmation_prompt = (
        f"AI Inspection: {parsed_result.whats_in_pic} "
        "Please confirm: Is this your official student profile photo?"
    )

    latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
    with trace_ai_operation(
        "ai_photo_inspection",
        run_type="llm",
        inputs={"filename": filename, "mime_type": detected_mime},
        metadata={"model": model_used, "execution_mode": execution_mode},
    ) as tbox:
        tbox["outputs"] = {
            "is_valid_profile_photo": parsed_result.is_valid_profile_photo,
            "detected_subject": parsed_result.detected_subject,
            "latency_ms": latency_ms,
        }

    return {
        "ai_enabled": True,
        "strict_block": strict_block,
        "is_valid_profile_photo": parsed_result.is_valid_profile_photo,
        "detected_subject": parsed_result.detected_subject,
        "whats_in_pic": parsed_result.whats_in_pic,
        "issues": parsed_result.issues,
        "confidence": parsed_result.confidence,
        "width": width,
        "height": height,
        "mime_type": detected_mime,
        "requires_user_confirmation": True,
        "confirmation_prompt": confirmation_prompt,
        "model_used": model_used,
        "execution_mode": execution_mode,
        "latency_ms": latency_ms,
    }
