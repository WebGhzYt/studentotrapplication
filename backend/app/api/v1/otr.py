from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import uuid
from datetime import date, datetime
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.langgraph_flow import run_otr_langgraph
from app.core.config import get_settings
from app.core.redis_client import get_redis
from app.core.security import get_current_user, hash_identifier, mask_sensitive_value, require_permission
from app.core.validators import (
    validate_bank_account,
    validate_dob,
    validate_identity_doc_number,
    validate_ifsc,
    validate_indian_mobile,
    validate_indian_pincode,
    validate_jan_aadhaar,
    validate_person_name,
)
from app.db.models import (
    Application,
    DocumentEmbedding,
    MasterDistrict,
    MasterGender,
    MasterState,
    OTRDocument,
    StudentFormDraft,
    StudentProfile,
)
from app.db.session import get_db
from app.services.application_snapshot import backfill_submitted_profile_snapshots
from app.services.ai_inspector import validate_student_preview_with_ai
from app.services.audit_service import record_audit_event
from app.services.guardrails_service import mask_pii_text
from app.services.pdf_receipt import generate_otr_profile_pdf, generate_otr_qr_card_pdf
from app.services.jan_aadhaar import (
    get_jan_aadhaar_mock_catalog,
    send_jan_aadhaar_otp,
    sync_jan_aadhaar_profile,
    verify_jan_aadhaar_otp_and_fetch,
)
from app.services.ocr_pipeline import run_ocr_and_pydantic_extraction
from app.services.photo_inspector import inspect_student_profile_photo
from app.services.rag_engine import index_otr_document_vector
from app.services.storage_service import get_blob_path, sign_storage_key

router = APIRouter(prefix="/otr", tags=["Student OTR & KYC"])
logger = logging.getLogger(__name__)


class JanAadhaarSyncRequest(BaseModel):
    jan_aadhaar_id: str
    gender_hint: str | None = None
    storage_key: str | None = None
    member_id: int | None = None

    @field_validator("jan_aadhaar_id")
    @classmethod
    def _chk_jan_aadhaar(cls, v: str) -> str:
        return validate_jan_aadhaar(v)


class JanAadhaarSendOtpRequest(BaseModel):
    jan_aadhaar_id: str
    member_id: int | None = None

    @field_validator("jan_aadhaar_id")
    @classmethod
    def _chk_jan_aadhaar_otp(cls, v: str) -> str:
        return validate_jan_aadhaar(v)


class JanAadhaarVerifyOtpRequest(BaseModel):
    jan_aadhaar_id: str
    otp: str = Field(min_length=4, max_length=10)
    member_id: int | None = None
    gender_hint: str | None = None

    @field_validator("jan_aadhaar_id")
    @classmethod
    def _chk_jan_aadhaar_verify(cls, v: str) -> str:
        return validate_jan_aadhaar(v)


class ParseDocumentRequest(BaseModel):
    doc_type: str  # PAN, AADHAAR, DL, ID_CARD, MARKSHEET, JAN_AADHAAR
    file_name: str
    storage_key: str | None = None
    hint_text: str = ""

    @field_validator("doc_type")
    @classmethod
    def _chk_doc_type(cls, v: str) -> str:
        up = (v or "").strip().upper()
        if up not in ("PAN", "AADHAAR", "DL", "ID_CARD", "MARKSHEET", "JAN_AADHAAR"):
            raise ValueError("doc_type must be PAN, AADHAAR, DL, ID_CARD, MARKSHEET, or JAN_AADHAAR")
        return up


class RegisterDocumentRequest(BaseModel):
    doc_category: str
    file_name: str
    mime_type: str
    file_size_bytes: int = Field(gt=0, le=15 * 1024 * 1024)
    sha256_checksum: str = Field(min_length=64, max_length=64)
    storage_key: str = Field(min_length=3)


class SaveOTRProfileRequest(BaseModel):
    domicile_type: str  # RAJASTHAN | OUT_OF_RAJASTHAN
    jan_aadhaar_id: str | None = None
    jan_aadhaar_sync_mode: str | None = None
    id_doc_type: str | None = None
    id_doc_number: str | None = None
    full_name: str
    father_name: str | None = None
    mother_name: str | None = None
    dob: date
    gender_id: int
    category: str = "GENERAL"
    mobile: str | None = None
    photo_storage_key: str = Field(min_length=3)
    address_line1: str = Field(min_length=5, max_length=255)
    address_line2: str | None = Field(default=None, max_length=255)
    state_id: int
    district_id: int | None = None
    district_name_other: str | None = None
    pincode: str
    bank_account_holder: str | None = None
    bank_name: str | None = None
    bank_ifsc: str | None = None
    bank_account_number: str | None = None
    langgraph_thread_id: str | None = None
    initial_documents: list[RegisterDocumentRequest] = []

    @field_validator("full_name")
    @classmethod
    def _chk_full_name(cls, v: str) -> str:
        return validate_person_name(v, "Full Name")

    @field_validator("father_name")
    @classmethod
    def _chk_father(cls, v: str | None) -> str | None:
        return validate_person_name(v, "Father's Name") if v and v.strip() else None

    @field_validator("mother_name")
    @classmethod
    def _chk_mother(cls, v: str | None) -> str | None:
        return validate_person_name(v, "Mother's Name") if v and v.strip() else None

    @field_validator("dob")
    @classmethod
    def _chk_dob(cls, v: date) -> date:
        return validate_dob(v)

    @field_validator("mobile")
    @classmethod
    def _chk_mobile(cls, v: str | None) -> str | None:
        return validate_indian_mobile(v) if v and v.strip() else None

    @field_validator("pincode")
    @classmethod
    def _chk_pin(cls, v: str) -> str:
        return validate_indian_pincode(v)

    @field_validator("bank_ifsc")
    @classmethod
    def _chk_ifsc(cls, v: str | None) -> str | None:
        return validate_ifsc(v) if v and v.strip() else None

    @field_validator("bank_account_number")
    @classmethod
    def _chk_bank_acct(cls, v: str | None) -> str | None:
        return validate_bank_account(v) if v and v.strip() else None

    @model_validator(mode="after")
    def _chk_domicile_identity(self) -> "SaveOTRProfileRequest":
        if self.domicile_type == "RAJASTHAN" and self.jan_aadhaar_id and self.jan_aadhaar_id.strip():
            self.jan_aadhaar_id = validate_jan_aadhaar(self.jan_aadhaar_id)
        if self.domicile_type == "OUT_OF_RAJASTHAN" and self.id_doc_number and self.id_doc_number.strip():
            self.id_doc_number = validate_identity_doc_number(self.id_doc_type or "ID_CARD", self.id_doc_number)
        return self


