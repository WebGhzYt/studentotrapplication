from __future__ import annotations

import re
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    AIFlowConfig,
    FormSchedule,
    MasterCourse,
    MasterDistrict,
    MasterGender,
    MasterState,
    MasterStream,
    MasterSubject,
    OTRDocument,
    StudentProfile,
    ValidationRuleConfig,
    VectorKnowledgeChunk,
)
from app.services.fee_engine import calculate_application_fee
from app.services.guardrails_service import mask_pii_text
from app.services.rag_engine import compute_text_embedding, vector_search

DEFAULT_AI_FLOWS: list[dict[str, Any]] = [
    {
        "flow_key": "PHOTO_INSPECTION",
        "display_name": "Student Profile Photo Check",
        "description": "Inspects uploaded student photo on local machine and asks student to confirm.",
        "engine_type": "OLLAMA",
        "model_id": "ollama/gemma4:e2b",
        "is_enabled": True,
        "temperature": 0.0,
        "max_tokens": 350,
        "timeout_ms": 25000,
    },
    {
        "flow_key": "DOCUMENT_OCR",
        "display_name": "ID & Document Auto-Reader",
        "description": "Extracts student fields from Aadhaar, PAN, DL, or Jan Aadhaar attachments locally.",
        "engine_type": "OLLAMA",
        "model_id": "ollama/gemma4:e2b",
        "is_enabled": True,
        "temperature": 0.0,
        "max_tokens": 512,
        "timeout_ms": 35000,
    },
    {
        "flow_key": "STUDENT_PREVIEW_VALIDATE",
        "display_name": "Student Preview AI Check",
        "description": "Validates student form completeness, domicile rules, and fee summary before submission.",
        "engine_type": "OLLAMA",
        "model_id": "ollama/llama3.2:1b",
        "is_enabled": True,
        "temperature": 0.0,
        "max_tokens": 512,
        "timeout_ms": 15000,
    },
    {
        "flow_key": "OPERATOR_INSPECT_AI",
        "display_name": "Operator Application AI Inspector",
        "description": "Cross-checks student OTR, documents, domicile, and fees during Operator approval.",
        "engine_type": "OLLAMA",
        "model_id": "ollama/llama3.2:1b",
        "is_enabled": True,
        "temperature": 0.0,
        "max_tokens": 512,
        "timeout_ms": 15000,
    },
    {
        "flow_key": "AGENTIC_RAG_CHAT",
        "display_name": "Smart Help Assistant",
        "description": "Answers admission, fee, schedule, and rule questions grounded in local policy knowledge.",
        "engine_type": "OLLAMA",
        "model_id": "ollama/gemma4:e2b",
        "is_enabled": True,
        "temperature": 0.1,
        "max_tokens": 512,
        "timeout_ms": 20000,
    },
    {
        "flow_key": "CLIENT_PRECHECK",
        "display_name": "Browser Offline Pre-Check",
        "description": "Runs instant in-browser image clarity check and field formatting hints on the client machine.",
        "engine_type": "WEBGPU_ONNX",
        "model_id": "Gemma-2-2b-it-q4f16_1-MLC",
        "is_enabled": True,
        "temperature": 0.0,
        "max_tokens": 512,
        "timeout_ms": 5000,
    },
]

