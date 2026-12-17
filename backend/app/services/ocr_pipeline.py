from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import re
import sys
import tempfile
import time
import zlib
from pathlib import Path
from typing import Any

try:
    import fitz  # type: ignore[import-not-found]
except ImportError:
    fitz = None  # type: ignore[assignment]
import httpx
from PIL import Image, ImageFilter, ImageOps
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import AIFlowConfig, LLMProviderConfig
from app.services.guardrails_service import check_prompt_injection, mask_pii_text
from app.services.hf_client import call_huggingface_chat
from app.services.observability import trace_ai_operation

_WIN_OCR_SCRIPT = Path(__file__).resolve().parent / "win_ocr.ps1"
_PLACEHOLDER_IDS = {"ABCDE1234F", "123456789012", "549288103412", "DL1420240019283"}
_PLACEHOLDER_NAMES = {"RAMESH KUMAR", "SURESH KUMAR", "ROHAN KULKARNI", "PRIYA NAIR"}

_PAN_HEADER_WORDS = (
    "INCOME",
    "TAX",
    "DEPARTMENT",
    "GOVT",
    "GOVE",
    "GOVI",
    "GOW",
    "INDIA",
    "PERMANENT",
    "ACCOUNT",
    "NUMBER",
    "SIGNATURE",
    "CARD",
    "FATHER",
    "DATE OF BIRTH",
    "BIRTH",
)


class ExtractedIdentitySchema(BaseModel):
    doc_type: str = Field(description="PAN, AADHAAR, DL, ID_CARD, MARKSHEET, or JAN_AADHAAR")
    full_name: str | None = None
    father_name: str | None = None
    mother_name: str | None = None
    dob: str | None = Field(default=None, description="YYYY-MM-DD")
    gender_code: str | None = Field(default=None, description="MALE, FEMALE, OTHER, or null when not visible")
    id_number: str | None = None
    address_line1: str | None = None
    state_code: str | None = None
    district_name: str | None = None
    pincode: str | None = None
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)


def _normalize_date_to_iso(raw_date: str | None) -> str | None:
    if not raw_date:
        return None
    s = raw_date.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return s
    # Handle single-char OCR clipping on 2-digit day like "'6/12/1981" -> "16/12/1981"
    s = re.sub(r"^['`Iil|](\d[/\-.]\d{2}[/\-.]\d{4})$", r"1\1", s)
    m = re.fullmatch(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})", s)
    if m:
        dd, mm, yyyy = m.groups()
        d_i, m_i, y_i = int(dd), int(mm), int(yyyy)
        if 1 <= m_i <= 12 and 1 <= d_i <= 31 and 1940 <= y_i <= 2025:
            return f"{y_i:04d}-{m_i:02d}-{d_i:02d}"
    return None


def _prepare_card_image_bytes(raw_bytes: bytes) -> tuple[bytes | None, str | None, str]:
    """
    Auto-crop blank A4 scanner margins around an ID card, normalize EXIF orientation,
    and resize to ~1200px JPEG for crisp OCR and fast Vision LLM inference.
    """
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img).convert("RGB")
            total_area = max(1, img.width * img.height)

            # Detect non-white card bounding box when card is on a large scanner sheet
            gray = img.convert("L").filter(ImageFilter.MedianFilter(size=9))
            mask = gray.point(lambda px: 255 if px < 192 else 0)
            bbox = mask.getbbox()
            if bbox:
                bw = bbox[2] - bbox[0]
                bh = bbox[3] - bbox[1]
                crop_area = bw * bh
                if bw >= 160 and bh >= 100 and (0.04 * total_area <= crop_area <= 0.86 * total_area):
                    pad = 26
                    img = img.crop(
                        (
                            max(0, bbox[0] - pad),
                            max(0, bbox[1] - pad),
                            min(img.width, bbox[2] + pad),
                            min(img.height, bbox[3] + pad),
                        )
                    )

            target_w = 1200
            if img.width < target_w and img.width >= 200:
                scale = target_w / img.width
                img = img.resize((target_w, max(1, int(img.height * scale))), Image.Resampling.LANCZOS)
            elif max(img.width, img.height) > 1500:
                img.thumbnail((1500, 1500), Image.Resampling.LANCZOS)

            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=93)
            jpeg_bytes = buf.getvalue()
            return jpeg_bytes, base64.b64encode(jpeg_bytes).decode("ascii"), "image/jpeg"
    except Exception:
        return None, None, "application/octet-stream"