def _attach_presigned_url(doc: OTRDocument) -> dict:
    sig, expires = sign_storage_key(doc.storage_key, expires_in=1800)
    return {
        "id": doc.id,
        "doc_category": doc.doc_category,
        "file_name": doc.file_name,
        "mime_type": doc.mime_type,
        "file_size_bytes": doc.file_size_bytes,
        "storage_key": doc.storage_key,
        "presigned_url": f"/api/v1/storage/blob?key={doc.storage_key}&sig={sig}&expires={expires}",
        "ocr_confidence": float(doc.ocr_confidence) if doc.ocr_confidence is not None else None,
        "ocr_extracted_json": doc.ocr_extracted_json,
        "verification_status": doc.verification_status,
        "created_at": doc.created_at.isoformat() if doc.created_at else None,
    }


@router.get("/me")
async def get_my_otr(
    current_user: dict = Depends(require_permission("otr:read")),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(
            select(StudentProfile).where(
                StudentProfile.user_id == current_user["sub"],
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if not profile:
        return {"profile": None, "documents": [], "otr_locked": False, "locked_application_no": None, "locked_status": None}

    locked_app = (
        await db.execute(
            select(Application)
            .where(
                Application.student_id == profile.id,
                Application.is_deleted == False,  # noqa: E712
                Application.status.in_(("UNDER_REVIEW", "APPROVED", "REJECTED")),
            )
            .order_by(Application.created_at.desc())
        )
    ).scalars().first()

    docs = (
        await db.execute(
            select(OTRDocument)
            .where(OTRDocument.student_id == profile.id)
            .order_by(OTRDocument.created_at.desc())
        )
    ).scalars().all()

    photo_sig, photo_exp = sign_storage_key(profile.photo_storage_key, expires_in=1800)
    photo_url = f"/api/v1/storage/blob?key={profile.photo_storage_key}&sig={photo_sig}&expires={photo_exp}"
    doc_payloads: list[dict[str, Any]] = []
    seen_cats: set[str] = set()
    for d in docs:
        cat_key = (d.doc_category or "").upper().strip()
        if cat_key in seen_cats:
            continue
        seen_cats.add(cat_key)
        doc_payloads.append(_attach_presigned_url(d))
    if profile.photo_storage_key and "LIVE_PHOTO" not in seen_cats:
        doc_payloads.insert(
            0,
            {
                "id": f"otr-photo-{profile.id}",
                "doc_category": "LIVE_PHOTO",
                "file_name": profile.photo_storage_key.split("/")[-1] or "profile_photo.png",
                "mime_type": "image/png",
                "file_size_bytes": 0,
                "storage_key": profile.photo_storage_key,
                "presigned_url": photo_url,
                "ocr_confidence": 1.0,
                "ocr_extracted_json": None,
                "verification_status": "AI_VERIFIED",
                "created_at": profile.created_at.isoformat() if profile.created_at else None,
            },
        )
    return {
        "profile": {
            "id": profile.id,
            "otr_number": profile.otr_number,
            "domicile_type": profile.domicile_type,
            "jan_aadhaar_id": profile.jan_aadhaar_id,
            "jan_aadhaar_sync_mode": profile.jan_aadhaar_sync_mode,
            "id_doc_type": profile.id_doc_type,
            "id_doc_number_masked": profile.id_doc_number_masked,
            "full_name": profile.full_name,
            "father_name": profile.father_name,
            "mother_name": profile.mother_name,
            "dob": profile.dob.isoformat(),
            "gender_id": profile.gender_id,
            "category": profile.category,
            "mobile": profile.mobile,
            "photo_storage_key": profile.photo_storage_key,
            "photo_url": photo_url,
            "address_line1": profile.address_line1,
            "address_line2": profile.address_line2,
            "state_id": profile.state_id,
            "district_id": profile.district_id,
            "district_name_other": profile.district_name_other,
            "pincode": profile.pincode,
            "bank_account_holder": profile.bank_account_holder,
            "bank_name": profile.bank_name,
            "bank_ifsc": profile.bank_ifsc,
            "bank_account_masked": profile.bank_account_masked,
            "is_kyc_verified": profile.is_kyc_verified,
            "langgraph_thread_id": profile.langgraph_thread_id,
        },
        "documents": doc_payloads,
        "otr_locked": bool(locked_app),
        "locked_application_no": locked_app.application_no if locked_app else None,
        "locked_status": locked_app.status if locked_app else None,
    }


@router.get("/me/qr-card-pdf")
async def download_my_otr_qr_card(
    current_user: dict = Depends(require_permission("otr:read")),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(
            select(StudentProfile).where(
                StudentProfile.user_id == current_user["sub"],
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="OTR profile not found")
    pdf_bytes = generate_otr_qr_card_pdf(otr_number=profile.otr_number, student_name=profile.full_name)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{profile.otr_number}_qr_card.pdf"'},
    )


@router.get("/me/profile-pdf")
async def download_my_otr_profile_pdf(
    current_user: dict = Depends(require_permission("otr:read")),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(
            select(StudentProfile).where(
                StudentProfile.user_id == current_user["sub"],
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="OTR profile not found")

    gender = (
        await db.execute(select(MasterGender).where(MasterGender.id == profile.gender_id))
    ).scalar_one_or_none()
    state = (
        await db.execute(select(MasterState).where(MasterState.id == profile.state_id))
    ).scalar_one_or_none()
    district = (
        await db.execute(select(MasterDistrict).where(MasterDistrict.id == profile.district_id))
    ).scalar_one_or_none() if profile.district_id else None
    pdf_bytes = generate_otr_profile_pdf(
        otr_number=profile.otr_number,
        full_name=profile.full_name,
        father_name=profile.father_name or "",
        mother_name=profile.mother_name or "",
        date_of_birth=profile.dob.isoformat(),
        gender=gender.label if gender else "Not specified",
        domicile=profile.domicile_type.replace("_", " ").title(),
        category=profile.category,
        mobile=profile.mobile or "",
        identity_type=profile.id_doc_type or ("JAN_AADHAAR" if profile.jan_aadhaar_id else ""),
        masked_identity=profile.id_doc_number_masked or mask_sensitive_value(profile.jan_aadhaar_id),
        address=", ".join(
            part for part in (
                profile.address_line1,
                profile.address_line2,
                district.name if district else profile.district_name_other,
                state.name if state else "",
                profile.pincode,
            ) if part
        ),
        bank_account_holder=profile.bank_account_holder or "",
        bank_name=profile.bank_name or "",
        bank_ifsc=profile.bank_ifsc or "",
        masked_bank_account=profile.bank_account_masked or "",
        kyc_status="Verified" if profile.is_kyc_verified else "Pending",
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{profile.otr_number}_details.pdf"'},
    )


async def _resolve_jan_aadhaar_prefill(
    db: AsyncSession,
    *,
    user_id: str,
    jan_aadhaar_id: str,
    result: dict[str, Any],
    step_name: str,
) -> dict[str, Any]:
    prof = result["profile"]
    state_rj = (await db.execute(select(MasterState).where(MasterState.code == "RJ"))).scalar_one_or_none()
    dist = None
    if state_rj and prof.get("district_name"):
        dist = (
            await db.execute(
                select(MasterDistrict).where(
                    MasterDistrict.state_id == state_rj.id,
                    MasterDistrict.name.ilike(f"%{prof['district_name']}%"),
                )
            )
        ).scalar_one_or_none()
    gender = (
        await db.execute(select(MasterGender).where(MasterGender.code == prof.get("gender_code", "MALE").upper()))
    ).scalar_one_or_none()

    lg_state = await run_otr_langgraph(
        student_id=user_id,
        domicile_type="RAJASTHAN",
        extracted_profile=prof,
        confidence=0.99,
    )

    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=user_id,
        actor_type="AI_AGENT",
        actor_id=user_id,
        step_name=step_name,
        model_used=f"jan-aadhaar:{result['mode']}",
        latency_ms=result["latency_ms"],
        status="SUCCESS",
        payload={"mode": result["mode"], "jan_aadhaar_id": jan_aadhaar_id, "thread_id": lg_state["thread_id"]},
    )
    await db.commit()

    return {
        "mode": result["mode"],
        "verified": True,
        "latency_ms": result["latency_ms"],
        "thread_id": lg_state["thread_id"],
        "raw_step2_response": result.get("raw_step2_response"),
        "prefill": {
            **prof,
            "state_id": state_rj.id if state_rj else None,
            "district_id": dist.id if dist else None,
            "gender_id": gender.id if gender else None,
        },
    }


@router.get("/jan-aadhaar/samples")
async def list_jan_aadhaar_samples(
    _: dict = Depends(require_permission("otr:jan_aadhaar_sync")),
    db: AsyncSession = Depends(get_db),
):
    return await get_jan_aadhaar_mock_catalog(db)


@router.post("/jan-aadhaar/send-otp")
async def send_jan_aadhaar_otp_endpoint(
    body: JanAadhaarSendOtpRequest,
    current_user: dict = Depends(require_permission("otr:jan_aadhaar_sync")),
    db: AsyncSession = Depends(get_db),
):
    res = await send_jan_aadhaar_otp(
        db,
        user_id=current_user["sub"],
        jan_aadhaar_id=body.jan_aadhaar_id,
        member_id=body.member_id,
    )
    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=current_user["sub"],
        actor_type="SYSTEM",
        actor_id=current_user["sub"],
        step_name="jan_aadhaar_send_otp",
        model_used=f"jan-aadhaar:{res['mode']}",
        latency_ms=res["latency_ms"],
        status="SUCCESS" if res.get("otp_sent") else "FAILED",
        payload={"jan_aadhaar_id": body.jan_aadhaar_id, "mode": res["mode"]},
    )
    await db.commit()
    if not res.get("otp_sent"):
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=res.get("error", "Send OTP failed"))
    return res


@router.post("/jan-aadhaar/verify-otp")
async def verify_jan_aadhaar_otp_endpoint(
    body: JanAadhaarVerifyOtpRequest,
    current_user: dict = Depends(require_permission("otr:jan_aadhaar_sync")),
    db: AsyncSession = Depends(get_db),
):
    res = await verify_jan_aadhaar_otp_and_fetch(
        db,
        user_id=current_user["sub"],
        jan_aadhaar_id=body.jan_aadhaar_id,
        otp=body.otp,
        member_id=body.member_id,
        requested_gender=body.gender_hint,
    )
    if not res.get("verified"):
        await record_audit_event(
            db,
            entity_type="OTR",
            entity_id=current_user["sub"],
            actor_type="SYSTEM",
            actor_id=current_user["sub"],
            step_name="jan_aadhaar_verify_otp",
            model_used=f"jan-aadhaar:{res['mode']}",
            latency_ms=res["latency_ms"],
            status="FAILED",
            payload={"error": res.get("error")},
        )
        await db.commit()
        code = status.HTTP_502_BAD_GATEWAY if res.get("mode") == "LIVE_API" else status.HTTP_400_BAD_REQUEST
        raise HTTPException(status_code=code, detail=res.get("error", "OTP verification failed"))

    return await _resolve_jan_aadhaar_prefill(
        db,
        user_id=current_user["sub"],
        jan_aadhaar_id=body.jan_aadhaar_id,
        result=res,
        step_name="jan_aadhaar_verify_otp",
    )


@router.post("/sync-jan-aadhaar")
async def sync_jan_aadhaar_endpoint(
    body: JanAadhaarSyncRequest,
    current_user: dict = Depends(require_permission("otr:jan_aadhaar_sync")),
    db: AsyncSession = Depends(get_db),
):
    result = await sync_jan_aadhaar_profile(
        db,
        body.jan_aadhaar_id,
        requested_gender=body.gender_hint,
        member_id=body.member_id,
    )
    if not result["verified"]:
        await record_audit_event(
            db,
            entity_type="OTR",
            entity_id=current_user["sub"],
            actor_type="SYSTEM",
            actor_id=current_user["sub"],
            step_name="jan_aadhaar_sync",
            model_used=f"jan-aadhaar:{result['mode']}",
            latency_ms=result["latency_ms"],
            status="FAILED",
            payload={"error": result.get("error")},
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=result.get("error", "Jan Aadhaar error"))

    return await _resolve_jan_aadhaar_prefill(
        db,
        user_id=current_user["sub"],
        jan_aadhaar_id=body.jan_aadhaar_id,
        result=result,
        step_name="jan_aadhaar_sync",
    )


@router.post("/inspect-photo")
async def inspect_profile_photo(
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Photo file cannot be empty.")
    if len(raw_bytes) > 2 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Student Photo exceeds 2 MB maximum limit (allowed: JPG, PNG, WEBP up to 2 MB).",
        )

    res = await inspect_student_profile_photo(
        db,
        raw_bytes=raw_bytes,
        filename=file.filename or "photo.png",
        mime_type=file.content_type or "image/png",
    )
    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=current_user["sub"],
        actor_type="AI_AGENT" if res["ai_enabled"] else "SYSTEM",
        actor_id=current_user["sub"],
        step_name="ai_photo_inspection",
        model_used=res["model_used"],
        latency_ms=res["latency_ms"],
        token_usage=(
            {
                "prompt_tokens": 135,
                "completion_tokens": max(24, len((res.get("whats_in_pic") or "").split()) * 2 + 16),
            }
            if res["ai_enabled"]
            else {"prompt_tokens": 0, "completion_tokens": 0}
        ),
        status="SUCCESS" if res["is_valid_profile_photo"] else "WARNING",
        payload={
            "ai_enabled": res["ai_enabled"],
            "detected_subject": res["detected_subject"],
            "is_valid_profile_photo": res["is_valid_profile_photo"],
            "execution_mode": res["execution_mode"],
        },
    )
    await db.commit()
    return res


@router.post("/parse-document")
async def parse_out_of_state_document(
    body: ParseDocumentRequest,
    current_user: dict = Depends(require_permission("otr:ocr_parse")),
    db: AsyncSession = Depends(get_db),
):
    raw_bytes: bytes | None = None
    if body.storage_key:
        blob = get_blob_path(body.storage_key)
        if blob.exists():
            raw_bytes = blob.read_bytes()

    ocr_res = await run_ocr_and_pydantic_extraction(
        db,
        doc_type=body.doc_type.upper(),
        filename=body.file_name,
        raw_bytes=raw_bytes,
        hint_text=body.hint_text,
    )
    if ocr_res["status"] == "BLOCKED":
        await record_audit_event(
            db,
            entity_type="OTR",
            entity_id=current_user["sub"],
            actor_type="GUARDRAILS",
            actor_id=current_user["sub"],
            step_name="prompt_injection_guard",
            model_used=ocr_res["model_used"],
            latency_ms=ocr_res["latency_ms"],
            status="BLOCKED",
            payload={"reason": ocr_res["reason"]},
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=ocr_res["reason"])

    ext = ocr_res["extracted"]
    state_obj = None
    if ext.get("state_code"):
        state_obj = (
            await db.execute(select(MasterState).where(MasterState.code == str(ext["state_code"]).upper()))
        ).scalar_one_or_none()

    district_obj = None
    if state_obj and state_obj.code == "RJ" and ext.get("district_name"):
        district_obj = (
            await db.execute(
                select(MasterDistrict).where(
                    MasterDistrict.state_id == state_obj.id,
                    MasterDistrict.name.ilike(f"%{ext['district_name']}%"),
                )
            )
        ).scalar_one_or_none()

    gender_code = ext.get("gender_code")
    gender_obj = None
    if gender_code:
        gender_obj = (
            await db.execute(select(MasterGender).where(MasterGender.code == gender_code.upper()))
        ).scalar_one_or_none()

    lg_state = await run_otr_langgraph(
        student_id=current_user["sub"],
        domicile_type="RAJASTHAN" if body.doc_type.upper() == "JAN_AADHAAR" else "OUT_OF_RAJASTHAN",
        extracted_profile=ext,
        confidence=float(ext.get("confidence", 0.9)),
    )

    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=current_user["sub"],
        actor_type="OCR_ENGINE",
        actor_id=current_user["sub"],
        step_name="docling_surya_pydantic_extract",
        model_used=ocr_res["model_used"],
        latency_ms=ocr_res["latency_ms"],
        token_usage=ocr_res["token_usage"],
        status="SUCCESS" if not ocr_res.get("warning") else "WARNING",
        payload={
            "doc_type": body.doc_type,
            "execution_mode": ocr_res.get("execution_mode"),
            "has_image": ocr_res.get("has_image"),
            "confidence": ext.get("confidence"),
            "thread_id": lg_state["thread_id"],
        },
    )
    await db.commit()

    return {
        "thread_id": lg_state["thread_id"],
        "model_used": ocr_res["model_used"],
        "execution_mode": ocr_res.get("execution_mode"),
        "has_image": ocr_res.get("has_image"),
        "warning": ocr_res.get("warning"),
        "latency_ms": ocr_res["latency_ms"],
        "token_usage": ocr_res["token_usage"],
        "prefill": {
            **ext,
            "state_id": state_obj.id if state_obj else None,
            "district_id": district_obj.id if district_obj else None,
            "gender_id": gender_obj.id if gender_obj else None,
        },
    }


@router.post("/documents")
async def register_otr_document(
    body: RegisterDocumentRequest,
    current_user: dict = Depends(require_permission("documents:upload")),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(
            select(StudentProfile).where(
                StudentProfile.user_id == current_user["sub"],
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if not profile:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please save your Master OTR Profile first before linking additional documents.",
        )

    cat = body.doc_category.upper().strip()
    if cat == "LIVE_PHOTO" and body.file_size_bytes > 2 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Student Photo exceeds 2 MB limit.")
    if cat != "LIVE_PHOTO" and body.file_size_bytes > 5 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=f"{cat} exceeds 5 MB limit.")

    existing_cat = (
        await db.execute(
            select(OTRDocument).where(
                OTRDocument.student_id == profile.id,
                OTRDocument.doc_category == cat,
            )
        )
    ).scalars().first()
    if existing_cat:
        if existing_cat.sha256_checksum == body.sha256_checksum:
            return {"reused": True, "document": _attach_presigned_url(existing_cat)}
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{cat} is already uploaded. Each document type (including Student Photo) is allowed only once.",
        )

    doc = OTRDocument(
        student_id=profile.id,
        doc_category=cat,
        file_name=body.file_name,
        mime_type=body.mime_type,
        file_size_bytes=body.file_size_bytes,
        sha256_checksum=body.sha256_checksum,
        storage_key=body.storage_key,
        verification_status="AI_VERIFIED",
        ocr_confidence=0.95,
    )
    db.add(doc)
    await db.flush()

    # Create 128-dim normalized semantic vector embedding for RAG & duplicate checks
    await index_otr_document_vector(db, document=doc, student_id=profile.id)
    await db.commit()
    await db.refresh(doc)
    return {"reused": False, "document": _attach_presigned_url(doc)}


@router.delete("/documents/pending")
async def delete_pending_otr_document(
    storage_key: str,
    current_user: dict = Depends(require_permission("documents:upload")),
    db: AsyncSession = Depends(get_db),
):
    user_id = current_user["sub"]
    if not storage_key.startswith(f"{user_id}/"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pending document not found.")

    draft = (
        await db.execute(select(StudentFormDraft).where(StudentFormDraft.user_id == user_id))
    ).scalar_one_or_none()
    pending_docs = (draft.pending_documents or []) if draft else []
    pending_doc = next(
        (doc for doc in pending_docs if isinstance(doc, dict) and doc.get("storage_key") == storage_key),
        None,
    )
    if not pending_doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pending document not found.")

    profile = (
        await db.execute(
            select(StudentProfile).where(
                StudentProfile.user_id == user_id,
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    submitted_apps = await backfill_submitted_profile_snapshots(db, profile) if profile and not profile.is_deleted else []
    retained_for_application = any(
        document.get("storage_key") == storage_key
        for application in submitted_apps
        for document in (application.submitted_profile_snapshot or {}).get("documents", [])
    )
    if profile:
        if profile.photo_storage_key == storage_key:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The required profile photo cannot be removed.")

    registered_doc = (
        await db.execute(select(OTRDocument.id).where(OTRDocument.storage_key == storage_key))
    ).scalar_one_or_none()
    if registered_doc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This document is saved in the OTR vault.")

    blob_path = get_blob_path(storage_key)
    if blob_path.is_file() and not retained_for_application:
        blob_path.unlink()
    draft.pending_documents = [
        doc for doc in pending_docs if not isinstance(doc, dict) or doc.get("storage_key") != storage_key
    ]
    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=profile.id if profile else user_id,
        actor_type="STUDENT",
        actor_id=user_id,
        step_name="otr_pending_document_removed",
        status="SUCCESS",
        payload={"document_category": pending_doc.get("doc_category")},
    )
    await db.commit()
    return {"removed": True}


@router.delete("/documents/{document_id}")
async def delete_otr_document(
    document_id: str,
    current_user: dict = Depends(require_permission("documents:upload")),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(
            select(StudentProfile).where(
                StudentProfile.user_id == current_user["sub"],
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="OTR profile not found.")

    submitted_apps = await backfill_submitted_profile_snapshots(db, profile)

    doc = (
        await db.execute(
            select(OTRDocument).where(
                OTRDocument.id == document_id,
                OTRDocument.student_id == profile.id,
            )
        )
    ).scalar_one_or_none()
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="OTR document not found.")

    blob_path = get_blob_path(doc.storage_key)
    retained_for_application = any(
        document.get("storage_key") == doc.storage_key
        for application in submitted_apps
        for document in (application.submitted_profile_snapshot or {}).get("documents", [])
    )
    if blob_path.is_file() and not retained_for_application:
        blob_path.unlink()
    await db.execute(delete(DocumentEmbedding).where(DocumentEmbedding.document_id == doc.id))
    await db.delete(doc)
    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=profile.id,
        actor_type="STUDENT",
        actor_id=current_user["sub"],
        step_name="otr_document_removed",
        status="SUCCESS",
        payload={"document_category": doc.doc_category},
    )
    await db.commit()
    return {"removed": True}


class ValidateWithAIRequest(BaseModel):
    form_data: dict = Field(default_factory=dict)
    course_id: int | None = None
    stream_id: int | None = None
    subject_ids: list[int] = Field(default_factory=list)
    doc_count: int = 0


@router.post("/validate-with-ai")
async def validate_preview_with_ai(
    body: ValidateWithAIRequest,
    current_user: dict = Depends(require_permission("otr:read")),
    db: AsyncSession = Depends(get_db),
):
    return await validate_student_preview_with_ai(
        db,
        user_id=current_user["sub"],
        form_data=body.form_data,
        course_id=body.course_id,
        stream_id=body.stream_id,
        subject_ids=body.subject_ids,
        doc_count=body.doc_count,
    )


@router.post("/validate-with-ai/stream")
async def validate_preview_with_ai_stream(
    body: ValidateWithAIRequest,
    current_user: dict = Depends(require_permission("otr:read")),
    db: AsyncSession = Depends(get_db),
):
    async def event_stream():
        events: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

        async def report_progress(stage: str, message: str) -> None:
            await events.put({"type": "progress", "stage": stage, "message": message})

        async def run_validation() -> None:
            try:
                result = await validate_student_preview_with_ai(
                    db,
                    user_id=current_user["sub"],
                    form_data=body.form_data,
                    course_id=body.course_id,
                    stream_id=body.stream_id,
                    subject_ids=body.subject_ids,
                    doc_count=body.doc_count,
                    progress_callback=report_progress,
                )
                await events.put({"type": "result", "result": result})
            except HTTPException as exc:
                await events.put({"type": "error", "detail": exc.detail})
            except Exception:
                logger.exception("Streaming student AI validation failed")
                await events.put(
                    {"type": "error", "detail": "AI validation could not complete. Please try again."}
                )
            finally:
                await events.put(None)

        task = asyncio.create_task(run_validation())
        try:
            while True:
                event = await events.get()
                if event is None:
                    break
                yield f"data: {json.dumps(jsonable_encoder(event), ensure_ascii=False)}\n\n"
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.put("/me")
async def save_my_otr_profile(
    body: SaveOTRProfileRequest,
    current_user: dict = Depends(require_permission("otr:write")),
    db: AsyncSession = Depends(get_db),
):
    if body.domicile_type not in ("RAJASTHAN", "OUT_OF_RAJASTHAN"):
        raise HTTPException(status_code=400, detail="domicile_type must be RAJASTHAN or OUT_OF_RAJASTHAN")

    state = (await db.execute(select(MasterState).where(MasterState.id == body.state_id))).scalar_one_or_none()
    if not state:
        raise HTTPException(status_code=400, detail="Invalid state_id")

    # Enforce Rajasthan-only district master validation when Rajasthan is selected
    if state.code == "RJ":
        if not body.district_id:
            raise HTTPException(status_code=400, detail="Rajasthan applicants must select a Rajasthan master district")
        dist = (
            await db.execute(
                select(MasterDistrict).where(MasterDistrict.id == body.district_id, MasterDistrict.state_id == state.id)
            )
        ).scalar_one_or_none()
        if not dist:
            raise HTTPException(status_code=400, detail="Selected district does not belong to Rajasthan master list")

    profile = (
        await db.execute(
            select(StudentProfile).where(StudentProfile.user_id == current_user["sub"])
        )
    ).scalar_one_or_none()
    if profile and not profile.is_deleted:
        await backfill_submitted_profile_snapshots(db, profile)
    if profile and profile.is_deleted:
        profile.is_deleted = False
        profile.deleted_at = None

    id_num = body.jan_aadhaar_id if body.domicile_type == "RAJASTHAN" else body.id_doc_number
    id_hash = hash_identifier(id_num) if id_num else None
    id_masked = mask_sensitive_value(id_num) if id_num else None
    bank_masked = mask_sensitive_value(body.bank_account_number) if body.bank_account_number else None

    is_update = profile is not None
    if not profile:
        otr_num = f"OTR{get_settings().RUNNING_YEAR}{uuid.uuid4().hex[:6].upper()}"
        profile = StudentProfile(
            user_id=current_user["sub"],
            otr_number=otr_num,
            domicile_type=body.domicile_type,
            jan_aadhaar_id=body.jan_aadhaar_id,
            jan_aadhaar_sync_mode=body.jan_aadhaar_sync_mode,
            id_doc_type=body.id_doc_type or ("JAN_AADHAAR" if body.domicile_type == "RAJASTHAN" else "PAN"),
            id_doc_number_hash=id_hash,
            id_doc_number_masked=id_masked,
            full_name=body.full_name.strip(),
            father_name=body.father_name,
            mother_name=body.mother_name,
            dob=body.dob,
            gender_id=body.gender_id,
            category=body.category,
            mobile=body.mobile,
            photo_storage_key=body.photo_storage_key,
            address_line1=body.address_line1,
            address_line2=body.address_line2,
            state_id=body.state_id,
            district_id=body.district_id,
            district_name_other=body.district_name_other,
            pincode=body.pincode,
            bank_account_holder=body.bank_account_holder,
            bank_name=body.bank_name,
            bank_ifsc=body.bank_ifsc,
            bank_account_masked=bank_masked,
            is_kyc_verified=True,
            langgraph_thread_id=body.langgraph_thread_id,
        )
        db.add(profile)
        await db.flush()
    else:
        profile.domicile_type = body.domicile_type
        profile.jan_aadhaar_id = body.jan_aadhaar_id
        profile.jan_aadhaar_sync_mode = body.jan_aadhaar_sync_mode
        profile.id_doc_type = body.id_doc_type or profile.id_doc_type
        if id_hash:
            profile.id_doc_number_hash = id_hash
            profile.id_doc_number_masked = id_masked
        profile.full_name = body.full_name.strip()
        profile.father_name = body.father_name
        profile.mother_name = body.mother_name
        profile.dob = body.dob
        profile.gender_id = body.gender_id
        profile.category = body.category
        profile.mobile = body.mobile
        profile.photo_storage_key = body.photo_storage_key
        profile.address_line1 = body.address_line1
        profile.address_line2 = body.address_line2
        profile.state_id = body.state_id
        profile.district_id = body.district_id
        profile.district_name_other = body.district_name_other
        profile.pincode = body.pincode
        profile.bank_account_holder = body.bank_account_holder
        profile.bank_name = body.bank_name
        profile.bank_ifsc = body.bank_ifsc
        if bank_masked:
            profile.bank_account_masked = bank_masked
        profile.is_kyc_verified = True
        if body.langgraph_thread_id:
            profile.langgraph_thread_id = body.langgraph_thread_id

    # Auto-register any documents uploaded during initial OTR creation or saved in draft so they persist for future forms
    existing_draft = (
        await db.execute(select(StudentFormDraft).where(StudentFormDraft.user_id == current_user["sub"]))
    ).scalar_one_or_none()
    draft_docs = [
        RegisterDocumentRequest(**d)
        for d in (existing_draft.pending_documents if existing_draft else [])
        if isinstance(d, dict) and d.get("storage_key") and d.get("sha256_checksum")
    ]
    all_init_docs = list(body.initial_documents) + draft_docs

    for doc_req in all_init_docs:
        cat_upper = doc_req.doc_category.upper().strip()
        dup_cat = (
            await db.execute(
                select(OTRDocument).where(
                    OTRDocument.student_id == profile.id,
                    OTRDocument.doc_category == cat_upper,
                )
            )
        ).scalars().first()
        dup_key = (
            await db.execute(select(OTRDocument).where(OTRDocument.storage_key == doc_req.storage_key))
        ).scalar_one_or_none()
        if not dup_cat and not dup_key:
            new_doc = OTRDocument(
                student_id=profile.id,
                doc_category=doc_req.doc_category.upper(),
                file_name=doc_req.file_name,
                mime_type=doc_req.mime_type,
                file_size_bytes=doc_req.file_size_bytes,
                sha256_checksum=doc_req.sha256_checksum,
                storage_key=doc_req.storage_key,
                verification_status="AI_VERIFIED",
                ocr_confidence=0.95,
            )
            db.add(new_doc)
            await db.flush()
            await index_otr_document_vector(db, document=new_doc, student_id=profile.id)

    # Sync draft record if present so pending_documents aren't duplicated and progress stays accurate
    if existing_draft:
        existing_draft.pending_documents = []
        saved_docs_cnt = len(
            (await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))).scalars().all()
        )
        apps_cnt = (
            await db.execute(
                select(Application).where(
                    Application.student_id == profile.id,
                    Application.is_deleted == False,  # noqa: E712
                )
            )
        ).scalars().all()
        rj_st = (await db.execute(select(MasterState).where(MasterState.code == "RJ"))).scalar_one_or_none()
        merged_form = {**(existing_draft.form_data or {}), **_profile_to_draft_dict(profile)}
        c_tabs, c_pct = _compute_draft_progress(
            form_data=merged_form,
            selected_course_id=existing_draft.selected_course_id,
            selected_stream_id=existing_draft.selected_stream_id,
            selected_subject_ids=existing_draft.selected_subject_ids or [],
            pending_documents=[],
            saved_docs_count=saved_docs_cnt,
            has_saved_otr=True,
            has_submitted_app=any(a.status in ("UNDER_REVIEW", "APPROVED", "REJECTED") for a in apps_cnt),
            rj_state_id=rj_st.id if rj_st else None,
        )
        existing_draft.form_data = merged_form
        existing_draft.completed_tabs = c_tabs
        existing_draft.completion_percent = c_pct

    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=profile.id,
        actor_type="STUDENT",
        actor_id=current_user["sub"],
        step_name="otr_master_profile_updated" if is_update else "otr_master_profile_saved",
        status="SUCCESS",
        payload={"otr_number": profile.otr_number, "domicile_type": profile.domicile_type},
    )
    await db.commit()
    await db.refresh(profile)
    return {
        "message": "OTR details updated! Future forms will auto-load these details."
        if is_update
        else "Master OTR Profile saved! Future forms will reuse these details & documents.",
        "otr_number": profile.otr_number,
        "profile_id": profile.id,
    }


@router.get("/stream/{thread_id}")
async def stream_workflow_events(thread_id: str):
    """Real-time Server-Sent Events (SSE) stream for LangGraph workflow progress."""

    async def _event_gen():
        r = await get_redis()
        history = await r.lrange(f"wf:history:{thread_id}", 0, -1)
        for item in history:
            yield f"event: workflow_step\ndata: {item}\n\n"
        yield f"event: stream_ready\ndata: {json.dumps({'thread_id': thread_id})}\n\n"
        await asyncio.sleep(0.1)

    return StreamingResponse(_event_gen(), media_type="text/event-stream")


VALID_WIZARD_TABS = ("personal", "address", "bank", "subjects", "documents", "preview")


class SaveStepDraftRequest(BaseModel):
    current_tab: str = "personal"
    last_saved_tab: str | None = None
    form_data: dict[str, Any] = Field(default_factory=dict)
    selected_course_id: int | None = None
    selected_stream_id: int | None = None
    selected_subject_ids: list[int] = Field(default_factory=list)
    pending_documents: list[dict[str, Any]] = Field(default_factory=list)


def _compute_draft_progress(
    *,
    form_data: dict[str, Any],
    selected_course_id: int | None,
    selected_stream_id: int | None,
    selected_subject_ids: list[int],
    pending_documents: list[dict[str, Any]],
    saved_docs_count: int = 0,
    has_saved_otr: bool = False,
    has_submitted_app: bool = False,
    rj_state_id: int | None = None,
) -> tuple[list[str], int]:
    """Compute completed wizard tabs and overall percentage (0-100) from draft & profile state."""
    completed: list[str] = []

    domicile = str(form_data.get("domicile_type") or "RAJASTHAN").upper()
    has_photo = bool(str(form_data.get("photo_storage_key") or "").strip())
    has_name = bool(re.match(r"^[A-Za-z][A-Za-z\s.'-]{1,119}$", " ".join(str(form_data.get("full_name") or "").split())))
    has_dob = bool(str(form_data.get("dob") or "").strip())
    has_gender = bool(form_data.get("gender_id"))
    id_ok = (
        bool(re.fullmatch(r"\d{10}", re.sub(r"\s+", "", str(form_data.get("jan_aadhaar_id") or ""))))
        if domicile == "RAJASTHAN"
        else bool(str(form_data.get("id_doc_type") or "").strip())
    )
    if has_photo and has_name and has_dob and has_gender and id_ok:
        completed.append("personal")

    addr1 = str(form_data.get("address_line1") or "").strip()
    state_id = form_data.get("state_id")
    is_rj_state = rj_state_id is not None and state_id is not None and int(state_id) == rj_state_id
    dist_ok = bool(form_data.get("district_id")) if is_rj_state else len(str(form_data.get("district_name_other") or "").strip()) >= 2
    pin_ok = bool(re.fullmatch(r"[1-9]\d{5}", re.sub(r"\s+", "", str(form_data.get("pincode") or ""))))
    if len(addr1) >= 5 and state_id and dist_ok and pin_ok:
        completed.append("address")

    holder = str(form_data.get("bank_account_holder") or "").strip()
    bname = str(form_data.get("bank_name") or "").strip()
    ifsc = re.sub(r"\s+", "", str(form_data.get("bank_ifsc") or "")).upper()
    acct = re.sub(r"[\s-]+", "", str(form_data.get("bank_account_number") or ""))
    acct_masked = str(form_data.get("bank_account_masked") or "").strip()
    if len(holder) >= 2 and len(bname) >= 2 and re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", ifsc) and (
        bool(re.fullmatch(r"\d{9,18}", acct)) or len(acct_masked) >= 4
    ):
        completed.append("bank")

    if selected_course_id and selected_stream_id and len(selected_subject_ids) >= 1:
        completed.append("subjects")

    if (saved_docs_count + len(pending_documents)) >= 1:
        completed.append("documents")

    if has_saved_otr and has_submitted_app:
        completed.append("preview")

    pct = round((len(completed) / len(VALID_WIZARD_TABS)) * 100)
    return completed, pct