DEFAULT_VALIDATION_RULES: list[dict[str, Any]] = [
    {
        "rule_code": "DOB_AGE_WINDOW",
        "category": "DOB",
        "title": "Candidate Age / DOB Eligibility Window",
        "description": "Candidate Date of Birth must be in the past and age must fall within configured min_age (13) and max_age (65) years.",
        "rule_config": {"min_age": 13, "max_age": 65},
    },
    {
        "rule_code": "RAJASTHAN_DOMICILE_RULE",
        "category": "RAJASTHAN",
        "title": "Rajasthan Resident Jan Aadhaar & District Rule",
        "description": "Rajasthan domicile students must provide a valid 10-digit Jan Aadhaar ID and choose a District strictly from the Rajasthan Master Districts list.",
        "rule_config": {"require_jan_aadhaar": True, "jan_aadhaar_digits": 10, "require_rj_master_district": True},
    },
    {
        "rule_code": "OUT_OF_RAJASTHAN_RULE",
        "category": "OUT_OF_RAJASTHAN",
        "title": "Out-of-Rajasthan Identity Document Rule",
        "description": "Out-of-Rajasthan applicants must select a valid ID type (AADHAAR, PAN, DL, or ID_CARD) and provide their state and district.",
        "rule_config": {"allowed_id_types": ["AADHAAR", "PAN", "DL", "ID_CARD"]},
    },
    {
        "rule_code": "FEMALE_RJ_EXEMPT_RULE",
        "category": "FEMALE_FEE",
        "title": "Rajasthan Female Free Fee Exemption Rule",
        "description": "Female students with Rajasthan domicile receive 100% fee exemption (Rs. 0.00). Out-of-Rajasthan female students pay regular course and subject fees.",
        "rule_config": {"exempt_domicile": "RAJASTHAN", "exempt_gender": "FEMALE"},
    },
    {
        "rule_code": "MALE_FEE_RULE",
        "category": "MALE_FEE",
        "title": "Male & Out-of-Rajasthan Subject-Wise Fee Rule",
        "description": "Male students and Out-of-Rajasthan applicants pay course base fee plus theory/practical subject fees and any applicable late fee.",
        "rule_config": {"require_subject_selection": True, "min_subjects": 1},
    },
    {
        "rule_code": "ADDRESS_PINCODE_RULE",
        "category": "ADDRESS",
        "title": "Address & 6-Digit Indian Pincode Rule",
        "description": "Residential address line 1 must be at least min_address_len (5) characters and Indian Pincode must be 6 digits not starting with 0.",
        "rule_config": {"min_address_len": 5, "pincode_digits": 6},
    },
    {
        "rule_code": "BANK_IFSC_ACCOUNT_RULE",
        "category": "BANK",
        "title": "Bank IFSC & Account Number Verification Rule",
        "description": "Bank IFSC must be 11 characters (e.g., SBIN0001234) and bank account number must be 9 to 18 digits.",
        "rule_config": {"ifsc_length": 11, "account_min_digits": 9, "account_max_digits": 18},
    },
]


