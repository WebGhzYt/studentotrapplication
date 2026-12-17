from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.redis_client import get_redis
from app.core.security import require_permission
from app.db.models import (
    Application,
    ApplicationSubject,
    CourseDocumentRequirement,
    FormSchedule,
    MasterCourse,
    MasterGender,
    MasterStream,
    MasterSubject,
    OTRDocument,
    StudentFormDraft,
    StudentProfile,
)
from app.db.session import get_db
from app.services.application_snapshot import build_submitted_profile_snapshot
from app.services.audit_service import record_audit_event
from app.services.fee_engine import calculate_application_fee
from app.services.pdf_receipt import generate_application_form_pdf, generate_enrollment_receipt_pdf
from app.services.rules_engine import evaluate_form_against_rules

router = APIRouter(prefix="/applications", tags=["Course & Stream Applications"])


class FeeCalcRequest(BaseModel):
    course_id: int
    gender_id: int
    subject_ids: list[int]
    domicile_type: str = "OUT_OF_RAJASTHAN"
    stream_id: int | None = None
    academic_year: str = "2027-2028"


class SubmitApplicationRequest(BaseModel):
    course_id: int
    stream_id: int
    academic_year: str = "2027-2028"
    subject_ids: list[int]
    submit_final: bool = True
    consent_checked: bool = False
    submission_mode: Literal["AI", "SELF"] = "SELF"
    captcha_id: str | None = Field(default=None, max_length=80)
    captcha_answer: str | None = Field(default=None, max_length=8)


def _captcha_key(user_id: str, captcha_id: str) -> str:
    return f"application-captcha:{user_id}:{captcha_id}"


def _captcha_answer_digest(user_id: str, captcha_id: str, answer: str) -> str:
    secret = get_settings().JWT_SECRET_KEY.encode("utf-8")
    payload = f"{user_id}:{captcha_id}:{answer}".encode("utf-8")
    return hmac.new(secret, payload, hashlib.sha256).hexdigest()


async def _verify_submission_captcha(
    *,
    user_id: str,
    captcha_id: str | None,
    answer: str | None,
) -> None:
    if not captcha_id or not answer or not answer.strip().isdigit():
        raise HTTPException(status_code=400, detail="Complete the CAPTCHA security check before submitting.")

    redis = await get_redis()
    key = _captcha_key(user_id, captcha_id)
    attempt_key = f"{key}:attempts"
    expected = await redis.get(key)
    if not expected:
        raise HTTPException(status_code=400, detail="CAPTCHA expired or already used. Refresh the security check.")

    submitted = _captcha_answer_digest(user_id, captcha_id, answer.strip())
    if not hmac.compare_digest(str(expected), submitted):
        attempts = await redis.incr(attempt_key)
        if attempts == 1:
            await redis.expire(attempt_key, 300)
        if attempts >= 5:
            await redis.delete(key, attempt_key)
        raise HTTPException(status_code=400, detail="CAPTCHA code is incorrect. Try again or refresh it.")

    if not await redis.delete(key):
        raise HTTPException(status_code=400, detail="CAPTCHA expired or already used. Refresh the security check.")
    await redis.delete(attempt_key)


