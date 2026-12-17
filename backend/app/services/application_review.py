from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import (
    Application,
    ApplicationSubject,
    MasterCourse,
    MasterDistrict,
    MasterGender,
    MasterState,
    MasterStream,
    MasterSubject,
    OTRDocument,
    StudentProfile,
    WorkflowAuditEvent,
)
from app.services.ai_cost_service import (
    compute_ai_cost_analytics,
    compute_application_flow_cost,
    is_ai_usage_event,
)
from app.services.audit_service import record_audit_event
from app.services.storage_service import sign_storage_key


async def list_student_applications(
    db: AsyncSession,
    *,
    status_filter: str | None = None,
    course_id: int | None = None,
    stream_id: int | None = None,
    domicile_type: str | None = None,
    search: str | None = None,
    include_deleted: bool = False,
    sort_by: str = "submitted_at",
    sort_dir: str = "desc",
    page: int = 1,
    page_size: int = 10,
) -> dict[str, Any]:
    """List paginated student applications with joined OTR, course, stream, gender, and subjects."""
    stmt = (
        select(Application, StudentProfile, MasterCourse, MasterStream, MasterGender)
        .join(StudentProfile, Application.student_id == StudentProfile.id)
        .join(MasterCourse, Application.course_id == MasterCourse.id)
        .join(MasterStream, Application.stream_id == MasterStream.id)
        .join(MasterGender, StudentProfile.gender_id == MasterGender.id)
    )
    if not include_deleted:
        stmt = stmt.where(Application.is_deleted == False, StudentProfile.is_deleted == False)  # noqa: E712
    if status_filter:
        stmt = stmt.where(Application.status == status_filter)
    if course_id:
        stmt = stmt.where(Application.course_id == course_id)
    if stream_id:
        stmt = stmt.where(Application.stream_id == stream_id)
    rows = (await db.execute(stmt)).all()
    app_ids = [app.id for app, _, _, _, _ in rows]

    subjects_by_app: dict[str, list[dict[str, Any]]] = {}
    if app_ids:
        sub_rows = (
            await db.execute(
                select(ApplicationSubject, MasterSubject)
                .join(MasterSubject, ApplicationSubject.subject_id == MasterSubject.id)
                .where(ApplicationSubject.application_id.in_(app_ids))
            )
        ).all()
        for app_sub, sub in sub_rows:
            subjects_by_app.setdefault(app_sub.application_id, []).append(
                {
                    "code": sub.code,
                    "name": sub.name,
                    "applied_type": app_sub.applied_type,
                    "fee_charged": float(app_sub.fee_charged),
                }
            )

    entity_ids_all: set[str] = set()
    for app, profile, _, _, _ in rows:
        entity_ids_all.add(app.id)
        entity_ids_all.add(profile.id)
        entity_ids_all.add(profile.user_id)

    events_by_entity: dict[str, list[WorkflowAuditEvent]] = {}
    if entity_ids_all:
        ev_rows = (
            await db.execute(
                select(WorkflowAuditEvent)
                .where(
                    WorkflowAuditEvent.entity_id.in_(list(entity_ids_all)),
                    WorkflowAuditEvent.is_deleted == False,  # noqa: E712
                )
                .order_by(WorkflowAuditEvent.created_at.asc())
            )
        ).scalars().all()
        for ev in ev_rows:
            if is_ai_usage_event(ev):
                events_by_entity.setdefault(ev.entity_id, []).append(ev)

    filtered: list[dict[str, Any]] = []
    for app, profile, course, stream, gender in rows:
        snapshot = app.submitted_profile_snapshot or {}
        full_name = snapshot.get("full_name", profile.full_name)
        otr_number = snapshot.get("otr_number", profile.otr_number)
        applicant_domicile = snapshot.get("domicile", profile.domicile_type)
        gender_label = snapshot.get("gender_label", gender.label)
        if domicile_type and applicant_domicile != domicile_type:
            continue
        if search:
            q = search.strip().lower()
            if (
                q not in full_name.lower()
                and q not in app.application_no.lower()
                and q not in otr_number.lower()
                and q not in (app.enrollment_no or "").lower()
                and q not in course.code.lower()
                and q not in course.name.lower()
            ):
                continue
        photo_storage_key = snapshot.get("photo_storage_key", profile.photo_storage_key)
        photo_sig, photo_exp = sign_storage_key(photo_storage_key, expires_in=1800)
        seen_ev_ids: set[int] = set()
        app_events: list[WorkflowAuditEvent] = []
        for eid in (app.id, profile.id, profile.user_id):
            for ev in events_by_entity.get(eid, []):
                if ev.id not in seen_ev_ids:
                    seen_ev_ids.add(ev.id)
                    app_events.append(ev)
        app_cost_full = compute_application_flow_cost(app_events)
        filtered.append(
            {
                "id": app.id,
                "application_no": app.application_no,
                "academic_year": app.academic_year,
                "status": app.status,
                "submission_mode": app.submission_mode,
                "enrollment_no": app.enrollment_no,
                "student_id": profile.id,
                "otr_number": otr_number,
                "full_name": full_name,
                "domicile_type": applicant_domicile,
                "gender_label": gender_label,
                "course_id": course.id,
                "course_code": course.code,
                "course_name": course.name,
                "stream_id": stream.id,
                "stream_code": stream.code,
                "stream_label": stream.label,
                "subjects": subjects_by_app.get(app.id, []),
                "base_fee": float(app.base_fee),
                "theory_fee_total": float(app.theory_fee_total),
                "practical_fee_total": float(app.practical_fee_total),
                "late_fee": float(app.late_fee),
                "fee_window_status": app.fee_window_status,
                "total_fee": float(app.total_fee),
                "is_fee_exempt": app.is_fee_exempt,
                "exemption_reason": app.exemption_reason,
                "photo_url": f"/api/v1/storage/blob?key={photo_storage_key}&sig={photo_sig}&expires={photo_exp}",
                "ai_costing": {
                    "total_flows": app_cost_full["total_flows"],
                    "prompt_tokens": app_cost_full["prompt_tokens"],
                    "completion_tokens": app_cost_full["completion_tokens"],
                    "total_tokens": app_cost_full["total_tokens"],
                    "actual_cost_usd": app_cost_full["actual_cost_usd"],
                    "actual_cost_inr": app_cost_full["actual_cost_inr"],
                    "net_savings_usd": app_cost_full["net_savings_usd"],
                    "net_savings_inr": app_cost_full["net_savings_inr"],
                    "net_savings_percent": app_cost_full["net_savings_percent"],
                    "provider_costs": app_cost_full["provider_costs"],
                },
                "ai_total_tokens": app_cost_full["total_tokens"],
                "ai_google_cost_usd": app_cost_full["provider_costs"]["google"]["cost_usd"],
                "_app_events": app_events,
                "submitted_at": app.submitted_at.isoformat() if app.submitted_at else (app.created_at.isoformat() if app.created_at else ""),
                "reviewed_at": app.reviewed_at.isoformat() if app.reviewed_at else None,
                "review_remarks": app.review_remarks,
                "is_deleted": app.is_deleted,
                "deleted_at": app.deleted_at.isoformat() if app.deleted_at else None,
            }
        )

    all_filtered_events_map: dict[int, WorkflowAuditEvent] = {}
    for item in filtered:
        for ev in item.pop("_app_events", []):
            all_filtered_events_map[ev.id] = ev
    batch_cost_summary = compute_ai_cost_analytics(
        list(all_filtered_events_map.values()),
        days=0,
        page=1,
        page_size=1,
    )["summary"]

    reverse = sort_dir.lower() != "asc"
    allowed_sort = {
        "full_name",
        "application_no",
        "otr_number",
        "course_code",
        "stream_code",
        "domicile_type",
        "total_fee",
        "status",
        "submitted_at",
        "ai_total_tokens",
        "ai_google_cost_usd",
    }
    key_name = sort_by if sort_by in allowed_sort else "submitted_at"
    filtered.sort(key=lambda item: (item.get(key_name) is None, item.get(key_name) or ""), reverse=reverse)

    total = len(filtered)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * page_size
    items = filtered[start : start + page_size]

    return {
        "items": items,
        "total": total,
        "page": safe_page,
        "page_size": page_size,
        "total_pages": total_pages,
        "ai_costing_summary": batch_cost_summary,
    }