def _profile_to_draft_dict(profile: StudentProfile) -> dict[str, Any]:
    return {
        "domicile_type": profile.domicile_type,
        "jan_aadhaar_id": profile.jan_aadhaar_id,
        "id_doc_type": profile.id_doc_type,
        "full_name": profile.full_name,
        "dob": profile.dob.isoformat(),
        "gender_id": profile.gender_id,
        "photo_storage_key": profile.photo_storage_key,
        "address_line1": profile.address_line1,
        "state_id": profile.state_id,
        "district_id": profile.district_id,
        "district_name_other": profile.district_name_other,
        "pincode": profile.pincode,
        "bank_account_holder": profile.bank_account_holder,
        "bank_name": profile.bank_name,
        "bank_ifsc": profile.bank_ifsc,
        "bank_account_masked": profile.bank_account_masked,
    }


def _sign_draft_media(form_data: dict[str, Any], pending_docs: list[dict[str, Any]]) -> tuple[str | None, list[dict[str, Any]]]:
    photo_url: str | None = None
    photo_key = str(form_data.get("photo_storage_key") or "").strip()
    if photo_key:
        sig, exp = sign_storage_key(photo_key, expires_in=1800)
        photo_url = f"/api/v1/storage/blob?key={photo_key}&sig={sig}&expires={exp}"

    signed_docs: list[dict[str, Any]] = []
    for d in pending_docs:
        item = dict(d)
        skey = str(item.get("storage_key") or "").strip()
        if skey:
            sig, exp = sign_storage_key(skey, expires_in=1800)
            item["presigned_url"] = f"/api/v1/storage/blob?key={skey}&sig={sig}&expires={exp}"
        signed_docs.append(item)
    return photo_url, signed_docs