@router.post("/calculate-fee")
async def preview_fee_calculation(body: FeeCalcRequest, db: AsyncSession = Depends(get_db)):
    course = (await db.execute(select(MasterCourse).where(MasterCourse.id == body.course_id))).scalar_one_or_none()
    gender = (await db.execute(select(MasterGender).where(MasterGender.id == body.gender_id))).scalar_one_or_none()
    if not course or not gender:
        raise HTTPException(status_code=400, detail="Invalid course_id or gender_id")

    subjects = (
        await db.execute(
            select(MasterSubject).where(
                MasterSubject.course_id == body.course_id,
                MasterSubject.id.in_(body.subject_ids),
            )
        )
    ).scalars().all()

    schedule = None
    if body.stream_id:
        schedule = (
            await db.execute(
                select(FormSchedule)
                .where(
                    FormSchedule.course_id == body.course_id,
                    FormSchedule.stream_id == body.stream_id,
                    FormSchedule.is_active == True,  # noqa: E712
                    FormSchedule.is_deleted == False,  # noqa: E712
                )
                .order_by(FormSchedule.id.desc())
            )
        ).scalars().first()

    breakdown = calculate_application_fee(
        gender_code=gender.code,
        is_gender_fee_exempt=gender.is_fee_exempt,
        base_fee=Decimal(course.base_fee),
        theory_subject_fee=Decimal(course.theory_subject_fee),
        practical_subject_fee=Decimal(course.practical_subject_fee),
        subjects=[{"id": s.id, "code": s.code, "name": s.name, "subject_type": s.subject_type} for s in subjects],
        domicile_type=body.domicile_type,
        open_date=schedule.open_date if schedule else None,
        normal_close_date=schedule.normal_close_date if schedule else None,
        late_fee_start_date=schedule.late_fee_start_date if schedule else None,
        close_date=schedule.close_date if schedule else None,
        late_fee_type=schedule.late_fee_type if schedule else "FIXED",
        late_fee_amount=Decimal(schedule.late_fee_amount) if schedule else Decimal("0.00"),
        apply_late_fee_to_exempt=bool(schedule.apply_late_fee_to_exempt) if schedule else False,
    )
    return {
        "is_exempt": breakdown.is_exempt,
        "exemption_reason": breakdown.exemption_reason,
        "base_fee": float(breakdown.base_fee),
        "theory_fee_total": float(breakdown.theory_fee_total),
        "practical_fee_total": float(breakdown.practical_fee_total),
        "late_fee": float(breakdown.late_fee),
        "fee_window_status": breakdown.fee_window_status,
        "grand_total": float(breakdown.grand_total),
        "items": [
            {
                "subject_id": i.subject_id,
                "code": i.code,
                "name": i.name,
                "subject_type": i.subject_type,
                "fee_charged": float(i.fee_charged),
            }
            for i in breakdown.items
        ],
    }


@router.post("/captcha")
async def create_submission_captcha(
    current_user: dict = Depends(require_permission("applications:submit")),
):
    left = secrets.randbelow(90) + 10
    right = secrets.randbelow(90) + 10
    captcha_id = secrets.token_urlsafe(24)
    answer = str(left + right)
    redis = await get_redis()
    await redis.setex(
        _captcha_key(current_user["sub"], captcha_id),
        300,
        _captcha_answer_digest(current_user["sub"], captcha_id, answer),
    )
    return {
        "captcha_id": captcha_id,
        "question": f"What is {left} + {right}?",
        "expires_in_seconds": 300,
    }