def compile_admin_rule_prompt(rule_code: str, prompt: str) -> dict[str, Any]:
    """Map a bounded set of plain-language rule descriptions to deterministic config values."""
    code = rule_code.strip().upper()
    text = prompt.strip().lower()
    if not text:
        raise ValueError("Enter a plain-language rule description.")

    if code == "DOB_AGE_WINDOW":
        config: dict[str, Any] = {}
        between = re.search(r"\b(?:age|ages)\b.{0,30}?\bbetween\s+(\d{1,2})\s+(?:and|to)\s+(\d{1,2})\b", text)
        if not between:
            between = re.search(
                r"\b(?:must|should)\s+be\s+between\s+(\d{1,2})\s+(?:and|to)\s+(\d{1,2})\b",
                text,
            )
        if between:
            config["min_age"], config["max_age"] = int(between.group(1)), int(between.group(2))
        min_age_match = re.search(r"\bmin_age\s*\(?\s*(\d{1,2})\b", text)
        max_age_match = re.search(r"\bmax_age\s*\(?\s*(\d{1,2})\b", text)
        if min_age_match:
            config["min_age"] = int(min_age_match.group(1))
        if max_age_match:
            config["max_age"] = int(max_age_match.group(1))
        for key, pattern in (
            ("min_age", r"\b(?:minimum|min)\s+age\b.{0,20}?\b(\d{1,2})\b|\bat least\s+(\d{1,2})\b"),
            ("max_age", r"\b(?:maximum|max)\s+age\b.{0,20}?\b(\d{1,2})\b|\b(?:up to|not older than)\s+(\d{1,2})\b"),
        ):
            match = re.search(pattern, text)
            if match:
                config[key] = int(next(value for value in match.groups() if value is not None))
        if not config:
            raise ValueError("For age rules, write 'age between 14 and 65' or specify a minimum/maximum age.")
        defaults = {"min_age": 13, "max_age": 65}
        defaults.update(config)
        if defaults["min_age"] < 1 or defaults["max_age"] > 100 or defaults["min_age"] > defaults["max_age"]:
            raise ValueError("Age limits must be between 1 and 100, with minimum age no greater than maximum age.")
        return defaults

    if code == "ADDRESS_PINCODE_RULE":
        match = re.search(r"\b(?:minimum|min|at least)\s+(?:address\s+length\s+of\s+|address\s+of\s+)?(\d{1,3})\s+characters?\b", text)
        if not match:
            match = re.search(r"\baddress.{0,30}?\b(\d{1,3})\s+characters?\b", text)
        if not match:
            raise ValueError("For address rules, include a phrase such as 'address at least 8 characters'.")
        length = int(match.group(1))
        if length < 1 or length > 500:
            raise ValueError("Address minimum must be between 1 and 500 characters.")
        return {"min_address_len": length, "pincode_digits": 6}

    if code == "BANK_IFSC_ACCOUNT_RULE":
        account = re.search(
            r"\baccount(?:\s+number)?\s+(?:(?:must|should)\s+be\s+|is\s+)?(\d{1,2})\s*(?:to|-)\s*(\d{1,2})\s+digits?\b",
            text,
        )
        if not account:
            raise ValueError("For bank rules, include 'account number 9 to 18 digits'.")
        minimum, maximum = int(account.group(1)), int(account.group(2))
        if minimum < 1 or maximum > 32 or minimum > maximum:
            raise ValueError("Account digit limits must be between 1 and 32, with minimum no greater than maximum.")
        ifsc = re.search(r"\bifsc\s+(\d{1,2})\s+characters?\b", text)
        ifsc_length = int(ifsc.group(1)) if ifsc else 11
        if not 1 <= ifsc_length <= 32:
            raise ValueError("IFSC length must be between 1 and 32 characters.")
        return {
            "ifsc_length": ifsc_length,
            "account_min_digits": minimum,
            "account_max_digits": maximum,
        }

    raise ValueError(
        "Prompt-based editing is currently limited to age, address-length, and bank-number rules. "
        "Fee exemptions, domicile, identity-document, subject, and schedule rules remain fixed or are managed in their dedicated master settings."
    )


async def sync_rule_to_vector_index(db: AsyncSession, rule: ValidationRuleConfig) -> None:
    """Keep VectorKnowledgeChunk synchronized with Admin-managed ValidationRuleConfig."""
    source_id = f"RULE-{rule.rule_code}"
    existing = (
        await db.execute(select(VectorKnowledgeChunk).where(VectorKnowledgeChunk.source_id == source_id))
    ).scalar_one_or_none()
    content = (
        f"Rule [{rule.category}] {rule.title}: {rule.description} "
        f"Parameters: {rule.rule_config}. Active: {rule.is_enabled and not rule.is_deleted}."
    )
    masked = mask_pii_text(content)
    emb = compute_text_embedding(f"{rule.title} {masked}")

    if existing:
        existing.source_type = "FORM_RULE"
        existing.title = rule.title
        existing.chunk_text_masked = masked
        existing.metadata_json = {"rule_code": rule.rule_code, "category": rule.category, "rule_config": rule.rule_config}
        existing.embedding_json = emb
        existing.vector_dim = len(emb)
        existing.is_deleted = bool(rule.is_deleted or not rule.is_enabled)
        existing.deleted_at = rule.deleted_at if existing.is_deleted else None
    else:
        db.add(
            VectorKnowledgeChunk(
                source_type="FORM_RULE",
                source_id=source_id,
                title=rule.title,
                chunk_text_masked=masked,
                metadata_json={"rule_code": rule.rule_code, "category": rule.category, "rule_config": rule.rule_config},
                embedding_json=emb,
                vector_dim=len(emb),
                is_deleted=bool(rule.is_deleted or not rule.is_enabled),
            )
        )
    await db.flush()


