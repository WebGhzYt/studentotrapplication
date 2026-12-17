from __future__ import annotations

import json
import re
import secrets
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.redis_client import get_redis
from app.db.models import JanAadhaarConfig

_MOCK_JSON_PATH = Path(__file__).resolve().parents[3] / "documents" / "jan_aadhar_sample_mock_data.json"
_SAMPLE_RJ_DISTRICTS = [
    "Jaipur",
    "Jodhpur",
    "Udaipur",
    "Ajmer",
    "Kota",
    "Bikaner",
    "Alwar",
    "Sikar",
    "Bharatpur",
    "Pali",
]


@lru_cache(maxsize=1)
def _load_mock_json_entries() -> list[dict[str, Any]]:
    """Load Rajasthan Jan Aadhaar multi-step sample mock entries from documents JSON."""
    if not _MOCK_JSON_PATH.exists():
        return []
    try:
        payload = json.loads(_MOCK_JSON_PATH.read_text(encoding="utf-8"))
        entries = payload.get("sample_api_responses") or []
        return [e for e in entries if isinstance(e, dict) and e.get("janId")]
    except Exception:
        return []


def _normalize_dob_ddmmyyyy(raw_dob: str | None) -> str:
    s = (raw_dob or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return s
    m = re.fullmatch(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})", s)
    if m:
        dd, mm, yyyy = m.groups()
        return f"{int(yyyy):04d}-{int(mm):02d}-{int(dd):02d}"
    return "2006-07-15"


def _normalize_indian_mobile(raw_mob: Any, fallback_suffix: str) -> str:
    digits = re.sub(r"\D", "", str(raw_mob or ""))
    if re.fullmatch(r"[6-9]\d{9}", digits):
        return digits
    if len(digits) >= 9:
        return "9" + digits[-9:]
    return f"98290{fallback_suffix.zfill(5)[:5]}"


def _normalize_indian_pincode(raw_pin: Any, sample_index: int) -> str:
    digits = re.sub(r"\D", "", str(raw_pin or ""))
    if re.fullmatch(r"[1-9]\d{5}", digits):
        return digits
    return f"3020{(10 + sample_index):02d}"


def _normalize_indian_ifsc(raw_ifsc: Any) -> str:
    clean = re.sub(r"[^A-Za-z0-9]", "", str(raw_ifsc or "")).upper()
    if re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", clean):
        return clean
    prefix = re.sub(r"[^A-Z]", "B", clean[:4].ljust(4, "B"))
    suffix = clean[5:11].ljust(6, "0") if len(clean) > 5 else "001234"
    return f"{prefix}0{suffix}"


def _map_step2_member_to_profile(
    *,
    jan_aadhaar_id: str,
    member: dict[str, Any],
    sample_index: int = 1,
    requested_gender: str | None = None,
) -> dict[str, Any]:
    """Map Jan Aadhaar Step-2 member object into validated Student OTR profile fields."""
    suffix = jan_aadhaar_id.strip()[-4:] if len(jan_aadhaar_id.strip()) >= 4 else "1042"
    raw_gender = (requested_gender or member.get("GENDER") or "MALE").strip().upper()
    gender_code = raw_gender if raw_gender in ("MALE", "FEMALE", "OTHER") else "MALE"
    raw_cat = str(member.get("CATEGORY_DESC_LL") or "GENERAL").strip().upper()
    category = raw_cat if raw_cat in ("GENERAL", "OBC", "SC", "ST", "EWS") else "GENERAL"

    full_name = str(member.get("NAME_EN") or "Student Applicant").strip().title()
    father_name = str(member.get("FATHER_NAME_EN") or "Father Name").strip().title()
    mother_name = str(member.get("MOTHER_NAME_EN") or "Mother Name").strip().title()
    street = str(member.get("STREET_NAME_EN") or "").strip().title()
    raw_addr = str(member.get("ADDRESS") or "").strip()
    district = _SAMPLE_RJ_DISTRICTS[(max(1, sample_index) - 1) % len(_SAMPLE_RJ_DISTRICTS)]

    acct_digits = re.sub(r"\D", "", str(member.get("ACCOUNT_NO") or ""))
    if len(acct_digits) < 9:
        acct_digits = f"31400982{suffix.zfill(4)}"

    return {
        "jan_aadhaar_id": jan_aadhaar_id.strip().upper(),
        "member_id": member.get("SRDR_MID"),
        "full_name": full_name,
        "father_name": father_name,
        "mother_name": mother_name,
        "dob": _normalize_dob_ddmmyyyy(member.get("DOB")),
        "gender_code": gender_code,
        "category": category,
        "mobile": _normalize_indian_mobile(member.get("MOBILE_NO"), suffix),
        "address_line1": raw_addr[:180] if len(raw_addr) >= 5 else f"{street or 'Plot 42, Civil Lines'}, {district}",
        "address_line2": str(member.get("BANK_BRANCH") or street or f"{district}, Rajasthan")[:120],
        "state_code": "RJ",
        "district_name": district,
        "pincode": _normalize_indian_pincode(member.get("PIN_CODE"), sample_index),
        "bank_account_holder": full_name,
        "bank_name": str(member.get("BANK") or "State Bank of India").strip().title(),
        "bank_ifsc": _normalize_indian_ifsc(member.get("IFSC_CODE")),
        "bank_account_number": acct_digits[:18],
        "raw_api_member": member,
    }