@router.post("")
async def create_or_submit_application(
    body: SubmitApplicationRequest,
    current_user: dict = Depends(require_permission("applications:submit")),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(StudentProfile).where(StudentProfile.user_id == current_user["sub"]))
    ).scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=400, detail="Complete Master OTR Profile before applying for a course")

    if not body.subject_ids:
        raise HTTPException(status_code=400, detail="Select at least one subject for the course")

    course = (await db.execute(select(MasterCourse).where(MasterCourse.id == body.course_id))).scalar_one_or_none()
    stream = (await db.execute(select(MasterStream).where(MasterStream.id == body.stream_id))).scalar_one_or_none()
    gender = (await db.execute(select(MasterGender).where(MasterGender.id == profile.gender_id))).scalar_one_or_none()
    if not course or not stream or not gender:
        raise HTTPException(status_code=400, detail="Invalid course, stream, or gender reference")

    # Enforce Course + Stream Open/Close Window
    schedule = (
        await db.execute(
            select(FormSchedule).where(
                FormSchedule.course_id == body.course_id,
                FormSchedule.stream_id == body.stream_id,
                FormSchedule.academic_year == body.academic_year,
                FormSchedule.is_active == True,  # noqa: E712
                FormSchedule.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if not schedule:
        schedule = (
            await db.execute(
                select(FormSchedule)
                .where(
                    FormSchedule.course_id == body.course_id,
                    FormSchedule.stream_id == body.stream_id,
                    FormSchedule.is_active == True,  # noqa: E712
                    FormSchedule.is_deleted == False,  # noqa: E712
                )
                .order_by(FormSchedule.id.desc())
            )
        ).scalars().first()
    if not schedule:
        raise HTTPException(status_code=400, detail="No active form schedule found for this Course and Stream")

    now = datetime.now(timezone.utc)
    od = schedule.open_date if schedule.open_date.tzinfo else schedule.open_date.replace(tzinfo=timezone.utc)
    cd = schedule.close_date if schedule.close_date.tzinfo else schedule.close_date.replace(tzinfo=timezone.utc)
    if not (od <= now <= cd):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Form window for {course.code} / Stream {stream.code} is closed "
                f"({od.strftime('%d %b %Y %H:%M UTC')} to {cd.strftime('%d %b %Y %H:%M UTC')})"
            ),
        )

    subjects = (
        await db.execute(
            select(MasterSubject).where(
                MasterSubject.course_id == body.course_id,
                MasterSubject.id.in_(body.subject_ids),
            )
        )
    ).scalars().all()
    if len(subjects) != len(set(body.subject_ids)):
        raise HTTPException(status_code=400, detail="One or more subjects do not belong to the selected course")

    if body.submit_final:
        if not body.consent_checked:
            raise HTTPException(status_code=400, detail="Student Consent & Declaration is required")
        await _verify_submission_captcha(
            user_id=current_user["sub"],
            captcha_id=body.captcha_id,
            answer=body.captcha_answer,
        )

        documents = (
            await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))
        ).scalars().all()
        ai_validation = await evaluate_form_against_rules(
            db,
            form_data={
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
                "bank_ifsc": profile.bank_ifsc,
                "bank_account_masked": profile.bank_account_masked,
            },
            course_id=body.course_id,
            stream_id=body.stream_id,
            subject_ids=body.subject_ids,
            doc_count=len(documents),
        )
        if ai_validation["status"] != "PASS":
            warnings = "; ".join(ai_validation.get("warnings") or [])
            raise HTTPException(
                status_code=400,
                detail=f"Smart Pre-Submission AI Validation must pass before submission. {warnings}",
            )

    # Check duplicate application constraint
    existing_app = (
        await db.execute(
            select(Application).where(
                Application.student_id == profile.id,
                Application.course_id == body.course_id,
                Application.stream_id == body.stream_id,
                Application.academic_year == body.academic_year,
                Application.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if existing_app and (
        existing_app.status in ("UNDER_REVIEW", "APPROVED", "REJECTED") or existing_app.submitted_at is not None
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Application already submitted ({existing_app.application_no}) with status {existing_app.status}",
        )

    # Check Admin-configured mandatory supporting documents for this course level
    if body.submit_final:
        reqs = (
            await db.execute(
                select(CourseDocumentRequirement).where(
                    CourseDocumentRequirement.is_active == True,  # noqa: E712
                    CourseDocumentRequirement.is_deleted == False,  # noqa: E712
                    CourseDocumentRequirement.is_mandatory == True,  # noqa: E712
                )
            )
        ).scalars().all()
        relevant_reqs = [r for r in reqs if r.course_id is None or r.course_id == body.course_id]
        if relevant_reqs:
            uploaded_cats = {
                (d.doc_category or "").upper().strip()
                for d in (
                    await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))
                ).scalars().all()
            }
            missing_labels: list[str] = []
            for req in relevant_reqs:
                cat = (req.doc_category or "").upper().strip()
                has_exact = cat in uploaded_cats
                has_marksheet_fallback = cat.startswith("MARKSHEET") and "MARKSHEET" in uploaded_cats
                if not (has_exact or has_marksheet_fallback):
                    missing_labels.append(req.doc_label)
            if missing_labels:
                raise HTTPException(
                    status_code=400,
                    detail=f"Missing mandatory supporting document(s) for {course.code}: {', '.join(missing_labels)}. Please upload them in OTR Details or Step 5.",
                )

    breakdown = calculate_application_fee(
        gender_code=gender.code,
        is_gender_fee_exempt=gender.is_fee_exempt,
        base_fee=Decimal(course.base_fee),
        theory_subject_fee=Decimal(course.theory_subject_fee),
        practical_subject_fee=Decimal(course.practical_subject_fee),
        subjects=[{"id": s.id, "code": s.code, "name": s.name, "subject_type": s.subject_type} for s in subjects],
        domicile_type=profile.domicile_type,
        now=now,
        open_date=schedule.open_date,
        normal_close_date=schedule.normal_close_date,
        late_fee_start_date=schedule.late_fee_start_date,
        close_date=schedule.close_date,
        late_fee_type=schedule.late_fee_type,
        late_fee_amount=Decimal(schedule.late_fee_amount),
        apply_late_fee_to_exempt=bool(schedule.apply_late_fee_to_exempt),
    )

    new_status = "UNDER_REVIEW" if body.submit_final else "DRAFT"

    if existing_app:
        app = existing_app
        app.submission_mode = body.submission_mode
        app.status = new_status
        app.is_fee_exempt = breakdown.is_exempt
        app.exemption_reason = breakdown.exemption_reason
        app.theory_fee_total = breakdown.theory_fee_total
        app.practical_fee_total = breakdown.practical_fee_total
        app.base_fee = breakdown.base_fee
        app.late_fee = breakdown.late_fee
        app.fee_window_status = breakdown.fee_window_status
        app.total_fee = breakdown.grand_total
        app.submitted_at = now if body.submit_final else app.submitted_at
        if body.submit_final:
            app.submitted_profile_snapshot = build_submitted_profile_snapshot(profile, gender, documents)
        # Replace subjects
        old_subs = (
            await db.execute(select(ApplicationSubject).where(ApplicationSubject.application_id == app.id))
        ).scalars().all()
        for os in old_subs:
            await db.delete(os)
        await db.flush()
    else:
        running_year = get_settings().RUNNING_YEAR
        app_no = f"APP{running_year}{uuid.uuid4().hex[:7].upper()}"
        app = Application(
            application_no=app_no,
            student_id=profile.id,
            course_id=course.id,
            stream_id=stream.id,
            academic_year=body.academic_year,
            submission_mode=body.submission_mode,
            status=new_status,
            is_fee_exempt=breakdown.is_exempt,
            exemption_reason=breakdown.exemption_reason,
            theory_fee_total=breakdown.theory_fee_total,
            practical_fee_total=breakdown.practical_fee_total,
            base_fee=breakdown.base_fee,
            late_fee=breakdown.late_fee,
            fee_window_status=breakdown.fee_window_status,
            total_fee=breakdown.grand_total,
            submitted_profile_snapshot=build_submitted_profile_snapshot(profile, gender, documents)
            if body.submit_final
            else None,
            langgraph_thread_id=profile.langgraph_thread_id or f"app-{uuid.uuid4().hex[:10]}",
            submitted_at=now if body.submit_final else None,
        )
        db.add(app)
        await db.flush()

    for item in breakdown.items:
        db.add(
            ApplicationSubject(
                application_id=app.id,
                subject_id=item.subject_id,
                applied_type=item.subject_type,
                fee_charged=item.fee_charged,
            )
        )

    await record_audit_event(
        db,
        entity_type="APPLICATION",
        entity_id=app.id,
        actor_type="AI_AGENT",
        actor_id=current_user["sub"],
        step_name="fee_and_schedule_guard_validated",
        model_used="deterministic-fee-engine",
        latency_ms=4,
        status="SUCCESS",
        payload={
            "course": course.code,
            "stream": stream.code,
            "submission_mode": body.submission_mode,
            "is_fee_exempt": breakdown.is_exempt,
            "total_fee": float(breakdown.grand_total),
        },
    )
    if body.submit_final:
        await record_audit_event(
            db,
            entity_type="APPLICATION",
            entity_id=app.id,
            actor_type="STUDENT",
            actor_id=current_user["sub"],
            step_name="application_submitted_for_operator_review",
            status="INTERRUPTED",
            payload={
                "application_no": app.application_no,
                "submission_mode": body.submission_mode,
                "awaiting_role": "operator",
                "student_consent_checked": body.consent_checked,
                "student_consent_at": now.isoformat(),
            },
        )
        existing_draft = (
            await db.execute(select(StudentFormDraft).where(StudentFormDraft.user_id == current_user["sub"]))
        ).scalar_one_or_none()
        if existing_draft:
            existing_draft.current_tab = "preview"
            existing_draft.last_saved_tab = "preview"
            existing_draft.form_data = {
                **(existing_draft.form_data or {}),
                "student_consent_checked": body.consent_checked,
                "student_consent_at": now.isoformat(),
            }
            if "preview" not in (existing_draft.completed_tabs or []):
                existing_draft.completed_tabs = list(existing_draft.completed_tabs or []) + ["preview"]
            existing_draft.completion_percent = 100

    await db.commit()
    await db.refresh(app)
    return {
        "id": app.id,
        "application_no": app.application_no,
        "status": app.status,
        "is_fee_exempt": app.is_fee_exempt,
        "late_fee": float(app.late_fee),
        "fee_window_status": app.fee_window_status,
        "total_fee": float(app.total_fee),
        "enrollment_no": app.enrollment_no,
        "submission_mode": app.submission_mode,
    }


@router.get("/me")
async def list_my_applications(
    current_user: dict = Depends(require_permission("applications:read_own")),
    db: AsyncSession = Depends(get_db),
):
    profile = (
        await db.execute(select(StudentProfile).where(StudentProfile.user_id == current_user["sub"]))
    ).scalar_one_or_none()
    if not profile:
        return []

    apps = (
        await db.execute(
            select(Application)
            .where(Application.student_id == profile.id, Application.is_deleted == False)  # noqa: E712
            .order_by(Application.created_at.desc())
        )
    ).scalars().all()

    courses = {c.id: c for c in (await db.execute(select(MasterCourse))).scalars().all()}
    streams = {s.id: s for s in (await db.execute(select(MasterStream))).scalars().all()}
    subjects_map = {s.id: s for s in (await db.execute(select(MasterSubject))).scalars().all()}

    out = []
    for app in apps:
        app_subs = (
            await db.execute(select(ApplicationSubject).where(ApplicationSubject.application_id == app.id))
        ).scalars().all()
        c = courses.get(app.course_id)
        st = streams.get(app.stream_id)
        out.append(
            {
                "id": app.id,
                "application_no": app.application_no,
                "course_id": app.course_id,
                "course_name": c.name if c else "",
                "course_code": c.code if c else "",
                "stream_id": app.stream_id,
                "stream_code": st.code if st else "",
                "academic_year": app.academic_year,
                "status": app.status,
                "submission_mode": app.submission_mode,
                "is_fee_exempt": app.is_fee_exempt,
                "exemption_reason": app.exemption_reason,
                "base_fee": float(app.base_fee),
                "theory_fee_total": float(app.theory_fee_total),
                "practical_fee_total": float(app.practical_fee_total),
                "late_fee": float(app.late_fee),
                "fee_window_status": app.fee_window_status,
                "total_fee": float(app.total_fee),
                "enrollment_no": app.enrollment_no,
                "review_remarks": app.review_remarks,
                "submitted_at": app.submitted_at.isoformat() if app.submitted_at else None,
                "subjects": [
                    {
                        "subject_id": s.subject_id,
                        "code": subjects_map[s.subject_id].code if s.subject_id in subjects_map else "",
                        "name": subjects_map[s.subject_id].name if s.subject_id in subjects_map else "",
                        "applied_type": s.applied_type,
                        "fee_charged": float(s.fee_charged),
                    }
                    for s in app_subs
                ],
            }
        )
    return out


@router.get("/{app_id}/receipt")
async def download_application_receipt(
    app_id: str,
    current_user: dict = Depends(require_permission("applications:receipt_download")),
    db: AsyncSession = Depends(get_db),
):
    app = (await db.execute(select(Application).where(Application.id == app_id))).scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")
    profile = (await db.execute(select(StudentProfile).where(StudentProfile.id == app.student_id))).scalar_one()
    if current_user["role"] == "student" and profile.user_id != current_user["sub"]:
        raise HTTPException(status_code=403, detail="Access denied")

    course = (await db.execute(select(MasterCourse).where(MasterCourse.id == app.course_id))).scalar_one()
    stream = (await db.execute(select(MasterStream).where(MasterStream.id == app.stream_id))).scalar_one()
    snapshot = app.submitted_profile_snapshot or {}
    gender_label = snapshot.get("gender_label")
    if not gender_label:
        gender = (await db.execute(select(MasterGender).where(MasterGender.id == profile.gender_id))).scalar_one()
        gender_label = gender.label

    pdf_bytes = generate_enrollment_receipt_pdf(
        application_no=app.application_no,
        enrollment_no=app.enrollment_no,
        student_name=snapshot.get("full_name", profile.full_name),
        otr_number=snapshot.get("otr_number", profile.otr_number),
        course_name=f"{course.name} ({course.code})",
        stream_code=stream.code,
        gender_label=gender_label,
        total_fee=f"{app.total_fee:.2f}",
        late_fee=f"{app.late_fee:.2f}",
        fee_window_status=app.fee_window_status,
        status=app.status,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{app.application_no}_receipt.pdf"'},
    )


@router.get("/{app_id}/form-pdf")
async def download_application_form(
    app_id: str,
    current_user: dict = Depends(require_permission("applications:receipt_download")),
    db: AsyncSession = Depends(get_db),
):
    app = (await db.execute(select(Application).where(Application.id == app_id))).scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")
    profile = (await db.execute(select(StudentProfile).where(StudentProfile.id == app.student_id))).scalar_one()
    if current_user["role"] == "student" and profile.user_id != current_user["sub"]:
        raise HTTPException(status_code=403, detail="Access denied")

    course = (await db.execute(select(MasterCourse).where(MasterCourse.id == app.course_id))).scalar_one()
    stream = (await db.execute(select(MasterStream).where(MasterStream.id == app.stream_id))).scalar_one()
    snapshot = app.submitted_profile_snapshot or {}
    gender_label = snapshot.get("gender_label")
    if not gender_label:
        gender = (await db.execute(select(MasterGender).where(MasterGender.id == profile.gender_id))).scalar_one()
        gender_label = gender.label
    selected = (
        await db.execute(
            select(ApplicationSubject, MasterSubject)
            .join(MasterSubject, ApplicationSubject.subject_id == MasterSubject.id)
            .where(ApplicationSubject.application_id == app.id)
        )
    ).all()
    pdf_bytes = generate_application_form_pdf(
        application_no=app.application_no,
        student_name=snapshot.get("full_name", profile.full_name),
        otr_number=snapshot.get("otr_number", profile.otr_number),
        father_name=snapshot.get("father_name", profile.father_name or ""),
        mother_name=snapshot.get("mother_name", profile.mother_name or ""),
        date_of_birth=snapshot.get("date_of_birth", profile.dob.isoformat()),
        gender=gender_label,
        domicile=snapshot.get("domicile", profile.domicile_type),
        masked_identity=snapshot.get("masked_identity", profile.id_doc_number_masked or "Not provided"),
        course_name=f"{course.name} ({course.code})",
        stream_code=stream.code,
        academic_year=app.academic_year,
        subjects=[f"{subject.code} — {subject.name} ({app_subject.applied_type})" for app_subject, subject in selected],
        status=app.status,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{app.application_no}_application.pdf"'},
    )