async def seed_ai_flows_and_rules(db: AsyncSession) -> None:
    existing_flows = {
        row.flow_key for row in (await db.execute(select(AIFlowConfig))).scalars().all()
    }
    for item in DEFAULT_AI_FLOWS:
        if item["flow_key"] not in existing_flows:
            db.add(AIFlowConfig(**item))

    existing_rules = {
        row.rule_code for row in (await db.execute(select(ValidationRuleConfig))).scalars().all()
    }
    for r in DEFAULT_VALIDATION_RULES:
        if r["rule_code"] not in existing_rules:
            obj = ValidationRuleConfig(**r, is_enabled=True)
            db.add(obj)
            await db.flush()
            await sync_rule_to_vector_index(db, obj)
    await db.flush()


async def get_flow_config(db: AsyncSession, flow_key: str) -> AIFlowConfig | None:
    return (
        await db.execute(
            select(AIFlowConfig).where(
                AIFlowConfig.flow_key == flow_key,
                AIFlowConfig.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()


async def evaluate_form_against_rules(
    db: AsyncSession,
    *,
    form_data: dict[str, Any],
    course_id: int | None = None,
    stream_id: int | None = None,
    subject_ids: list[int] | None = None,
    doc_count: int = 0,
) -> dict[str, Any]:
    """
    Validate student form fields against Admin-managed ValidationRuleConfig rows,
    retrieve matched policy rule vectors, and compute exact fee + late-fee status.
    """
    rules = (
        await db.execute(
            select(ValidationRuleConfig).where(
                ValidationRuleConfig.is_enabled == True,  # noqa: E712
                ValidationRuleConfig.is_deleted == False,  # noqa: E712
            )
        )
    ).scalars().all()
    rules_by_code = {r.rule_code: r for r in rules}

    checks: list[dict[str, Any]] = []
    warnings: list[str] = []

    def add_check(code: str, label: str, passed: bool, detail: str) -> None:
        checks.append({"code": code, "label": label, "passed": passed, "detail": detail})
        if not passed:
            warnings.append(f"{label}: {detail}")

    # 1. Photo & Full Name
    has_photo = bool(str(form_data.get("photo_storage_key") or "").strip())
    add_check("PHOTO", "Profile Photo", has_photo, "Photo uploaded & confirmed" if has_photo else "Profile photo is required")

    full_name = str(form_data.get("full_name") or "").strip()
    name_ok = bool(re.match(r"^[A-Za-z][A-Za-z\s.'-]{1,119}$", full_name))
    add_check("NAME", "Candidate Full Name", name_ok, full_name if name_ok else "Valid full name (2-120 letters) required")

    # 2. DOB Rule (Admin configurable min_age / max_age)
    dob_rule = rules_by_code.get("DOB_AGE_WINDOW")
    min_age = int((dob_rule.rule_config if dob_rule else {}).get("min_age", 13))
    max_age = int((dob_rule.rule_config if dob_rule else {}).get("max_age", 65))
    dob_raw = str(form_data.get("dob") or "").strip()
    dob_ok = False
    dob_detail = "Valid DOB required"
    if dob_raw:
        try:
            dob_dt = date.fromisoformat(dob_raw[:10])
            today = date.today()
            age = today.year - dob_dt.year - ((today.month, today.day) < (dob_dt.month, dob_dt.day))
            if dob_dt < today and min_age <= age <= max_age:
                dob_ok = True
                dob_detail = f"DOB {dob_dt.isoformat()} (Age {age} yrs, allowed {min_age}-{max_age})"
            else:
                dob_detail = f"Age {age} yrs outside allowed {min_age}-{max_age} yrs"
        except Exception:
            dob_detail = "Invalid YYYY-MM-DD DOB format"
    add_check("DOB", "Date of Birth & Age Rule", dob_ok, dob_detail)

    # 3. Domicile Rule (Rajasthan vs Out of Rajasthan)
    domicile = str(form_data.get("domicile_type") or "OUT_OF_RAJASTHAN").upper()
    state_id = form_data.get("state_id")
    state_obj = (await db.execute(select(MasterState).where(MasterState.id == int(state_id)))).scalar_one_or_none() if state_id else None
    is_rj_state = bool(state_obj and state_obj.code == "RJ")

    if domicile == "RAJASTHAN":
        rj_rule = rules_by_code.get("RAJASTHAN_DOMICILE_RULE")
        ja_digits = int((rj_rule.rule_config if rj_rule else {}).get("jan_aadhaar_digits", 10))
        ja_id = re.sub(r"\s+", "", str(form_data.get("jan_aadhaar_id") or ""))
        ja_ok = bool(re.fullmatch(rf"\d{{{ja_digits}}}", ja_id))
        add_check("JAN_AADHAAR", "Rajasthan Jan Aadhaar", ja_ok, f"Valid {ja_digits}-digit ID" if ja_ok else f"Must be {ja_digits} digits")
    else:
        oor_rule = rules_by_code.get("OUT_OF_RAJASTHAN_RULE")
        allowed_ids = (oor_rule.rule_config if oor_rule else {}).get("allowed_id_types", ["AADHAAR", "PAN", "DL", "ID_CARD"])
        id_type = str(form_data.get("id_doc_type") or "").upper()
        id_ok = id_type in allowed_ids
        add_check("OUT_STATE_ID", "Out-of-Rajasthan ID Type", id_ok, f"Document type: {id_type}" if id_ok else f"Allowed: {', '.join(allowed_ids)}")

    # 4. Address & District Rule
    addr_rule = rules_by_code.get("ADDRESS_PINCODE_RULE")
    min_addr = int((addr_rule.rule_config if addr_rule else {}).get("min_address_len", 5))
    addr_line1 = str(form_data.get("address_line1") or "").strip()
    pincode = str(form_data.get("pincode") or "").strip()
    addr_ok = len(addr_line1) >= min_addr and bool(re.fullmatch(r"[1-9]\d{5}", pincode))
    dist_ok = True
    dist_detail = ""
    if is_rj_state:
        did = form_data.get("district_id")
        dobj = (await db.execute(select(MasterDistrict).where(MasterDistrict.id == int(did), MasterDistrict.state_id == state_obj.id))).scalar_one_or_none() if did else None
        dist_ok = dobj is not None
        dist_detail = dobj.name if dobj else "Select a valid Rajasthan master district"
    else:
        dist_other = str(form_data.get("district_name_other") or "").strip()
        dist_ok = len(dist_other) >= 2
        dist_detail = dist_other if dist_ok else "Enter district name"
    add_check("ADDRESS", "Address, District & Pincode", addr_ok and dist_ok, f"{dist_detail} · Pin {pincode}" if (addr_ok and dist_ok) else (dist_detail if not dist_ok else f"Address >= {min_addr} chars & 6-digit pincode required"))

    # 5. Bank Rule
    bank_rule = rules_by_code.get("BANK_IFSC_ACCOUNT_RULE")
    acct_min = int((bank_rule.rule_config if bank_rule else {}).get("account_min_digits", 9))
    acct_max = int((bank_rule.rule_config if bank_rule else {}).get("account_max_digits", 18))
    ifsc = str(form_data.get("bank_ifsc") or "").strip().upper()
    acct = re.sub(r"[\s-]+", "", str(form_data.get("bank_account_number") or ""))
    masked_acct = str(form_data.get("bank_account_masked") or "").strip()
    ifsc_ok = bool(re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", ifsc))
    acct_ok = bool(re.fullmatch(rf"\d{{{acct_min},{acct_max}}}", acct)) or len(masked_acct) >= 4
    add_check("BANK", "Bank IFSC & Account", ifsc_ok and acct_ok, f"IFSC {ifsc}" if (ifsc_ok and acct_ok) else "Valid 11-char IFSC and bank account required")

    # 6. Documents & Course/Schedule/Fee Check
    add_check("DOCUMENTS", "Supporting Documents", doc_count >= 1, f"{doc_count} document(s) attached" if doc_count >= 1 else "At least 1 document required")

    fee_summary: dict[str, Any] = {}
    sched_ok = False
    sched_detail = "Select course, stream, and subjects"
    if course_id and stream_id:
        course = (await db.execute(select(MasterCourse).where(MasterCourse.id == int(course_id)))).scalar_one_or_none()
        stream = (await db.execute(select(MasterStream).where(MasterStream.id == int(stream_id)))).scalar_one_or_none()
        gender_id = form_data.get("gender_id")
        gender = (await db.execute(select(MasterGender).where(MasterGender.id == int(gender_id)))).scalar_one_or_none() if gender_id else None
        sch = (
            await db.execute(
                select(FormSchedule)
                .where(
                    FormSchedule.course_id == int(course_id),
                    FormSchedule.stream_id == int(stream_id),
                    FormSchedule.is_active == True,  # noqa: E712
                    FormSchedule.is_deleted == False,  # noqa: E712
                )
                .order_by(FormSchedule.id.desc())
            )
        ).scalars().first()
        subs = (
            await db.execute(
                select(MasterSubject).where(
                    MasterSubject.course_id == int(course_id),
                    MasterSubject.id.in_(subject_ids or []),
                )
            )
        ).scalars().all()

        now = datetime.now(timezone.utc)
        if sch:
            od = sch.open_date if sch.open_date.tzinfo else sch.open_date.replace(tzinfo=timezone.utc)
            cd = sch.close_date if sch.close_date.tzinfo else sch.close_date.replace(tzinfo=timezone.utc)
            sched_ok = (od <= now <= cd) and len(subs) >= 1
            if course and gender:
                bd = calculate_application_fee(
                    gender_code=gender.code,
                    is_gender_fee_exempt=gender.is_fee_exempt,
                    base_fee=Decimal(course.base_fee),
                    theory_subject_fee=Decimal(course.theory_subject_fee),
                    practical_subject_fee=Decimal(course.practical_subject_fee),
                    subjects=[{"id": s.id, "code": s.code, "name": s.name, "subject_type": s.subject_type} for s in subs],
                    domicile_type=domicile,
                    now=now,
                    open_date=sch.open_date,
                    normal_close_date=sch.normal_close_date,
                    late_fee_start_date=sch.late_fee_start_date,
                    close_date=sch.close_date,
                    late_fee_type=sch.late_fee_type,
                    late_fee_amount=Decimal(sch.late_fee_amount),
                    apply_late_fee_to_exempt=bool(sch.apply_late_fee_to_exempt),
                )
                fee_summary = {
                    "is_exempt": bd.is_exempt,
                    "exemption_reason": bd.exemption_reason,
                    "base_fee": float(bd.base_fee),
                    "theory_fee_total": float(bd.theory_fee_total),
                    "practical_fee_total": float(bd.practical_fee_total),
                    "late_fee": float(bd.late_fee),
                    "fee_window_status": bd.fee_window_status,
                    "grand_total": float(bd.grand_total),
                }
                sched_detail = f"{course.code} ({stream.code if stream else ''}) · {bd.fee_window_status} · Total ₹{bd.grand_total}"
        else:
            sched_detail = "No active schedule window for selected course/stream"
    add_check("COURSE_SCHEDULE", "Course, Schedule & Fee Window", sched_ok, sched_detail)

    # Retrieve top matching vector policy rules
    query_str = f"{domicile} {form_data.get('gender_id', '')} DOB address bank fee policy"
    vec_res = await vector_search(db, query=query_str, top_k=4)

    all_passed = all(c["passed"] for c in checks)
    return {
        "status": "PASS" if all_passed else "NEEDS_ATTENTION",
        "checks": checks,
        "warnings": warnings,
        "fee_summary": fee_summary,
        "matched_rules": [
            {"title": h["title"], "score": h["score"], "snippet": h["snippet"]}
            for h in vec_res.get("hits", [])
        ],
    }
