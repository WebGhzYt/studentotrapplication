from __future__ import annotations

import time
from collections.abc import Awaitable, Callable
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import (
    Application,
    ApplicationSubject,
    MasterCourse,
    MasterDistrict,
    MasterState,
    MasterStream,
    OTRDocument,
    StudentProfile,
)
from app.services.audit_service import record_audit_event
from app.services.guardrails_service import mask_pii_text
from app.services.hf_client import call_huggingface_chat
from app.services.observability import trace_ai_operation
from app.services.rules_engine import evaluate_form_against_rules, get_flow_config


async def _run_local_ollama_summary(
    db: AsyncSession,
    *,
    flow_key: str,
    prompt: str,
) -> tuple[str | None, str, str]:
    """Run configured AI engine (Hugging Face or local Ollama) assigned to flow_key."""
    settings = get_settings()
    flow_cfg = await get_flow_config(db, flow_key)
    use_hf = False
    if flow_cfg is not None:
        if not flow_cfg.is_enabled:
            return None, f"{flow_cfg.engine_type.lower()}:{flow_cfg.model_id}", "LOCAL_RULES_ONLY"
        if flow_cfg.engine_type == "HUGGINGFACE" and settings.huggingface_enabled:
            use_hf = True
        elif flow_cfg.engine_type != "OLLAMA":
            return None, f"{flow_cfg.engine_type.lower()}:{flow_cfg.model_id}", "LOCAL_RULES_ONLY"
        model_id = flow_cfg.model_id
        timeout_sec = max(2.0, min(20.0, (flow_cfg.timeout_ms or 12000) / 1000.0))
    else:
        model_id = f"ollama/{settings.DEFAULT_OLLAMA_MODEL}"
        timeout_sec = 8.0

    base_url = settings.OLLAMA_BASE_URL.rstrip("/")
    if settings.is_vercel and settings.huggingface_enabled and ("127.0.0.1" in base_url or "localhost" in base_url):
        use_hf = True

    if use_hf:
        hf_txt, hf_used, _ = await call_huggingface_chat(
            prompt, model_id=model_id, temperature=0.1, max_tokens=200, timeout_sec=timeout_sec
        )
        if hf_txt:
            return mask_pii_text(hf_txt), hf_used, "LIVE_HUGGINGFACE_LLM"

    ollama_name = model_id.replace("ollama/", "")
    try:
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            resp = await client.post(
                f"{base_url}/api/generate",
                json={
                    "model": ollama_name,
                    "prompt": prompt,
                    "stream": False,
                    "think": False,
                    "options": {"temperature": 0.1, "num_predict": 180},
                },
            )
            if resp.status_code == 200:
                txt = (resp.json().get("response") or "").strip()
                if txt:
                    return mask_pii_text(txt), f"local:{model_id}", "LIVE_LOCAL_OLLAMA"
    except Exception:
        pass
    if not use_hf and settings.huggingface_enabled:
        hf_txt, hf_used, _ = await call_huggingface_chat(
            prompt, model_id=model_id, temperature=0.1, max_tokens=200, timeout_sec=timeout_sec
        )
        if hf_txt:
            return mask_pii_text(hf_txt), hf_used, "LIVE_HUGGINGFACE_LLM"
    return None, f"local:{model_id}+rules", "LOCAL_RULES_FALLBACK"