async def _run_windows_ocr_async(image_bytes: bytes) -> str:
    """Run Windows built-in WinRT OCR (`Windows.Media.Ocr`) in <1.5s without blocking event loop."""
    if sys.platform != "win32" or not _WIN_OCR_SCRIPT.exists() or not image_bytes:
        return ""
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tf:
            tf.write(image_bytes)
            tmp_path = tf.name

        flags = 0x08000000  # CREATE_NO_WINDOW
        proc = await asyncio.create_subprocess_exec(
            "powershell",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(_WIN_OCR_SCRIPT),
            "-ImgPath",
            tmp_path,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            creationflags=flags,
        )
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=8.0)
        if proc.returncode == 0 and stdout:
            return stdout.decode("utf-8", errors="ignore").strip()
    except Exception:
        return ""
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
    return ""


def _extract_pdf_text_and_image(raw_bytes: bytes) -> tuple[str, bytes | None, str | None, str]:
    """Extract PDF text and render its first page for local OCR/Vision extraction."""
    if fitz is not None:
        try:
            with fitz.open(stream=raw_bytes, filetype="pdf") as pdf:
                if pdf.page_count:
                    text_chunks = [page.get_text("text") for page in pdf]
                    page = pdf[0]
                    max_dimension = max(page.rect.width, page.rect.height)
                    scale = min(2.0, 1600 / max_dimension) if max_dimension else 1.0
                    pixmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
                    img_bytes, img_b64, img_mime = _prepare_card_image_bytes(pixmap.tobytes("png"))
                    extracted_text = re.sub(r"\s+", " ", " ".join(text_chunks)).strip()
                    return extracted_text, img_bytes, img_b64, img_mime
        except Exception:
            pass

    # Retain lightweight extraction for malformed PDFs that still contain readable streams.
    text_chunks: list[str] = []
    best_jpeg: bytes | None = None

    pos = 0
    while True:
        start = raw_bytes.find(b"\xff\xd8\xff", pos)
        if start == -1:
            break
        end = raw_bytes.find(b"\xff\xd9", start + 3)
        if end == -1:
            break
        candidate = raw_bytes[start : end + 2]
        if best_jpeg is None or len(candidate) > len(best_jpeg):
            best_jpeg = candidate
        pos = end + 2

    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", raw_bytes, re.DOTALL):
        stream_data = m.group(1)
        decoded_stream = stream_data
        if b"\x78\x9c" in stream_data[:8] or b"\x78\x01" in stream_data[:8] or b"\x78\xda" in stream_data[:8]:
            try:
                decoded_stream = zlib.decompress(stream_data)
            except Exception:
                decoded_stream = stream_data
        try:
            s_text = decoded_stream.decode("latin-1", errors="ignore")
            literals = re.findall(r"\(([^()\\]*(?:\\.[^()\\]*)*)\)", s_text)
            if literals:
                cleaned = " ".join(lit.replace("\\n", " ").replace("\\r", " ") for lit in literals)
                if len(cleaned.strip()) > 2:
                    text_chunks.append(cleaned)
        except Exception:
            pass

    extracted_text = re.sub(r"\s+", " ", " ".join(text_chunks)).strip()
    if best_jpeg:
        img_bytes, img_b64, img_mime = _prepare_card_image_bytes(best_jpeg)
    else:
        img_bytes, img_b64, img_mime = None, None, "application/pdf"
    return extracted_text, img_bytes, img_b64, img_mime