def _find_mock_entry(jan_aadhaar_id: str) -> dict[str, Any] | None:
    target = jan_aadhaar_id.strip()
    for entry in _load_mock_json_entries():
        if str(entry.get("janId")) == target:
            return entry
    return None


async def _get_cfg(db: AsyncSession) -> JanAadhaarConfig | None:
    return (await db.execute(select(JanAadhaarConfig).where(JanAadhaarConfig.id == 1))).scalar_one_or_none()


async def get_jan_aadhaar_mock_catalog(db: AsyncSession) -> dict[str, Any]:
    """Return active Jan Aadhaar mode plus sample mock entries from documents JSON when in MOCK_DATA."""
    cfg = await _get_cfg(db)
    mode = cfg.mode if cfg else "MOCK_DATA"
    entries = _load_mock_json_entries()
    samples: list[dict[str, Any]] = []
    for entry in entries:
        step1_resp = (entry.get("step_1_fetch_members_response") or {}).get("data", {}).get("response", {})
        step2_members = (entry.get("step_2_member_selection_response") or {}).get("data", {}).get("response", {}).get("data", [])
        primary = step2_members[0] if step2_members else {}
        samples.append(
            {
                "sample_index": entry.get("sample_index"),
                "jan_id": str(entry.get("janId")),
                "app_code": step1_resp.get("appCode"),
                "primary_name": str(primary.get("NAME_EN") or "").title(),
                "gender": str(primary.get("GENDER") or "MALE").upper(),
                "dob": _normalize_dob_ddmmyyyy(primary.get("DOB")),
                "bank": str(primary.get("BANK") or "").title(),
                "members": step1_resp.get("data") or [],
            }
        )
    return {
        "mode": mode,
        "mock_source_file": "documents/jan_aadhar_sample_mock_data.json",
        "samples": samples if mode == "MOCK_DATA" else [],
        "all_mock_samples": samples,
    }


async def send_jan_aadhaar_otp(
    db: AsyncSession,
    *,
    user_id: str,
    jan_aadhaar_id: str,
    member_id: int | None = None,
) -> dict[str, Any]:
    """
    Step 1 of Jan Aadhaar eKYC: fetch masked family members and dispatch OTP
    via Admin-configured Live API or Sample Mock Data JSON + Redis OTP cache.
    """
    t0 = time.perf_counter()
    cfg = await _get_cfg(db)
    mode = cfg.mode if cfg else "MOCK_DATA"
    clean_id = jan_aadhaar_id.strip()

    if mode == "LIVE_API" and cfg and cfg.api_base_url:
        headers = {"Accept": "application/json"}
        if cfg.client_id:
            headers["X-Client-Id"] = cfg.client_id
        if cfg.api_key_value:
            headers["Authorization"] = f"Bearer {cfg.api_key_value}"
        try:
            async with httpx.AsyncClient(timeout=max(1.0, cfg.timeout_ms / 1000.0)) as client:
                resp = await client.post(
                    cfg.api_base_url,
                    json={"action": "SEND_OTP", "janAadhaarId": clean_id, "memberId": member_id},
                    headers=headers,
                )
                resp.raise_for_status()
                body = resp.json()
                latency_ms = int((time.perf_counter() - t0) * 1000)
                inner = (body.get("data") or {}).get("response") or body
                return {
                    "mode": "LIVE_API",
                    "verified": True,
                    "otp_sent": True,
                    "demo_otp": None,
                    "transaction_id": inner.get("transactionId") or f"LIVE-{int(time.time())}",
                    "app_code": inner.get("appCode"),
                    "members": inner.get("data") or [],
                    "latency_ms": latency_ms,
                    "message": "OTP sent to Jan Aadhaar registered mobile via Live API.",
                }
        except Exception as exc:
            latency_ms = int((time.perf_counter() - t0) * 1000)
            return {
                "mode": "LIVE_API",
                "verified": False,
                "otp_sent": False,
                "demo_otp": None,
                "members": [],
                "latency_ms": latency_ms,
                "error": f"Live Jan Aadhaar Send OTP failed: {exc}",
            }

    # MOCK_DATA mode backed by documents/jan_aadhar_sample_mock_data.json
    entry = _find_mock_entry(clean_id)
    if entry:
        step1_resp = (entry.get("step_1_fetch_members_response") or {}).get("data", {}).get("response", {})
        members = step1_resp.get("data") or []
        tx_id = step1_resp.get("transactionId") or f"MOCKTX-{int(time.time())}"
        app_code = step1_resp.get("appCode") or f"JAN{clean_id[-6:]}"
        raw_step1 = entry.get("step_1_fetch_members_response")
    else:
        members = [
            {"MEMBER_ID": int(f"71{clean_id[-8:]}"), "NAME_EN": "P*i*a / A*r*v", "MEMBER_TYPE": "HOF"}
        ]
        tx_id = f"MOCKTX-{int(time.time())}"
        app_code = f"JAN{clean_id[-6:]}"
        raw_step1 = {"success": True, "data": {"response": {"status": True, "janId": clean_id, "data": members}}}

    otp = str(secrets.randbelow(900000) + 100000)
    r = await get_redis()
    await r.setex(
        f"jan_otp:{user_id}:{clean_id}",
        300,
        json.dumps({"otp": otp, "jan_id": clean_id, "member_id": member_id, "transaction_id": tx_id}),
    )
    latency_ms = int((time.perf_counter() - t0) * 1000) + 65
    return {
        "mode": "MOCK_DATA",
        "verified": True,
        "otp_sent": True,
        "demo_otp": otp,
        "transaction_id": tx_id,
        "app_code": app_code,
        "members": members,
        "raw_step1_response": raw_step1,
        "latency_ms": latency_ms,
        "message": f"Sample OTP generated for Jan Aadhaar {clean_id}. Enter OTP {otp} and click Submit OTP.",
    }