async def validate_student_preview_with_ai(
    db: AsyncSession,
    *,
    user_id: str,
    form_data: dict[str, Any],
    course_id: int | None,
    stream_id: int | None,
    subject_ids: list[int],
    doc_count: int,
    progress_callback: Callable[[str, str], Awaitable[None]] | None = None,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    if progress_callback:
        await progress_callback("rules", "Checking OTR identity, domicile, address, bank, and fee rules...")
    eval_res = await evaluate_form_against_rules(
        db,
        form_data=form_data,
        course_id=course_id,
        stream_id=stream_id,
        subject_ids=subject_ids,
        doc_count=doc_count,
    )

    passed_count = sum(1 for c in eval_res["checks"] if c["passed"])
    total_count = len(eval_res["checks"])
    if progress_callback:
        await progress_callback(
            "summary",
            f"Rule checks complete ({passed_count}/{total_count}); generating the AI summary...",
        )
    fee_s = eval_res.get("fee_summary") or {}
    fee_line = (
        f"Total Fee: Rs. {fee_s.get('grand_total', 0)} "
        f"(Window: {fee_s.get('fee_window_status', 'NORMAL_WINDOW')}, Late Fee: Rs. {fee_s.get('late_fee', 0)})"
        if fee_s
        else "Fee not calculated yet"
    )

    prompt = (
        "You are a helpful Indian admission verification assistant. Summarize the student's form readiness in 2-3 short bullet points.\n"
        f"Checks Passed: {passed_count}/{total_count}\n"
        f"Warnings: {eval_res['warnings'] or 'None'}\n"
        f"Fee Summary: {fee_line}\n"
        "Use plain friendly English. Do not mention JSON or technical system terms."
    )

    with trace_ai_operation(
        "student_preview_ai_validate",
        run_type="chain",
        inputs={"passed_checks": passed_count, "total_checks": total_count},
        metadata={"flow_key": "STUDENT_PREVIEW_VALIDATE"},
    ) as tbox:
        ai_text, model_used, exec_mode = await _run_local_ollama_summary(
            db, flow_key="STUDENT_PREVIEW_VALIDATE", prompt=prompt
        )
        if not ai_text:
            if eval_res["status"] == "PASS":
                ai_text = (
                    f"All {total_count} verification checks passed! {fee_line}. "
                    "Your profile, documents, and rules look consistent and ready for final submission."
                )
            else:
                ai_text = (
                    f"{passed_count} of {total_count} checks passed. Please fix: "
                    + "; ".join(eval_res["warnings"][:3])
                )
        latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
        tbox["outputs"] = {"status": eval_res["status"], "model_used": model_used, "latency_ms": latency_ms}

    if progress_callback:
        await progress_callback("saving", "AI summary ready; saving the validation result...")
    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=user_id,
        actor_type="AI_AGENT",
        actor_id=user_id,
        step_name="student_preview_ai_validate",
        model_used=model_used,
        latency_ms=latency_ms,
        token_usage={
            "prompt_tokens": max(55, int(len(prompt.split()) * 1.4) + 18),
            "completion_tokens": max(28, int(len(ai_text.split()) * 1.4) + 12),
        },
        status="SUCCESS" if eval_res["status"] == "PASS" else "WARNING",
        payload={
            "passed": passed_count,
            "total": total_count,
            "execution_mode": exec_mode,
        },
    )
    await db.commit()

    return {
        "status": eval_res["status"],
        "passed_count": passed_count,
        "total_count": total_count,
        "checks": eval_res["checks"],
        "warnings": eval_res["warnings"],
        "fee_summary": eval_res["fee_summary"],
        "matched_rules": eval_res["matched_rules"],
        "ai_summary": ai_text,
        "model_used": model_used,
        "execution_mode": exec_mode,
        "latency_ms": latency_ms,
    }