def _extract_attachment_content(raw_bytes: bytes | None, filename: str) -> tuple[str, bytes | None, str | None, str]:
    if not raw_bytes:
        return "", None, None, "application/octet-stream"

    if raw_bytes.startswith(b"%PDF") or filename.lower().endswith(".pdf"):
        return _extract_pdf_text_and_image(raw_bytes)

    img_bytes, img_b64, img_mime = _prepare_card_image_bytes(raw_bytes)
    if img_b64:
        return "", img_bytes, img_b64, img_mime

    try:
        txt = raw_bytes[:16384].decode("utf-8", errors="ignore").strip()
        txt = re.sub(r"[^\x20-\x7E\n\r\t\u0900-\u097F]", " ", txt)
        txt = re.sub(r"[ \t]+", " ", txt).strip()
        return txt, None, None, "text/plain"
    except Exception:
        return "", None, None, "application/octet-stream"


def _is_pan_header_or_noise(line: str) -> bool:
    up = line.strip().upper()
    if len(up) < 3 or any(ch.isdigit() for ch in up):
        return True
    if any(hdr in up for hdr in _PAN_HEADER_WORDS):
        return True
    # Must look like letters + spaces (2..45 chars)
    if not re.fullmatch(r"[A-Z][A-Z\s.]{1,44}", up):
        return True
    return False


def _heuristic_extract(raw_text: str, doc_type: str, filename: str) -> tuple[ExtractedIdentitySchema, bool]:
    """
    Layout-aware deterministic Indian ID parser (handles both labeled text hints
    and multi-line OCR output from PAN, Aadhaar, Driving License, and Jan Aadhaar).
    """
    text = raw_text or ""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]

    pan_match = re.search(r"\b([A-Z]{5}\d{4}[A-Z])\b", text.upper())
    aadhaar_match = re.search(r"\b([2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4})\b", text)
    dl_match = re.search(r"\b([A-Z]{2}\d{2}[\s-]?\d{4}\d{7})\b", text.upper())
    ja_match = re.search(r"\b(\d{10})\b", text)
    pin_match = re.search(r"\b([1-9]\d{5})\b", text)
    dob_iso_match = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", text)
    dob_ind_match = re.search(r"(?:^|\s)(['`Iil|]?\d{1,2}[/\-.]\d{2}[/\-.]\d{4})\b", text)

    id_num: str | None = None
    if doc_type == "PAN" and pan_match:
        id_num = pan_match.group(1)
    elif doc_type == "AADHAAR" and aadhaar_match:
        id_num = re.sub(r"[\s-]", "", aadhaar_match.group(1))
    elif doc_type == "DL" and dl_match:
        id_num = re.sub(r"[\s-]", "", dl_match.group(1))
    elif doc_type == "JAN_AADHAAR" and ja_match:
        id_num = ja_match.group(1)
    else:
        id_num = (
            (pan_match.group(1) if pan_match else None)
            or (re.sub(r"[\s-]", "", aadhaar_match.group(1)) if aadhaar_match else None)
            or (re.sub(r"[\s-]", "", dl_match.group(1)) if dl_match else None)
            or (ja_match.group(1) if ja_match else None)
        )

    dob_val = dob_iso_match.group(1) if dob_iso_match else (
        _normalize_date_to_iso(dob_ind_match.group(1)) if dob_ind_match else None
    )

    name_match = re.search(r"(?:name|candidate|applicant)\s*[:\-]\s*([A-Za-z][A-Za-z\s]{2,50})", text, re.IGNORECASE)
    father_match = re.search(r"(?:father|s/o|d/o|c/o)\s*[:\-]?\s*([A-Za-z][A-Za-z\s]{2,50})", text, re.IGNORECASE)
    addr_match = re.search(r"(?:address|addr)\s*[:\-]\s*([^\n]{5,120})", text, re.IGNORECASE)

    full_name = name_match.group(1).strip() if name_match else None
    father_name = father_match.group(1).strip() if father_match else None

    # Line-position fallback for classic Indian PAN cards (Name above Father's Name above DOB/PAN)
    if doc_type == "PAN" and not full_name and lines:
        dob_or_pan_idx = len(lines)
        for idx, ln in enumerate(lines):
            if re.search(r"[A-Z]{5}\d{4}[A-Z]", ln.upper()) or re.search(r"\d{1,2}[/\-.]\d{2}[/\-.]\d{4}", ln):
                dob_or_pan_idx = idx
                break
        candidate_lines = [ln for ln in lines[:dob_or_pan_idx] if not _is_pan_header_or_noise(ln)]
        if len(candidate_lines) >= 2:
            full_name = candidate_lines[0].title() if candidate_lines[0].isupper() else candidate_lines[0]
            father_name = candidate_lines[1].title() if candidate_lines[1].isupper() else candidate_lines[1]
        elif len(candidate_lines) == 1:
            full_name = candidate_lines[0].title() if candidate_lines[0].isupper() else candidate_lines[0]

    # Line-position fallback for Aadhaar / DL / ID_CARD when unlabeled
    if doc_type != "PAN" and not full_name and lines:
        for ln in lines:
            if not _is_pan_header_or_noise(ln):
                full_name = ln.title() if ln.isupper() else ln
                break

    gender_match = re.search(
        r"\b(female|male|other|transgender)\b|महिला|पुरुष|अन्य",
        text,
        re.IGNORECASE,
    )
    gender_map = {
        "female": "FEMALE",
        "महिला": "FEMALE",
        "male": "MALE",
        "पुरुष": "MALE",
        "other": "OTHER",
        "transgender": "OTHER",
        "अन्य": "OTHER",
    }
    gender = gender_map.get(gender_match.group(0).casefold()) if gender_match else None

    found_any = bool(id_num or dob_val or full_name or father_name or pin_match or addr_match)
    return (
        ExtractedIdentitySchema(
            doc_type=doc_type,
            full_name=full_name,
            father_name=father_name,
            dob=dob_val,
            gender_code=gender,
            id_number=id_num,
            address_line1=addr_match.group(1).strip() if addr_match else None,
            state_code="RJ" if doc_type == "JAN_AADHAAR" else None,
            district_name=None,
            pincode=pin_match.group(1) if pin_match else None,
            confidence=0.88 if (id_num and (full_name or dob_val)) else (0.78 if found_any else 0.25),
        ),
        found_any,
    )