async def fetch_application_detail(db: AsyncSession, app_id: str) -> dict[str, Any]:
    """Return full inspection payload for an application, student profile, subjects, docs, and audit logs."""
    app = (await db.execute(select(Application).where(Application.id == app_id))).scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")

    profile = (await db.execute(select(StudentProfile).where(StudentProfile.id == app.student_id))).scalar_one()
    course = (await db.execute(select(MasterCourse).where(MasterCourse.id == app.course_id))).scalar_one()
    stream = (await db.execute(select(MasterStream).where(MasterStream.id == app.stream_id))).scalar_one()
    snapshot = app.submitted_profile_snapshot or {}
    gender_label = snapshot.get("gender_label")
    if not gender_label:
        gender = (await db.execute(select(MasterGender).where(MasterGender.id == profile.gender_id))).scalar_one()
        gender_label = gender.label
    state_id = snapshot.get("state_id", profile.state_id)
    district_id = snapshot.get("district_id", profile.district_id)
    state = (await db.execute(select(MasterState).where(MasterState.id == state_id))).scalar_one()
    district = (
        (await db.execute(select(MasterDistrict).where(MasterDistrict.id == district_id))).scalar_one_or_none()
        if district_id
        else None
    )

    app_subs = (
        await db.execute(
            select(ApplicationSubject, MasterSubject)
            .join(MasterSubject, ApplicationSubject.subject_id == MasterSubject.id)
            .where(ApplicationSubject.application_id == app.id)
        )
    ).all()

    doc_list = []
    if isinstance(snapshot.get("documents"), list):
        snapshot_docs = snapshot["documents"]
    else:
        docs = (await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))).scalars().all()
        snapshot_docs = [
            {
                "id": d.id,
                "doc_category": d.doc_category,
                "file_name": d.file_name,
                "storage_key": d.storage_key,
                "verification_status": d.verification_status,
                "ocr_confidence": float(d.ocr_confidence) if d.ocr_confidence is not None else None,
            }
            for d in docs
        ]
    for doc in snapshot_docs:
        sig, exp = sign_storage_key(doc["storage_key"], expires_in=1800)
        doc_list.append({**doc, "presigned_url": f"/api/v1/storage/blob?key={doc['storage_key']}&sig={sig}&expires={exp}"})

    available_docs = (
        await db.execute(
            select(OTRDocument)
            .where(OTRDocument.student_id == profile.id)
            .order_by(OTRDocument.created_at.desc())
        )
    ).scalars().all()
    available_doc_list = []
    available_doc_ids: set[str] = set()
    for doc in available_docs:
        sig, exp = sign_storage_key(doc.storage_key, expires_in=1800)
        available_doc_list.append(
            {
                "id": doc.id,
                "doc_category": doc.doc_category,
                "file_name": doc.file_name,
                "storage_key": doc.storage_key,
                "verification_status": doc.verification_status,
                "ocr_confidence": float(doc.ocr_confidence) if doc.ocr_confidence is not None else None,
                "presigned_url": f"/api/v1/storage/blob?key={doc.storage_key}&sig={sig}&expires={exp}",
            }
        )
        available_doc_ids.add(doc.id)
    for doc in snapshot_docs:
        if doc.get("id") and doc["id"] not in available_doc_ids:
            sig, exp = sign_storage_key(doc["storage_key"], expires_in=1800)
            available_doc_list.append(
                {**doc, "presigned_url": f"/api/v1/storage/blob?key={doc['storage_key']}&sig={sig}&expires={exp}"}
            )

    photo_storage_key = snapshot.get("photo_storage_key", profile.photo_storage_key)
    photo_sig, photo_exp = sign_storage_key(photo_storage_key, expires_in=1800)
    address_line1 = snapshot.get("address_line1", profile.address_line1)
    district_name_other = snapshot.get("district_name_other", profile.district_name_other)
    pincode = snapshot.get("pincode", profile.pincode)
    bank_name = snapshot.get("bank_name", profile.bank_name)
    bank_ifsc = snapshot.get("bank_ifsc", profile.bank_ifsc)
    bank_account_masked = snapshot.get("bank_account_masked", profile.bank_account_masked)
    audits = (
        await db.execute(
            select(WorkflowAuditEvent)
            .where(WorkflowAuditEvent.entity_id.in_([app.id, profile.id, profile.user_id]))
            .order_by(WorkflowAuditEvent.created_at.asc())
        )
    ).scalars().all()

    ai_costing = compute_application_flow_cost(
        [a for a in audits if not a.is_deleted and is_ai_usage_event(a)]
    )

    return {
        "application": {
            "id": app.id,
            "application_no": app.application_no,
            "status": app.status,
            "submission_mode": app.submission_mode,
            "enrollment_no": app.enrollment_no,
            "academic_year": app.academic_year,
            "course": {"id": course.id, "code": course.code, "name": course.name},
            "stream": {"id": stream.id, "code": stream.code, "label": stream.label},
            "is_fee_exempt": app.is_fee_exempt,
            "exemption_reason": app.exemption_reason,
            "base_fee": float(app.base_fee),
            "theory_fee_total": float(app.theory_fee_total),
            "practical_fee_total": float(app.practical_fee_total),
            "late_fee": float(app.late_fee),
            "fee_window_status": app.fee_window_status,
            "total_fee": float(app.total_fee),
            "review_remarks": app.review_remarks,
            "is_deleted": app.is_deleted,
        },
        "profile": {
            "id": profile.id,
            "otr_number": snapshot.get("otr_number", profile.otr_number),
            "full_name": snapshot.get("full_name", profile.full_name),
            "father_name": snapshot.get("father_name", profile.father_name),
            "mother_name": snapshot.get("mother_name", profile.mother_name),
            "dob": snapshot.get("date_of_birth", profile.dob.isoformat()),
            "gender_id": snapshot.get("gender_id", profile.gender_id),
            "gender": gender_label,
            "domicile_type": snapshot.get("domicile", profile.domicile_type),
            "category": snapshot.get("category", profile.category or ""),
            "mobile": snapshot.get("mobile", profile.mobile or ""),
            "jan_aadhaar_id": snapshot.get("jan_aadhaar_id", profile.id_doc_number_masked),
            "jan_aadhaar_sync_mode": snapshot.get("jan_aadhaar_sync_mode", profile.jan_aadhaar_sync_mode),
            "id_doc_type": snapshot.get("id_doc_type", profile.id_doc_type),
            "id_doc_number_masked": snapshot.get("masked_identity", profile.id_doc_number_masked),
            "address_line1": address_line1,
            "address_line2": snapshot.get("address_line2", profile.address_line2 or ""),
            "state_id": state_id,
            "district_id": district_id,
            "district_name_other": district_name_other or "",
            "pincode": pincode,
            "address": f"{address_line1}, {district.name if district else district_name_other or ''}, {state.name} - {pincode}",
            "bank_account_holder": snapshot.get("bank_account_holder", profile.bank_account_holder or ""),
            "bank_name": bank_name or "",
            "bank_ifsc": bank_ifsc or "",
            "bank_summary": f"{bank_name or 'N/A'} ({bank_ifsc or ''}) - {bank_account_masked or ''}",
            "photo_url": f"/api/v1/storage/blob?key={photo_storage_key}&sig={photo_sig}&expires={photo_exp}",
        },
        "subjects": [
            {
                "subject_id": sub.id,
                "code": sub.code,
                "name": sub.name,
                "applied_type": app_sub.applied_type,
                "fee_charged": float(app_sub.fee_charged),
            }
            for app_sub, sub in app_subs
        ],
        "documents": doc_list,
        "available_documents": available_doc_list,
        "ai_costing": ai_costing,
        "audit_timeline": [
            {
                "id": a.id,
                "actor_type": a.actor_type,
                "step_name": a.step_name,
                "model_used": a.model_used,
                "latency_ms": a.latency_ms,
                "token_usage": a.token_usage,
                "status": a.status,
                "created_at": a.created_at.isoformat() if a.created_at else None,
            }
            for a in audits
        ],
    }