async def verify_jan_aadhaar_otp_and_fetch(
    db: AsyncSession,
    *,
    user_id: str,
    jan_aadhaar_id: str,
    otp: str,
    member_id: int | None = None,
    requested_gender: str | None = None,
) -> dict[str, Any]:
    """
    Step 2 of Jan Aadhaar eKYC: verify OTP and return mapped student OTR profile fields.
    """
    t0 = time.perf_counter()
    cfg = await _get_cfg(db)
    mode = cfg.mode if cfg else "MOCK_DATA"
    clean_id = jan_aadhaar_id.strip()
    clean_otp = otp.strip()

    if mode == "LIVE_API" and cfg and cfg.api_base_url:
        headers = {"Accept": "application/json"}
        if cfg.client_id:
            headers["X-Client-Id"] = cfg.client_id
        if cfg.api_key_value:
            headers["Authorization"] = f"Bearer {cfg.api_key_value}"
        try:
            async with httpx.AsyncClient(timeout=max(1.0, cfg.timeout_ms / 1000.0)) as client:
                resp = await client.post(
                    cfg.api_base_url,
                    json={"action": "VERIFY_OTP", "janAadhaarId": clean_id, "otp": clean_otp, "memberId": member_id},
                    headers=headers,
                )
                resp.raise_for_status()
                body = resp.json()
                latency_ms = int((time.perf_counter() - t0) * 1000)
                step2_list = (
                    (body.get("data") or {}).get("response", {}).get("data")
                    if isinstance(body.get("data"), dict)
                    else None
                )
                profile_data = (
                    _map_step2_member_to_profile(
                        jan_aadhaar_id=clean_id,
                        member=step2_list[0],
                        sample_index=1,
                        requested_gender=requested_gender,
                    )
                    if isinstance(step2_list, list) and step2_list
                    else body
                )
                return {
                    "mode": "LIVE_API",
                    "verified": True,
                    "latency_ms": latency_ms,
                    "profile": profile_data,
                    "raw_step2_response": body,
                }
        except Exception as exc:
            latency_ms = int((time.perf_counter() - t0) * 1000)
            return {
                "mode": "LIVE_API",
                "verified": False,
                "latency_ms": latency_ms,
                "error": f"Live Jan Aadhaar Verify OTP failed: {exc}",
                "profile": None,
            }

    r = await get_redis()
    otp_key = f"jan_otp:{user_id}:{clean_id}"
    stored_raw = await r.get(otp_key)
    if not stored_raw:
        return {
            "mode": "MOCK_DATA",
            "verified": False,
            "latency_ms": int((time.perf_counter() - t0) * 1000),
            "error": "OTP not requested or expired. Please click Send OTP first.",
            "profile": None,
        }
    stored = json.loads(stored_raw)
    if str(stored.get("otp")) != clean_otp:
        return {
            "mode": "MOCK_DATA",
            "verified": False,
            "latency_ms": int((time.perf_counter() - t0) * 1000),
            "error": "Invalid OTP entered. Please check the sample OTP shown and try again.",
            "profile": None,
        }
    await r.delete(otp_key)

    eff_member_id = member_id or stored.get("member_id")
    res = await sync_jan_aadhaar_profile(
        db,
        jan_aadhaar_id=clean_id,
        requested_gender=requested_gender,
        member_id=eff_member_id,
    )
    res["otp_verified"] = True
    return res