def _clean_json_response(raw: str) -> dict[str, Any]:
    txt = (raw or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt)
    start = txt.find("{")
    end = txt.rfind("}")
    if start != -1 and end != -1 and end > start:
        txt = txt[start : end + 1]
    return json.loads(txt)


def _is_hallucinated_sample(ext: ExtractedIdentitySchema, source_text: str) -> bool:
    """Reject canned Vision LLM placeholder outputs if those strings never appeared in source text."""
    src_up = (source_text or "").upper()
    if ext.id_number and ext.id_number.upper() in _PLACEHOLDER_IDS and ext.id_number.upper() not in src_up:
        return True
    if ext.full_name and ext.full_name.strip().upper() in _PLACEHOLDER_NAMES and ext.full_name.strip().upper() not in src_up:
        return True
    return False


async def run_ocr_and_pydantic_extraction(
    db: AsyncSession,
    doc_type: str,
    filename: str,
    raw_bytes: bytes | None = None,
    hint_text: str = "",
) -> dict[str, Any]:
    """
    Layout-aware Document & Vision OCR Extraction + Pydantic Schema Validation:
    1. Crops/enhances ID card image & extracts PDF streams.
    2. Runs fast local Windows WinRT OCR (~1s) when image is attached.
    3. Parses Indian ID fields deterministically & optionally refines via Cloud Vision LLM or Ollama.
    """
    t0 = time.perf_counter()
    settings = get_settings()

    attachment_text, img_bytes, img_b64, img_mime = _extract_attachment_content(raw_bytes, filename)
    win_ocr_text = ""
    if img_bytes:
        win_ocr_text = await _run_windows_ocr_async(img_bytes)

    combined_input = "\n".join(p for p in [hint_text.strip(), attachment_text.strip(), win_ocr_text.strip()] if p).strip()

    safe_ok, injection_reason = check_prompt_injection(combined_input)
    if not safe_ok:
        return {
            "status": "BLOCKED",
            "reason": injection_reason,
            "model_used": "guardrails-ai-v0.11",
            "latency_ms": int((time.perf_counter() - t0) * 1000),
            "token_usage": {"prompt_tokens": 0, "completion_tokens": 0},
            "extracted": None,
        }

    flow_cfg = (
        await db.execute(
            select(AIFlowConfig).where(AIFlowConfig.flow_key == "DOCUMENT_OCR", AIFlowConfig.is_deleted == False)  # noqa: E712
        )
    ).scalar_one_or_none()

    configs = (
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

    heuristic_res, found_local_ocr = _heuristic_extract(combined_input, doc_type, filename)

    prompt = (
        f"You are an expert Indian KYC document OCR extractor. Document type selected: {doc_type} (filename: {filename}).\n"
        f"{'Extracted OCR lines/hint:\n' + combined_input[:1800] if combined_input else 'Read all details directly from the attached document image.'}\n\n"
        "Extract ONLY facts actually visible in the document. Do NOT invent fake names like Ramesh Kumar or ABCDE1234F. "
        "If a field is not visible or unreadable, set it to null.\n"
        "Return ONLY valid JSON with exact keys:\n"
        "doc_type (string), full_name (string|null), father_name (string|null), mother_name (string|null), "
        "dob (YYYY-MM-DD string|null), gender_code ('MALE'|'FEMALE'|'OTHER'|null), "
        "id_number (string|null — e.g. 12-digit Aadhaar, 10-char PAN, DL number, or 10-digit Jan Aadhaar), "
        "address_line1 (string|null), state_code (2-letter Indian state code like 'RJ','DL','MH','UP'|null), "
        "district_name (string|null), pincode (6-digit string|null), confidence (float 0.0-1.0)."
    )

    model_used = "winrt-local-ocr" if win_ocr_text else "local-ocr-rules"
    execution_mode = "LOCAL_WINRT_OCR" if win_ocr_text else "LOCAL_RULES_FALLBACK"
    token_usage = {"prompt_tokens": 80, "completion_tokens": 45}
    extracted: ExtractedIdentitySchema | None = None
    last_error: str | None = None

    use_hf = settings.huggingface_enabled and (
        (flow_cfg and flow_cfg.is_enabled and flow_cfg.engine_type == "HUGGINGFACE")
        or (settings.is_vercel and (flow_cfg is None or flow_cfg.is_enabled))
    )
    use_ollama = (not use_hf) and (
        (flow_cfg is None) or (flow_cfg.is_enabled and flow_cfg.engine_type == "OLLAMA")
    )
    target_models: list[tuple[str, str, float]] = []
    if use_ollama:
        if flow_cfg and flow_cfg.model_id:
            target_models.append((flow_cfg.model_id, settings.OLLAMA_BASE_URL, max(5.0, (flow_cfg.timeout_ms or 35000) / 1000.0)))
        for cfg in configs:
            if not any(m[0] == cfg.model_id for m in target_models):
                target_models.append((cfg.model_id, cfg.endpoint_url or settings.OLLAMA_BASE_URL, 35.0))

    if (img_b64 or combined_input) and settings.huggingface_enabled and (use_hf or not target_models):
        hf_raw, hf_used, hf_tok = await call_huggingface_chat(
            prompt,
            model_id=(flow_cfg.model_id if flow_cfg else None),
            image_b64=img_b64,
            image_mime=img_mime or "image/jpeg",
            temperature=0.0,
            max_tokens=240,
            timeout_sec=15.0,
        )
        if hf_raw:
            try:
                parsed = _clean_json_response(hf_raw)
                parsed.setdefault("doc_type", doc_type)
                if parsed.get("dob"):
                    parsed["dob"] = _normalize_date_to_iso(str(parsed["dob"])) or parsed["dob"]
                candidate = ExtractedIdentitySchema.model_validate(parsed)
                if not _is_hallucinated_sample(candidate, combined_input):
                    extracted = candidate
                    model_used = hf_used
                    execution_mode = "LIVE_HUGGINGFACE_VISION" if img_b64 else "LIVE_HUGGINGFACE_TEXT"
                    token_usage = hf_tok
            except Exception as exc:
                last_error = str(exc)

    # Local execution fallback: WinRT OCR first, then local Ollama Vision if needed
    if use_ollama and extracted is None and (img_b64 or combined_input) and not (found_local_ocr and win_ocr_text):
        for m_id, ep_url, t_sec in target_models:
            if extracted is not None:
                break
            ollama_model_name = m_id.replace("ollama/", "")
            base_url = ep_url.rstrip("/")
            payload: dict[str, Any] = {
                "model": ollama_model_name,
                "prompt": prompt,
                "stream": False,
                "think": False,
                "format": "json",
                "options": {"temperature": 0.0, "num_predict": 220},
            }
            if img_b64:
                payload["images"] = [img_b64]
            try:
                async with httpx.AsyncClient(timeout=t_sec if img_b64 else min(t_sec, 20.0)) as client:
                    resp = await client.post(f"{base_url}/api/generate", json=payload)
                    if resp.status_code == 200:
                        body = resp.json()
                        raw_resp = (body.get("response") or "").strip()
                        if raw_resp:
                            parsed = _clean_json_response(raw_resp)
                            parsed.setdefault("doc_type", doc_type)
                            if parsed.get("dob"):
                                parsed["dob"] = _normalize_date_to_iso(str(parsed["dob"])) or parsed["dob"]
                            candidate = ExtractedIdentitySchema.model_validate(parsed)
                            if not _is_hallucinated_sample(candidate, combined_input):
                                extracted = candidate
                                model_used = m_id
                                execution_mode = "LIVE_LOCAL_OLLAMA_VISION" if img_b64 else "LIVE_LOCAL_OLLAMA_TEXT"
                                token_usage = {
                                    "prompt_tokens": int(body.get("prompt_eval_count", 180)),
                                    "completion_tokens": int(body.get("eval_count", 95)),
                                }
                    else:
                        last_error = f"Ollama HTTP {resp.status_code}"
            except Exception as exc:
                last_error = str(exc)
                extracted = None

    warning: str | None = None
    if extracted is None:
        extracted = heuristic_res
        if win_ocr_text and found_local_ocr:
            model_used = "windows-winrt-ocr+indian-id-parser"
            execution_mode = "LOCAL_WINRT_OCR_PYDANTIC"
        else:
            model_used = f"{model_used}+local-parser"
        if not raw_bytes and not combined_input:
            warning = "No attachment uploaded and no hint text provided. Upload an image or PDF first."
        elif not found_local_ocr:
            warning = (
                "Could not extract text fields from this attachment automatically"
                + (f" ({last_error})" if last_error else "")
                + ". Ensure a clear ID photo or local Ollama Vision model (e.g. gemma4:e2b / gemma3:4b) is running."
            )

    latency_ms = int((time.perf_counter() - t0) * 1000)
    with trace_ai_operation(
        "ocr_document_extraction",
        run_type="tool",
        inputs={"doc_type": doc_type, "filename": filename, "has_image": bool(img_b64)},
        metadata={"model": model_used, "execution_mode": execution_mode},
    ) as tbox:
        tbox["outputs"] = {"status": "SUCCESS", "confidence": extracted.confidence, "latency_ms": latency_ms}
    return {
        "status": "SUCCESS",
        "model_used": model_used,
        "execution_mode": execution_mode,
        "has_image": bool(img_b64),
        "has_text": bool(combined_input),
        "warning": warning,
        "latency_ms": latency_ms,
        "token_usage": token_usage,
        "extracted": extracted.model_dump(),
        "masked_preview": mask_pii_text(json.dumps(extracted.model_dump())),
    }