async def apply_application_decision(
    db: AsyncSession,
    *,
    app_id: str,
    decision: str,
    remarks: str,
    actor_id: str,
    actor_type: str = "OPERATOR",
) -> dict[str, Any]:
    """Approve (minting deterministic Enrollment No.) or Reject an application and record audit event."""
    clean_decision = decision.upper().strip()
    if clean_decision not in ("APPROVED", "REJECTED"):
        raise HTTPException(status_code=400, detail="Decision must be APPROVED or REJECTED")
    if clean_decision == "REJECTED" and not remarks.strip():
        raise HTTPException(status_code=400, detail="Rejection remarks are mandatory")

    app = (await db.execute(select(Application).where(Application.id == app_id))).scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")

    course = (await db.execute(select(MasterCourse).where(MasterCourse.id == app.course_id))).scalar_one()
    stream = (await db.execute(select(MasterStream).where(MasterStream.id == app.stream_id))).scalar_one()

    default_approve = f"Verified & Approved by {'Admin' if actor_type == 'ADMIN' else 'Operator'}"
    app.status = clean_decision
    app.reviewed_by = actor_id
    app.review_remarks = remarks.strip() or (default_approve if clean_decision == "APPROVED" else "")
    app.reviewed_at = datetime.now(timezone.utc)

    if clean_decision == "APPROVED" and not app.enrollment_no:
        approved_count = (
            await db.execute(select(func.count(Application.id)).where(Application.enrollment_no.is_not(None)))
        ).scalar_one()
        seq = int(approved_count) + 1
        yy = str(get_settings().RUNNING_YEAR)[-2:]
        clean_stream = stream.code.replace("-", "")
        clean_course = course.code.replace("-", "")
        app.enrollment_no = f"ENR-{yy}-{clean_stream}-{clean_course}-{seq:05d}"

    await record_audit_event(
        db,
        entity_type="APPLICATION",
        entity_id=app.id,
        actor_type=actor_type,
        actor_id=actor_id,
        step_name=f"{actor_type.lower()}_{clean_decision.lower()}",
        status="SUCCESS",
        payload={
            "decision": clean_decision,
            "enrollment_no": app.enrollment_no,
            "remarks": app.review_remarks,
        },
    )
    await db.commit()
    return {
        "id": app.id,
        "application_no": app.application_no,
        "status": app.status,
        "enrollment_no": app.enrollment_no,
        "review_remarks": app.review_remarks,
    }
