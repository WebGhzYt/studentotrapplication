from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Application, MasterGender, OTRDocument, StudentProfile


def build_submitted_profile_snapshot(
    profile: StudentProfile,
    gender: MasterGender,
    documents: list[OTRDocument] | None = None,
) -> dict[str, Any]:
    return {
        "full_name": profile.full_name,
        "otr_number": profile.otr_number,
        "father_name": profile.father_name or "",
        "mother_name": profile.mother_name or "",
        "date_of_birth": profile.dob.isoformat(),
        "gender_id": profile.gender_id,
        "gender_label": gender.label,
        "domicile": profile.domicile_type,
        "jan_aadhaar_id": profile.jan_aadhaar_id,
        "jan_aadhaar_sync_mode": profile.jan_aadhaar_sync_mode,
        "id_doc_type": profile.id_doc_type,
        "masked_identity": profile.id_doc_number_masked or "Not provided",
        "category": profile.category or "",
        "mobile": profile.mobile or "",
        "photo_storage_key": profile.photo_storage_key,
        "address_line1": profile.address_line1,
        "address_line2": profile.address_line2 or "",
        "state_id": profile.state_id,
        "district_id": profile.district_id,
        "district_name_other": profile.district_name_other or "",
        "pincode": profile.pincode,
        "bank_account_holder": profile.bank_account_holder or "",
        "bank_name": profile.bank_name or "",
        "bank_ifsc": profile.bank_ifsc or "",
        "bank_account_masked": profile.bank_account_masked or "",
        "documents": [
            {
                "id": document.id,
                "doc_category": document.doc_category,
                "file_name": document.file_name,
                "storage_key": document.storage_key,
                "verification_status": document.verification_status,
                "ocr_confidence": float(document.ocr_confidence) if document.ocr_confidence is not None else None,
            }
            for document in documents or []
        ],
    }


async def backfill_submitted_profile_snapshots(
    db: AsyncSession,
    profile: StudentProfile,
) -> list[Application]:
    applications = (
        await db.execute(
            select(Application).where(
                Application.student_id == profile.id,
                Application.is_deleted == False,  # noqa: E712
                Application.status.in_(("UNDER_REVIEW", "APPROVED", "REJECTED")),
            )
        )
    ).scalars().all()
    missing = [application for application in applications if not application.submitted_profile_snapshot]
    if missing:
        gender = (
            await db.execute(select(MasterGender).where(MasterGender.id == profile.gender_id))
        ).scalar_one()
        documents = (
            await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))
        ).scalars().all()
        snapshot = build_submitted_profile_snapshot(profile, gender, documents)
        for application in missing:
            application.submitted_profile_snapshot = snapshot
    return applications