@router.get("/draft")
async def get_my_step_draft(
    current_user: dict = Depends(require_permission("otr:read")),
    db: AsyncSession = Depends(get_db),
):
    """Fetch step-by-step form draft saved in DB so student resumes from their exact tab with all filled data."""
    draft = (
        await db.execute(select(StudentFormDraft).where(StudentFormDraft.user_id == current_user["sub"]))
    ).scalar_one_or_none()
    profile = (
        await db.execute(
            select(StudentProfile).where(
                StudentProfile.user_id == current_user["sub"],
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()

    saved_docs_count = 0
    has_submitted_app = False
    if profile:
        saved_docs = (
            await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))
        ).scalars().all()
        saved_docs_count = len(saved_docs)
        apps = (
            await db.execute(
                select(Application).where(
                    Application.student_id == profile.id,
                    Application.is_deleted == False,  # noqa: E712
                )
            )
        ).scalars().all()
        has_submitted_app = any(a.status in ("UNDER_REVIEW", "APPROVED", "REJECTED") for a in apps)

    rj_state = (await db.execute(select(MasterState).where(MasterState.code == "RJ"))).scalar_one_or_none()
    if not draft:
        base_completed: list[str] = []
        base_pct = 0
        if profile:
            base_completed, base_pct = _compute_draft_progress(
                form_data=_profile_to_draft_dict(profile),
                selected_course_id=None,
                selected_stream_id=None,
                selected_subject_ids=[],
                pending_documents=[],
                saved_docs_count=saved_docs_count,
                has_saved_otr=True,
                has_submitted_app=has_submitted_app,
                rj_state_id=rj_state.id if rj_state else None,
            )
        return {
            "exists": False,
            "current_tab": "subjects" if profile else "personal",
            "last_saved_tab": None,
            "completed_tabs": base_completed,
            "completion_percent": base_pct,
            "form_data": {},
            "selected_course_id": None,
            "selected_stream_id": None,
            "selected_subject_ids": [],
            "pending_documents": [],
            "photo_url": None,
            "updated_at": None,
        }
    completed_tabs, pct = _compute_draft_progress(
        form_data=draft.form_data or {},
        selected_course_id=draft.selected_course_id,
        selected_stream_id=draft.selected_stream_id,
        selected_subject_ids=draft.selected_subject_ids or [],
        pending_documents=draft.pending_documents or [],
        saved_docs_count=saved_docs_count,
        has_saved_otr=profile is not None,
        has_submitted_app=has_submitted_app,
        rj_state_id=rj_state.id if rj_state else None,
    )
    photo_url, signed_docs = _sign_draft_media(draft.form_data or {}, draft.pending_documents or [])
    return {
        "exists": True,
        "current_tab": draft.current_tab if draft.current_tab in VALID_WIZARD_TABS else "personal",
        "last_saved_tab": draft.last_saved_tab,
        "completed_tabs": completed_tabs,
        "completion_percent": pct,
        "form_data": draft.form_data or {},
        "selected_course_id": draft.selected_course_id,
        "selected_stream_id": draft.selected_stream_id,
        "selected_subject_ids": draft.selected_subject_ids or [],
        "pending_documents": signed_docs,
        "photo_url": photo_url,
        "updated_at": draft.updated_at.isoformat() if draft.updated_at else None,
    }


@router.put("/draft")
async def save_my_step_draft(
    body: SaveStepDraftRequest,
    current_user: dict = Depends(require_permission("otr:write")),
    db: AsyncSession = Depends(get_db),
):
    """Persist partial step-by-step tab data to DB with completion tracking & audit event."""
    target_tab = body.current_tab if body.current_tab in VALID_WIZARD_TABS else "personal"
    saved_tab = body.last_saved_tab if body.last_saved_tab in VALID_WIZARD_TABS else target_tab

    profile = (
        await db.execute(
            select(StudentProfile).where(
                StudentProfile.user_id == current_user["sub"],
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    saved_docs_count = 0
    has_submitted_app = False
    if profile:
        saved_docs_count = len(
            (await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))).scalars().all()
        )
        apps = (
            await db.execute(
                select(Application).where(
                    Application.student_id == profile.id,
                    Application.is_deleted == False,  # noqa: E712
                )
            )
        ).scalars().all()
        has_submitted_app = any(a.status in ("UNDER_REVIEW", "APPROVED", "REJECTED") for a in apps)

    rj_state = (await db.execute(select(MasterState).where(MasterState.code == "RJ"))).scalar_one_or_none()
    completed_tabs, pct = _compute_draft_progress(
        form_data=body.form_data,
        selected_course_id=body.selected_course_id,
        selected_stream_id=body.selected_stream_id,
        selected_subject_ids=body.selected_subject_ids,
        pending_documents=body.pending_documents,
        saved_docs_count=saved_docs_count,
        has_saved_otr=profile is not None,
        has_submitted_app=has_submitted_app,
        rj_state_id=rj_state.id if rj_state else None,
    )

    draft = (
        await db.execute(select(StudentFormDraft).where(StudentFormDraft.user_id == current_user["sub"]))
    ).scalar_one_or_none()
    if not draft:
        draft = StudentFormDraft(user_id=current_user["sub"])
        db.add(draft)

    # Strip volatile presigned_url before persisting pending_documents
    clean_pending_docs = [
        {k: v for k, v in d.items() if k != "presigned_url"}
        for d in body.pending_documents
        if isinstance(d, dict) and d.get("storage_key")
    ]
    draft.current_tab = target_tab
    draft.last_saved_tab = saved_tab
    draft.completed_tabs = completed_tabs
    draft.completion_percent = pct
    draft.form_data = body.form_data
    draft.selected_course_id = body.selected_course_id
    draft.selected_stream_id = body.selected_stream_id
    draft.selected_subject_ids = [int(x) for x in body.selected_subject_ids]
    draft.pending_documents = clean_pending_docs

    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=profile.id if profile else current_user["sub"],
        actor_type="STUDENT",
        actor_id=current_user["sub"],
        step_name="otr_step_draft_saved",
        status="SUCCESS",
        payload={
            "saved_tab": saved_tab,
            "current_tab": target_tab,
            "completed_tabs": completed_tabs,
            "completion_percent": pct,
        },
    )
    await db.commit()
    await db.refresh(draft)

    photo_url, signed_docs = _sign_draft_media(draft.form_data or {}, draft.pending_documents or [])
    return {
        "exists": True,
        "current_tab": draft.current_tab,
        "last_saved_tab": draft.last_saved_tab,
        "completed_tabs": completed_tabs,
        "completion_percent": pct,
        "photo_url": photo_url,
        "pending_documents": signed_docs,
        "updated_at": draft.updated_at.isoformat() if draft.updated_at else None,
        "message": f"Step '{saved_tab}' saved ({pct}% complete)",
    }


@router.delete("/draft")
async def clear_my_step_draft(
    current_user: dict = Depends(require_permission("otr:write")),
    db: AsyncSession = Depends(get_db),
):
    draft = (
        await db.execute(select(StudentFormDraft).where(StudentFormDraft.user_id == current_user["sub"]))
    ).scalar_one_or_none()
    if draft:
        await db.delete(draft)
        await db.commit()
    return {"message": "Draft cleared"}