async def inspect_application_with_ai(
    db: AsyncSession,
    *,
    app_id: str,
    actor_id: str,
    actor_role: str = "operator",
) -> dict[str, Any]:
    t0 = time.perf_counter()
    app = (await db.execute(select(Application).where(Application.id == app_id))).scalar_one_or_none()
    if not app:
        return {"error": "Application not found"}

    profile = (await db.execute(select(StudentProfile).where(StudentProfile.id == app.student_id))).scalar_one()
    course = (await db.execute(select(MasterCourse).where(MasterCourse.id == app.course_id))).scalar_one()
    stream = (await db.execute(select(MasterStream).where(MasterStream.id == app.stream_id))).scalar_one()
    snapshot = app.submitted_profile_snapshot or {}
    if isinstance(snapshot.get("documents"), list):
        documents = snapshot["documents"]
    else:
        docs = (await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))).scalars().all()
        documents = [{"doc_category": document.doc_category} for document in docs]
    subs = (await db.execute(select(ApplicationSubject).where(ApplicationSubject.application_id == app.id))).scalars().all()
    state_id = snapshot.get("state_id", profile.state_id)
    district_id = snapshot.get("district_id", profile.district_id)
    state = (await db.execute(select(MasterState).where(MasterState.id == state_id))).scalar_one_or_none()
    district = (
        (await db.execute(select(MasterDistrict).where(MasterDistrict.id == district_id))).scalar_one_or_none()
        if district_id
        else None
    )

    form_data = {
        "domicile_type": snapshot.get("domicile", profile.domicile_type),
        "jan_aadhaar_id": snapshot.get("jan_aadhaar_id", profile.jan_aadhaar_id),
        "id_doc_type": snapshot.get("id_doc_type", profile.id_doc_type),
        "full_name": snapshot.get("full_name", profile.full_name),
        "dob": snapshot.get("date_of_birth", profile.dob.isoformat()),
        "gender_id": snapshot.get("gender_id", profile.gender_id),
        "photo_storage_key": snapshot.get("photo_storage_key", profile.photo_storage_key),
        "address_line1": snapshot.get("address_line1", profile.address_line1),
        "state_id": state_id,
        "district_id": district_id,
        "district_name_other": snapshot.get("district_name_other", profile.district_name_other),
        "pincode": snapshot.get("pincode", profile.pincode),
        "bank_ifsc": snapshot.get("bank_ifsc", profile.bank_ifsc),
        "bank_account_masked": snapshot.get("bank_account_masked", profile.bank_account_masked),
    }
    eval_res = await evaluate_form_against_rules(
        db,
        form_data=form_data,
        course_id=app.course_id,
        stream_id=app.stream_id,
        subject_ids=[s.subject_id for s in subs],
        doc_count=len(documents),
    )

    passed_count = sum(1 for c in eval_res["checks"] if c["passed"])
    total_count = len(eval_res["checks"])
    suggested_remarks = (
        f"Verified OTR {snapshot.get('otr_number', profile.otr_number)}, {len(documents)} document(s), domicile {form_data['domicile_type']}, "
        f"and fee Rs. {app.total_fee} ({app.fee_window_status}). Recommended for Approval."
        if eval_res["status"] == "PASS"
        else f"Attention needed before approval: {'; '.join(eval_res['warnings'][:2])}"
    )

    prompt = (
        "You are an admission verification officer assistant. Write a concise 3-bullet verification report for the Operator.\n"
        f"Applicant: {form_data['full_name']}, Domicile: {form_data['domicile_type']}, State: {state.name if state else ''}, "
        f"District: {district.name if district else form_data['district_name_other'] or ''}\n"
        f"Course: {course.name} ({stream.code}), Fee: Rs. {app.total_fee} (Exempt={app.is_fee_exempt}, Late Fee={app.late_fee})\n"
        f"Uploaded Docs: {len(documents)} ({', '.join(str(d.get('doc_category', '')) for d in documents)})\n"
        f"Rule Checks Passed: {passed_count}/{total_count}, Warnings: {eval_res['warnings'] or 'None'}\n"
        "Use simple, clear English."
    )

    with trace_ai_operation(
        "operator_ai_inspect",
        run_type="chain",
        inputs={"application_no": app.application_no, "passed_checks": passed_count},
        metadata={"flow_key": "OPERATOR_INSPECT_AI", "actor_role": actor_role},
    ) as tbox:
        ai_text, model_used, exec_mode = await _run_local_ollama_summary(
            db, flow_key="OPERATOR_INSPECT_AI", prompt=prompt
        )
        if not ai_text:
            ai_text = (
                f"• Identity & Domicile: {form_data['full_name']} ({form_data['domicile_type']}) — {passed_count}/{total_count} rule checks passed.\n"
                f"• Fee & Schedule Audit: Rs. {app.total_fee} ({app.fee_window_status}, Late Fee Rs. {app.late_fee}).\n"
                f"• Documents: {len(documents)} file(s) attached ({', '.join(str(d.get('doc_category', '')) for d in documents) or 'None'}). "
                f"{'Ready for approval.' if eval_res['status'] == 'PASS' else 'Review warnings before decision.'}"
            )
        latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
        tbox["outputs"] = {"status": eval_res["status"], "model_used": model_used, "latency_ms": latency_ms}

    await record_audit_event(
        db,
        entity_type="APPLICATION",
        entity_id=app.id,
        actor_type="AI_AGENT",
        actor_id=actor_id,
        step_name="operator_ai_inspect",
        model_used=model_used,
        latency_ms=latency_ms,
        token_usage={
            "prompt_tokens": max(75, int(len(prompt.split()) * 1.4) + 25),
            "completion_tokens": max(36, int(len(ai_text.split()) * 1.4) + 15),
        },
        status="SUCCESS" if eval_res["status"] == "PASS" else "WARNING",
        payload={
            "application_no": app.application_no,
            "passed": passed_count,
            "total": total_count,
            "execution_mode": exec_mode,
        },
    )
    await db.commit()

    return {
        "application_no": app.application_no,
        "status": eval_res["status"],
        "passed_count": passed_count,
        "total_count": total_count,
        "checks": eval_res["checks"],
        "warnings": eval_res["warnings"],
        "matched_rules": eval_res["matched_rules"],
        "suggested_remarks": suggested_remarks,
        "ai_summary": ai_text,
        "model_used": model_used,
        "execution_mode": exec_mode,
        "latency_ms": latency_ms,
    }