async def sync_jan_aadhaar_profile(
    db: AsyncSession,
    jan_aadhaar_id: str,
    requested_gender: str | None = None,
    member_id: int | None = None,
) -> dict[str, Any]:
    """
    Sync student details from Rajasthan Jan Aadhaar API or Sample Mock JSON (documents/jan_aadhar_sample_mock_data.json).
    """
    t0 = time.perf_counter()
    cfg = await _get_cfg(db)
    mode = cfg.mode if cfg else "MOCK_DATA"
    clean_id = jan_aadhaar_id.strip()

    if mode == "LIVE_API" and cfg and cfg.api_base_url:
        headers = {"Accept": "application/json"}
        if cfg.client_id:
            headers["X-Client-Id"] = cfg.client_id
        if cfg.api_key_value:
            headers["Authorization"] = f"Bearer {cfg.api_key_value}"

        try:
            async with httpx.AsyncClient(timeout=max(1.0, cfg.timeout_ms / 1000.0)) as client:
                resp = await client.post(
                    cfg.api_base_url,
                    json={"janAadhaarId": clean_id, "memberId": member_id},
                    headers=headers,
                )
                resp.raise_for_status()
                data = resp.json()
                latency_ms = int((time.perf_counter() - t0) * 1000)
                return {
                    "mode": "LIVE_API",
                    "latency_ms": latency_ms,
                    "verified": True,
                    "profile": data,
                }
        except Exception as exc:
            latency_ms = int((time.perf_counter() - t0) * 1000)
            return {
                "mode": "LIVE_API",
                "latency_ms": latency_ms,
                "verified": False,
                "error": f"Live Jan Aadhaar API request failed: {exc}",
                "profile": None,
            }

    # Check exact match in documents/jan_aadhar_sample_mock_data.json first
    entry = _find_mock_entry(clean_id)
    if entry:
        step2_resp = entry.get("step_2_member_selection_response") or {}
        members = step2_resp.get("data", {}).get("response", {}).get("data", [])
        chosen = members[0] if members else {}
        if member_id and members:
            for m in members:
                if str(m.get("SRDR_MID")) == str(member_id):
                    chosen = m
                    break
        mapped = _map_step2_member_to_profile(
            jan_aadhaar_id=clean_id,
            member=chosen,
            sample_index=int(entry.get("sample_index") or 1),
            requested_gender=requested_gender,
        )
        latency_ms = int((time.perf_counter() - t0) * 1000) + 75
        return {
            "mode": "MOCK_DATA",
            "latency_ms": latency_ms,
            "verified": True,
            "profile": mapped,
            "raw_step2_response": step2_resp,
        }

    # Deterministic fallback for arbitrary 10-digit Rajasthan IDs in automated tests
    suffix = clean_id[-4:] if len(clean_id) >= 4 else "1042"
    is_female = (requested_gender or "").upper() == "FEMALE" or clean_id.endswith(("2", "4", "6", "8", "0"))
    gender_code = "FEMALE" if is_female else "MALE"
    full_name = "Priya Rathore" if is_female else "Aarav Shekhawat"

    mock_profile = {
        "jan_aadhaar_id": clean_id.upper(),
        "full_name": full_name,
        "father_name": "Rajendra Singh",
        "mother_name": "Sunita Devi",
        "dob": "2006-07-15",
        "gender_code": gender_code,
        "category": "GENERAL",
        "mobile": f"98290{suffix.zfill(5)[:5]}",
        "address_line1": "Plot 42, Vaishali Nagar",
        "address_line2": "Near Amrapali Circle",
        "state_code": "RJ",
        "district_name": "Jaipur",
        "pincode": "302021",
        "bank_account_holder": full_name,
        "bank_name": "State Bank of India",
        "bank_ifsc": "SBIN0001234",
        "bank_account_number": f"31400982{suffix.zfill(4)}",
    }
    latency_ms = int((time.perf_counter() - t0) * 1000) + 85
    return {
        "mode": "MOCK_DATA",
        "latency_ms": latency_ms,
        "verified": True,
        "profile": mock_profile,
    }
