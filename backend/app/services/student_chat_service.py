from __future__ import annotations

import re
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import (
    Application,
    ApplicationSubject,
    CourseDocumentRequirement,
    FormSchedule,
    MasterCourse,
    MasterDistrict,
    MasterGender,
    MasterState,
    MasterStream,
    MasterSubject,
    OTRDocument,
    StudentFormDraft,
    StudentProfile,
    User,
)
from app.services.fee_engine import calculate_application_fee

# Standard course minimum age guidance as of Running Year
COURSE_MIN_AGE: dict[str, int] = {
    "SEC-10": 14,
    "SRSEC-12": 15,
    "DIP-AI": 16,
}

# Remove internal API / framework jargon from policy chunks when replying to students
_JARGON_REPLACEMENTS: list[tuple[str, str]] = [
    (r"\bsave PUT /api/v1/otr/me\b", "save your OTR form"),
    (r"\bPUT /api/v1/otr/me\b", "your OTR profile form"),
    (r"\bPOST /api/v1/[\w/{}-]+\b", "the application portal"),
    (r"\bPydanticAI\b", "smart document reader"),
    (r"\bDocling/Surya OCR\b", "automatic document scan"),
    (r"\bLangGraph Agentic RAG\b", "AI Admission Assistant"),
    (r"\bRolePermissions?\b", "role access rules"),
    (r"\bdomicile_type == RAJASTHAN and gender == FEMALE\b", "Rajasthan Female students"),
    (r"\bdomicile_type == RAJASTHAN\b", "Rajasthan students"),
    (r"\bOUT_OF_RAJASTHAN\b", "Out-of-Rajasthan"),
    (r"\bbase_fee\b", "Course Base Fee"),
    (r"\btheory_subject_fee\b", "Theory Subject Fee"),
    (r"\bpractical_subject_fee\b", "Practical Subject Fee"),
]


def simplify_policy_snippet(text: str) -> str:
    """Rewrite developer/API terms into clear student-friendly phrasing."""
    out = (text or "").strip()
    for pat, repl in _JARGON_REPLACEMENTS:
        out = re.sub(pat, repl, out, flags=re.IGNORECASE)
    return out


def extract_dob_from_text(text: str | None) -> date | None:
    """Extract DD/MM/YYYY, DD-MM-YYYY, or YYYY-MM-DD DOB from natural student chat text."""
    if not text:
        return None
    s = text.strip()
    m_iso = re.search(r"\b(19\d{2}|20\d{2})[/\-.](\d{1,2})[/\-.](\d{1,2})\b", s)
    if m_iso:
        y, m, d = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        try:
            dt = date(y, m, d)
            if 1950 <= dt.year <= date.today().year:
                return dt
        except ValueError:
            pass

    m_ind = re.search(r"\b(\d{1,2})[/\-.](\d{1,2})[/\-.](19\d{2}|20\d{2})\b", s)
    if m_ind:
        d, m, y = int(m_ind.group(1)), int(m_ind.group(2)), int(m_ind.group(3))
        try:
            dt = date(y, m, d)
            if 1950 <= dt.year <= date.today().year:
                return dt
        except ValueError:
            pass
    return None


def calculate_age_years(dob: date, as_of: date | None = None) -> int:
    ref = as_of or date(get_settings().RUNNING_YEAR, 7, 1)
    years = ref.year - dob.year - ((ref.month, ref.day) < (dob.month, dob.day))
    return max(0, years)


async def build_student_live_context(
    db: AsyncSession,
    *,
    user_id: str,
    user_role: str,
    user_email: str = "",
    body_dob: str | None = None,
    query: str = "",
    history: list[dict[str, str]] | None = None,
    target_student_id: str | None = None,
) -> dict[str, Any]:
    """
    Gather verified student profile, address, bank, uploaded documents, draft state,
    submitted applications, and currently open courses/streams for conversational chat.
    """
    user_obj = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    user_name = user_obj.full_name if user_obj else ""
    email_val = user_obj.email if user_obj else user_email

    prof: StudentProfile | None = None
    if user_role == "student":
        prof = (
            await db.execute(
                select(StudentProfile).where(
                    StudentProfile.user_id == user_id,
                    StudentProfile.is_deleted == False,  # noqa: E712
                )
            )
        ).scalar_one_or_none()
    elif target_student_id:
        prof = (await db.execute(select(StudentProfile).where(StudentProfile.id == target_student_id))).scalar_one_or_none()

    # Load master lookup maps
    genders = {g.id: g for g in (await db.execute(select(MasterGender))).scalars().all()}
    states = {s.id: s for s in (await db.execute(select(MasterState))).scalars().all()}
    districts = {d.id: d for d in (await db.execute(select(MasterDistrict))).scalars().all()}
    courses = {c.id: c for c in (await db.execute(select(MasterCourse).where(MasterCourse.is_deleted == False))).scalars().all()}  # noqa: E712
    streams = {s.id: s for s in (await db.execute(select(MasterStream).where(MasterStream.is_deleted == False))).scalars().all()}  # noqa: E712

    # Check DOB from query -> history -> body_dob -> profile -> draft
    dob_from_msg = extract_dob_from_text(query)
    if dob_from_msg is None and history:
        for msg in reversed(history[-6:]):
            if msg.get("role") == "user":
                dob_from_msg = extract_dob_from_text(msg.get("content", ""))
                if dob_from_msg is not None:
                    break
    if dob_from_msg is None and body_dob:
        dob_from_msg = extract_dob_from_text(body_dob)

    draft_obj = (
        await db.execute(select(StudentFormDraft).where(StudentFormDraft.user_id == user_id))
    ).scalar_one_or_none()

    facts: dict[str, Any] = {
        "user_name": prof.full_name if prof else user_name,
        "email": email_val,
        "user_role": user_role,
        "has_otr": prof is not None,
        "otr_number": prof.otr_number if prof else None,
        "profile": None,
        "address": None,
        "bank": None,
        "documents": [],
        "applications": [],
        "draft": None,
        "query_dob": dob_from_msg,
        "effective_dob": dob_from_msg,
        "age_years": None,
        "is_rajasthan_female": False,
        "open_courses": [],
    }

    if draft_obj:
        fd = draft_obj.form_data or {}
        if facts["effective_dob"] is None and fd.get("dob"):
            facts["effective_dob"] = extract_dob_from_text(str(fd.get("dob")))
        d_state = states.get(int(fd["state_id"])) if fd.get("state_id") and str(fd["state_id"]).isdigit() else None
        d_dist = districts.get(int(fd["district_id"])) if fd.get("district_id") and str(fd["district_id"]).isdigit() else None
        d_gender = genders.get(int(fd["gender_id"])) if fd.get("gender_id") and str(fd["gender_id"]).isdigit() else None
        d_mask = (
            ("XXXX" + str(fd["bank_account_number"])[-4:])
            if fd.get("bank_account_number") and len(str(fd["bank_account_number"])) >= 4
            else fd.get("bank_account_masked")
        )
        facts["draft"] = {
            "completion_percent": draft_obj.completion_percent,
            "current_tab": draft_obj.current_tab,
            "completed_tabs": draft_obj.completed_tabs or [],
            "full_name": fd.get("full_name") or user_name,
            "father_name": fd.get("father_name"),
            "mother_name": fd.get("mother_name"),
            "dob": fd.get("dob"),
            "mobile": fd.get("mobile"),
            "domicile_type": fd.get("domicile_type"),
            "domicile_label": "Rajasthan" if fd.get("domicile_type") == "RAJASTHAN" else ("Out of Rajasthan" if fd.get("domicile_type") else None),
            "gender": d_gender.label if d_gender else None,
            "address": ", ".join(
                p
                for p in [
                    fd.get("address_line1"),
                    fd.get("address_line2"),
                    d_dist.name if d_dist else fd.get("district_name_other"),
                    d_state.name if d_state else None,
                    f"PIN {fd.get('pincode')}" if fd.get("pincode") else None,
                ]
                if p
            ),
            "bank_name": fd.get("bank_name"),
            "bank_ifsc": fd.get("bank_ifsc"),
            "bank_account_masked": d_mask,
        }
        if fd.get("domicile_type") == "RAJASTHAN" and d_gender and d_gender.code.upper() == "FEMALE":
            facts["is_rajasthan_female"] = True

    if prof:
        p_gender = genders.get(prof.gender_id)
        p_state = states.get(prof.state_id)
        p_dist = districts.get(prof.district_id) if prof.district_id else None
        is_raj_female = prof.domicile_type == "RAJASTHAN" and p_gender is not None and p_gender.code.upper() == "FEMALE"
        facts["is_rajasthan_female"] = is_raj_female
        if facts["effective_dob"] is None:
            facts["effective_dob"] = prof.dob

        id_label = (
            f"Jan Aadhaar ({prof.jan_aadhaar_id})"
            if prof.domicile_type == "RAJASTHAN" and prof.jan_aadhaar_id
            else f"{prof.id_doc_type or 'ID'} ({prof.id_doc_number_masked or 'Saved'})"
        )
        facts["profile"] = {
            "otr_number": prof.otr_number,
            "full_name": prof.full_name,
            "father_name": prof.father_name or "Not filled",
            "mother_name": prof.mother_name or "Not filled",
            "dob": prof.dob.isoformat(),
            "dob_display": prof.dob.strftime("%d %b %Y"),
            "gender": p_gender.label if p_gender else "Not set",
            "domicile_label": "Rajasthan" if prof.domicile_type == "RAJASTHAN" else "Out of Rajasthan",
            "domicile_type": prof.domicile_type,
            "category": prof.category,
            "mobile": prof.mobile or "Not filled",
            "email": email_val,
            "id_summary": id_label,
            "is_kyc_verified": prof.is_kyc_verified,
        }
        addr_parts = [
            prof.address_line1,
            prof.address_line2,
            p_dist.name if p_dist else prof.district_name_other,
            p_state.name if p_state else None,
        ]
        addr_str = ", ".join(p for p in addr_parts if p)
        if prof.pincode:
            addr_str = f"{addr_str} - PIN {prof.pincode}"
        facts["address"] = {
            "full_address": addr_str,
            "state": p_state.name if p_state else None,
            "district": p_dist.name if p_dist else prof.district_name_other,
            "pincode": prof.pincode,
        }
        facts["bank"] = {
            "account_holder": prof.bank_account_holder or prof.full_name,
            "bank_name": prof.bank_name or "Not saved yet",
            "ifsc": prof.bank_ifsc or "Not saved yet",
            "account_masked": prof.bank_account_masked or "Not saved yet",
        }

        doc_rows = (
            await db.execute(select(OTRDocument).where(OTRDocument.student_id == prof.id).order_by(OTRDocument.created_at.desc()))
        ).scalars().all()
        facts["documents"] = [
            {
                "category": d.doc_category,
                "file_name": d.file_name,
                "status": d.verification_status,
            }
            for d in doc_rows
        ]

        app_rows = (
            await db.execute(
                select(Application)
                .where(Application.student_id == prof.id, Application.is_deleted == False)  # noqa: E712
                .order_by(Application.created_at.desc())
            )
        ).scalars().all()
        app_list = []
        for app in app_rows:
            crs = courses.get(app.course_id)
            strm = streams.get(app.stream_id)
            sub_rows = (
                await db.execute(
                    select(MasterSubject.name, MasterSubject.code)
                    .join(ApplicationSubject, ApplicationSubject.subject_id == MasterSubject.id)
                    .where(ApplicationSubject.application_id == app.id)
                )
            ).all()
            app_list.append(
                {
                    "application_no": app.application_no,
                    "course_code": crs.code if crs else str(app.course_id),
                    "course_name": crs.name if crs else "Course",
                    "stream_code": strm.code if strm else str(app.stream_id),
                    "status": app.status,
                    "enrollment_no": app.enrollment_no,
                    "total_fee": float(app.total_fee),
                    "is_fee_exempt": app.is_fee_exempt,
                    "subjects": [f"{s_name} ({s_code})" for s_name, s_code in sub_rows],
                    "submitted_at": app.submitted_at.strftime("%d %b %Y") if app.submitted_at else "Submitted",
                    "review_remarks": app.review_remarks,
                }
            )
        facts["applications"] = app_list

    if facts["effective_dob"] is not None:
        facts["age_years"] = calculate_age_years(facts["effective_dob"])

    # Gather Open Course / Stream Schedules grouped by Course
    now = datetime.now(timezone.utc)
    sched_rows = (
        await db.execute(
            select(FormSchedule, MasterCourse, MasterStream)
            .join(MasterCourse, FormSchedule.course_id == MasterCourse.id)
            .join(MasterStream, FormSchedule.stream_id == MasterStream.id)
            .where(
                FormSchedule.is_active == True,  # noqa: E712
                FormSchedule.is_deleted == False,  # noqa: E712
                MasterCourse.is_active == True,  # noqa: E712
                MasterCourse.is_deleted == False,  # noqa: E712
                MasterStream.is_active == True,  # noqa: E712
                MasterStream.is_deleted == False,  # noqa: E712
            )
        )
    ).all()

    open_by_course: dict[int, dict[str, Any]] = {}
    for sch, crs, strm in sched_rows:
        od = sch.open_date if sch.open_date.tzinfo else sch.open_date.replace(tzinfo=timezone.utc)
        cd = sch.close_date if sch.close_date.tzinfo else sch.close_date.replace(tzinfo=timezone.utc)
        if od <= now <= cd:
            bucket = open_by_course.setdefault(
                crs.id,
                {
                    "course_id": crs.id,
                    "course_code": crs.code,
                    "course_name": crs.name,
                    "min_age": COURSE_MIN_AGE.get(crs.code, 14),
                    "base_fee": float(crs.base_fee),
                    "theory_fee": float(crs.theory_subject_fee),
                    "practical_fee": float(crs.practical_subject_fee),
                    "open_streams": [],
                },
            )
            bucket["open_streams"].append(
                {
                    "stream_code": strm.code,
                    "stream_label": strm.label,
                    "close_date_display": cd.strftime("%d %b %Y, %I:%M %p"),
                }
            )
    facts["open_courses"] = list(open_by_course.values())

    doc_req_rows = (
        await db.execute(
            select(CourseDocumentRequirement, MasterCourse)
            .join(MasterCourse, CourseDocumentRequirement.course_id == MasterCourse.id)
            .where(
                CourseDocumentRequirement.is_active == True,  # noqa: E712
                CourseDocumentRequirement.is_deleted == False,  # noqa: E712
                MasterCourse.is_active == True,  # noqa: E712
                MasterCourse.is_deleted == False,  # noqa: E712
            )
            .order_by(CourseDocumentRequirement.course_id.asc(), CourseDocumentRequirement.is_mandatory.desc())
        )
    ).all()
    facts["course_doc_requirements"] = [
        {
            "course_id": crs.id,
            "course_code": crs.code,
            "course_name": crs.name,
            "doc_category": req.doc_category,
            "doc_label": req.doc_label,
            "eligibility_rule_text": req.eligibility_rule_text,
            "accepted_qualifications": list(req.accepted_qualifications or []),
            "is_mandatory": bool(req.is_mandatory),
            "allowed_formats": req.allowed_formats,
            "max_size_mb": req.max_size_mb,
        }
        for req, crs in doc_req_rows
    ]

    # Concise human-readable context note for LLM prompts & telemetry
    note_parts: list[str] = []
    if prof:
        note_parts.append(
            f"Student: {prof.full_name} (OTR: {prof.otr_number}), Domicile: {facts['profile']['domicile_label']}, "
            f"Gender: {facts['profile']['gender']}, DOB: {facts['profile']['dob_display']}"
        )
        if facts["address"]:
            note_parts.append(f"Address: {facts['address']['full_address']}")
        note_parts.append(f"Saved Documents: {len(facts['documents'])}, Submitted Forms: {len(facts['applications'])}")
    else:
        note_parts.append(f"Logged-in Student: {user_name or email_val} (OTR not saved yet)")
    if facts["open_courses"]:
        course_labels = [
            f"{c['course_name']} ({', '.join('Stream ' + s['stream_code'] for s in c['open_streams'])})"
            for c in facts["open_courses"]
        ]
        note_parts.append("Open Courses Right Now: " + " | ".join(course_labels))
    if facts["course_doc_requirements"]:
        req_labels = [
            f"{r['course_code']}: {r['doc_label']} ({'Mandatory' if r['is_mandatory'] else 'Optional'} - {r['eligibility_rule_text']})"
            for r in facts["course_doc_requirements"]
        ]
        note_parts.append("Course Document Requirements: " + " ; ".join(req_labels))

    return {
        "profile_id": prof.id if prof else None,
        "facts": facts,
        "live_context_note": " | ".join(note_parts),
    }


def _wants(q: str, keywords: tuple[str, ...]) -> bool:
    return any(re.search(rf"(?:^|\W){re.escape(k)}(?:$|\W)", q) if len(k) <= 4 else (k in q) for k in keywords)


def try_direct_friendly_student_reply(
    *,
    query: str,
    facts: dict[str, Any],
) -> dict[str, Any] | None:
    """
    Answer personal student questions (profile, address, bank, docs, forms, DOB + open courses,
    personal fee applicability) in simple, friendly language grounded strictly in DB facts.
    Returns None for general policy questions so Vector RAG / LLM handles them.
    """
    q = (query or "").strip().lower()
    first_name = (facts.get("user_name") or "Student").split()[0]

    # 1. Greeting
    if re.fullmatch(r"(?:hi|hello|hey|namaste|hii+|good morning|good afternoon|good evening|help|start)[!.\s]*", q):
        status_line = (
            f"Your OTR ID is **{facts['otr_number']}** and you have **{len(facts['applications'])}** submitted application(s)."
            if facts["has_otr"]
            else "You haven't completed your OTR registration yet—I can guide you step by step!"
        )
        return {
            "intent": "GREETING",
            "answer": (
                f"Namaste {first_name}! I am your **Student Admission Assistant**.\n\n"
                f"{status_line}\n\n"
                "You can ask me in simple words:\n"
                "- **\"Show my profile & OTR details\"**\n"
                "- **\"What is my saved address and bank details?\"**\n"
                "- **\"Show my submitted forms and enrollment status\"**\n"
                "- **\"My DOB is 15/06/2009, which courses are open for me?\"**\n"
                "- **\"How much fee do I need to pay?\"**"
            ),
            "quick_replies": [
                "Show my profile & OTR details",
                "What is my saved address?",
                "Show my submitted forms & status",
                "Which courses are open for me right now?",
            ],
        }

    # 2. DOB mentioned OR asking about "open courses / eligible courses / courses for me / streams open"
    has_dob_in_msg = facts.get("query_dob") is not None
    asks_open_courses = _wants(
        q,
        (
            "open course",
            "open courses",
            "available course",
            "courses for me",
            "course for me",
            "which course",
            "list of open",
            "open stream",
            "open streams",
            "streams are open",
            "apply for",
            "eligible for which",
            "my dob",
            "date of birth",
        ),
    )
    if has_dob_in_msg or asks_open_courses:
        open_courses = facts.get("open_courses") or []
        eff_dob: date | None = facts.get("effective_dob")
        age = facts.get("age_years")
        is_free = facts.get("is_rajasthan_female", False)

        lines: list[str] = []
        if eff_dob is not None and age is not None:
            dob_src = "entered" if has_dob_in_msg else "saved in your profile"
            lines.append(
                f"Based on the Date of Birth {dob_src} (**{eff_dob.strftime('%d %b %Y')}**), your age is **{age} years** (for Session {get_settings().ACADEMIC_YEAR})."
            )
        else:
            lines.append(f"Here are all courses currently open for Session **{get_settings().ACADEMIC_YEAR}**:")

        if not open_courses:
            lines.append("\nNo course admission windows are currently open right now. Please check Notifications for upcoming dates.")
        else:
            eligible_count = 0
            lines.append("")
            for crs in open_courses:
                min_age = crs["min_age"]
                eligible = True if age is None else (age >= min_age)
                if eligible:
                    eligible_count += 1
                badge = "✅ Eligible for you" if (age is not None and eligible) else (f"⚠️ Requires minimum age {min_age}+ yrs" if age is not None else "✅ Open Now")
                stream_names = ", ".join(
                    f"Stream {s['stream_code']} (closes {s['close_date_display']})" for s in crs["open_streams"]
                )
                fee_note = (
                    "**₹0 (100% Free for Rajasthan Female)**"
                    if is_free
                    else f"Base Fee ₹{int(crs['base_fee'])} + ₹{int(crs['theory_fee'])}/Theory, ₹{int(crs['practical_fee'])}/Practical"
                )
                lines.append(f"**{eligible_count if eligible else '-'}. {crs['course_name']} ({crs['course_code']})** — {badge}")
                lines.append(f"   - **Open Streams:** {stream_names}")
                lines.append(f"   - **Fee:** {fee_note}")

            if eff_dob is None:
                lines.append("\nTip: Type your Date of Birth (for example: `My DOB is 15/06/2009`) and I will check which courses match your age.")

        return {
            "intent": "OPEN_COURSES_DOB",
            "answer": "\n".join(lines),
            "quick_replies": [
                "How much total fee will I pay?",
                "Show my profile & OTR details",
                "Which documents do I need?",
            ],
        }

    # 2.5 Real Student Academic Counselor ("i am 10th passed what next", "best course for me", "required documents")
    asks_counselor_path = _wants(
        q,
        (
            "10th passed",
            "10th pass",
            "passed 10th",
            "after 10th",
            "what i doing next",
            "what should i do",
            "what next",
            "best course",
            "recommend",
            "career",
            "which course is best",
            "12th passed",
            "12th pass",
            "8th passed",
            "9th passed",
            "10th failed",
            "11th passed",
            "12th failed",
            "eligible for 10th",
            "eligible for 12th",
        ),
    )
    asks_required_docs = _wants(
        q,
        (
            "required document",
            "required doc",
            "supporting document",
            "which document",
            "what document",
            "documents needed",
            "document needed",
            "marksheet",
            "mandatory doc",
        ),
    )
    if asks_counselor_path or asks_required_docs:
        open_courses = facts.get("open_courses") or []
        doc_reqs = facts.get("course_doc_requirements") or []
        is_free = facts.get("is_rajasthan_female", False)
        age = facts.get("age_years")
        has_otr = facts.get("has_otr", False)
        p = facts.get("profile")

        if asks_required_docs and not asks_counselor_path:
            lines = [f"Hi **{first_name}**, here are the **Supporting Documents Required per Course Level** (set by Admin):\n"]
            grouped: dict[str, list[dict[str, Any]]] = {}
            for r in doc_reqs:
                grouped.setdefault(f"{r['course_name']} ({r['course_code']})", []).append(r)
            if grouped:
                for cname, items in grouped.items():
                    lines.append(f"**{cname}:**")
                    for it in items:
                        tag = "Mandatory" if it["is_mandatory"] else "Optional"
                        lines.append(
                            f"- **{it['doc_label']}** (**{tag}**) — {it['eligibility_rule_text']} *(Format: {it['allowed_formats']}, Max {it['max_size_mb']} MB)*"
                        )
            else:
                lines.append("- Valid Government Photo ID + Previous Class Marksheet (upload once in OTR / Documents Tab).")
            lines.append(
                "\nTip: Upload these once in **My OTR Details / Documents**, and they automatically attach to every course application!"
            )
            return {
                "intent": "REQUIRED_DOCUMENTS",
                "answer": "\n".join(lines),
                "quick_replies": [
                    "I am 10th passed, what should I do next?",
                    "Which is the best course for me?",
                    "How much fee do I need to pay?",
                ],
            }

        # Counselor guidance tailored to what the student said + live DB courses + doc reqs
        reqs_by_code: dict[str, list[dict[str, Any]]] = {}
        for r in doc_reqs:
            reqs_by_code.setdefault(r["course_code"], []).append(r)

        def _req_summary(code: str) -> str:
            items = [r for r in reqs_by_code.get(code, []) if r["is_mandatory"]]
            if not items:
                return "Photo ID + previous qualification proof"
            return "; ".join(f"{it['doc_label']} ({it['eligibility_rule_text']})" for it in items)

        lines = [f"Namaste **{p['full_name'] if p else first_name}**! Let me guide you step-by-step like your personal admission counselor:\n"]

        if any(k in q for k in ("10th pass", "passed 10th", "after 10th", "11th passed", "12th fail")):
            lines.append("Since you have **passed Class 10th** (or completed 11th / looking to complete 12th), here are your **best next paths right now**:\n")
            lines.append(
                f"1. **Senior Secondary (Class 12th — `SRSEC-12`)** *(Most Popular)*\n"
                f"   - Best if you want to continue school education for College / Govt Jobs / Competitive Exams.\n"
                f"   - **Required Supporting Document:** {_req_summary('SRSEC-12')}."
            )
            lines.append(
                f"2. **Diploma in Applied AI & Data Systems (`DIP-AI`)** *(Skill & Career Track)*\n"
                f"   - Best if you want practical coding, AI, and job-ready digital skills alongside or after 10th.\n"
                f"   - **Required Supporting Document:** {_req_summary('DIP-AI')}."
            )
        elif any(k in q for k in ("8th pass", "9th pass", "10th fail")):
            lines.append("Based on your qualification (**8th / 9th Passed or 10th Failed**), you are directly eligible for:\n")
            lines.append(
                f"1. **Secondary (Class 10th — `SEC-10`)**\n"
                f"   - Complete your 10th Board certificate smoothly through flexible streams.\n"
                f"   - **Required Supporting Document:** {_req_summary('SEC-10')}."
            )
        else:
            lines.append("Here are the **Best Course Options for You** based on currently open admission windows" + (f" and your age (**{age} yrs**)" if age is not None else "") + ":\n")
            for crs in open_courses:
                code = crs["course_code"]
                eligible_age = True if age is None else age >= crs["min_age"]
                status_icon = "✅ **Great Fit**" if eligible_age else f"⏳ Needs Age {crs['min_age']}+"
                fee_txt = "**₹0.00 (Free for Rajasthan Female)**" if is_free else f"Base ₹{int(crs['base_fee'])} + Subject fees"
                streams_txt = ", ".join(f"Stream {s['stream_code']}" for s in crs["open_streams"])
                lines.append(
                    f"- **{crs['course_name']} ({code})** — {status_icon}\n"
                    f"  - Open in: {streams_txt} | Fee: {fee_txt}\n"
                    f"  - Required Doc: {_req_summary(code)}"
                )

        if has_otr:
            lines.append(
                f"\nSince your **OTR (`{p['otr_number']}`)** is ready, click **Apply with AI** in the left menu and say **\"Apply for 12th\"** or **\"Apply for Diploma\"**—I will fill your form automatically!"
            )
        else:
            lines.append(
                "\n**Your Next Step:** Complete your **One-Time Registration (OTR)** once (takes 2 minutes using Quick Auto-Fill), upload your marksheet, and then use **Apply with AI** to submit your form!"
            )

        return {
            "intent": "CAREER_COUNSELOR",
            "answer": "\n".join(lines),
            "quick_replies": [
                "What documents are required for 12th?",
                "How much fee do I need to pay?",
                "Which streams are open right now?",
            ],
        }

    # 3. Submitted Applications / Forms / Enrollment Status
    if _wants(q, ("my form", "my forms", "my application", "my applications", "application status", "enrollment", "enr-", "draft", "submitted form")):
        apps = facts.get("applications") or []
        draft = facts.get("draft")
        if not apps and not draft:
            return {
                "intent": "MY_APPLICATIONS",
                "answer": (
                    f"Hi {first_name}, you have **no submitted applications yet**.\n\n"
                    "To submit a form:\n"
                    "1. Complete Steps 1 to 5 in your Student Portal.\n"
                    "2. Pick your Course & Subjects in Step 4 and click **Submit Application**."
                ),
                "quick_replies": ["Which courses are open for me?", "Show my profile & OTR details"],
            }
        lines = [f"Hi {first_name}, here is your **Application & Enrollment Status**:\n"]
        for idx, app in enumerate(apps, 1):
            fee_txt = "₹0 (Free - Rajasthan Female)" if app["is_fee_exempt"] else f"₹{int(app['total_fee'])}"
            status_friendly = {
                "UNDER_REVIEW": "Under Verification (Pending Operator Approval)",
                "APPROVED": "Approved",
                "REJECTED": "Rejected (Needs Correction)",
            }.get(app["status"], app["status"])
            lines.append(f"**{idx}. {app['application_no']} — {app['course_name']} (Stream {app['stream_code']})**")
            lines.append(f"   - **Status:** {status_friendly}")
            lines.append(f"   - **Enrollment No:** {app['enrollment_no'] or 'Will be issued after approval'}")
            lines.append(f"   - **Fee:** {fee_txt} · **Submitted:** {app['submitted_at']}")
            if app["subjects"]:
                lines.append(f"   - **Subjects:** {', '.join(app['subjects'])}")
            if app["review_remarks"]:
                lines.append(f"   - **Remarks:** {app['review_remarks']}")
        if draft and not apps:
            lines.append(
                f"You also have a **saved form draft** that is **{draft['completion_percent']}% complete** (currently on the **{draft['current_tab']}** step)."
            )
        return {
            "intent": "MY_APPLICATIONS",
            "answer": "\n".join(lines),
            "quick_replies": ["Show my uploaded documents", "What is my address?"],
        }

    # 4. Uploaded Documents
    if _wants(q, ("my document", "my documents", "uploaded doc", "saved doc", "what document", "which document")):
        docs = facts.get("documents") or []
        if not docs:
            return {
                "intent": "MY_DOCUMENTS",
                "answer": (
                    f"Hi {first_name}, you have **no saved documents** linked to your OTR yet.\n\n"
                    "When you upload your Passport Photo and ID proof (Jan Aadhaar for Rajasthan, or PAN / Aadhaar / Driving License for Out-of-Rajasthan), they are saved in your **Documents Tab** so you can reuse them for every future form!"
                ),
                "quick_replies": ["Show my profile & OTR details", "Which courses are open for me?"],
            }
        lines = [f"Hi {first_name}, here are your **Saved Verification Documents ({len(docs)})**:\n"]
        for d in docs:
            lines.append(f"- **{d['category']}**: {d['file_name']} — Status: **{d['status']}**")
        lines.append("\nYou do not need to re-upload these files for future courses or streams.")
        return {
            "intent": "MY_DOCUMENTS",
            "answer": "\n".join(lines),
            "quick_replies": ["Show my submitted forms & status", "Show my profile & OTR details"],
        }

    # 5. Address / Bank / Profile / OTR / Personal Information
    asks_address = _wants(q, ("my address", "address", "district", "pincode", "state", "where do i live"))
    asks_bank = _wants(q, ("my bank", "bank", "ifsc", "account"))
    asks_profile = _wants(
        q,
        (
            "my profile",
            "my detail",
            "my details",
            "my info",
            "my information",
            "my otr",
            "otr number",
            "otr id",
            "who am i",
            "my name",
            "my father",
            "my mother",
            "my phone",
            "my mobile",
            "my email",
            "my age",
            "personal details",
        ),
    )
    if asks_address or asks_bank or asks_profile:
        p = facts.get("profile")
        addr = facts.get("address")
        bank = facts.get("bank")
        draft = facts.get("draft")

        if not p:
            if draft:
                draft_lines = [
                    f"Hi **{draft.get('full_name') or first_name}**, your final OTR number is **not submitted yet**, but I found your **saved draft ({draft['completion_percent']}% complete)**:\n"
                ]
                if asks_profile or (not asks_address and not asks_bank):
                    draft_lines.append(f"- **Name:** {draft.get('full_name') or first_name} · **DOB:** {draft.get('dob') or 'Not set'}")
                    if draft.get("father_name") or draft.get("mother_name"):
                        draft_lines.append(f"- **Father / Mother:** {draft.get('father_name') or 'Not set'} / {draft.get('mother_name') or 'Not set'}")
                    if draft.get("domicile_label") or draft.get("gender"):
                        draft_lines.append(f"- **Domicile & Gender:** {draft.get('domicile_label') or 'Not set'} · {draft.get('gender') or 'Not set'}")
                    if draft.get("mobile"):
                        draft_lines.append(f"- **Mobile / Email:** {draft['mobile']} / {facts.get('email')}")
                if (asks_address or asks_profile) and draft.get("address"):
                    draft_lines.append(f"- **Saved Draft Address:** {draft['address']}")
                if (asks_bank or asks_profile) and draft.get("bank_name"):
                    draft_lines.append(
                        f"- **Saved Draft Bank:** {draft['bank_name']} (IFSC: {draft.get('bank_ifsc') or 'N/A'}, Account: {draft.get('bank_account_masked') or 'Saved'})"
                    )
                draft_lines.append(
                    f"\nYou are currently on the **{draft['current_tab']}** step. Click **Back to Form** to finish and get your permanent OTR ID!"
                )
                return {
                    "intent": "MY_PROFILE",
                    "answer": "\n".join(draft_lines),
                    "quick_replies": ["Which courses are open for me?", "Am I eligible for Rs 0 free admission?"],
                }

            return {
                "intent": "MY_PROFILE",
                "answer": (
                    f"Hi {first_name} ({facts.get('email')}), your **OTR profile is not saved yet**.\n\n"
                    "Click **Back to Form**, fill Step 1 (Personal Details), Step 2 (Address), and Step 3 (Bank), and save to get your permanent OTR ID!"
                ),
                "quick_replies": ["Which courses are open for me?", "How does OTR work?"],
            }

        lines = [f"Hi **{p['full_name']}**, here is your saved information from your OTR (**{p['otr_number']}**):\n"]
        if asks_profile or (not asks_address and not asks_bank):
            kyc_txt = "Verified" if p["is_kyc_verified"] else "Pending Verification"
            lines.extend(
                [
                    f"- **OTR Number:** {p['otr_number']} ({kyc_txt})",
                    f"- **Name:** {p['full_name']} · **DOB:** {p['dob_display']} ({facts.get('age_years')} yrs)",
                    f"- **Father / Mother:** {p['father_name']} / {p['mother_name']}",
                    f"- **Domicile & Gender:** {p['domicile_label']} · {p['gender']} ({p['category']})",
                    f"- **ID Proof:** {p['id_summary']}",
                    f"- **Mobile / Email:** {p['mobile']} / {p['email']}",
                ]
            )
        if asks_address or asks_profile:
            lines.append(f"- **Saved Address:** {addr['full_address']}")
        if asks_bank or asks_profile:
            lines.append(
                f"- **Bank Account:** {bank['bank_name']} (IFSC: {bank['ifsc']}, Account: {bank['account_masked']})"
            )

        lines.append("\nNeed to update anything? You can edit any box directly in Step 1, 2, or 3 and click Save—your OTR number stays the same.")
        return {
            "intent": "MY_PROFILE",
            "answer": "\n".join(lines),
            "quick_replies": ["Show my submitted forms & status", "Show my uploaded documents", "Which courses are open for me?"],
        }

    # 6. Personal Fee check ("am i eligible for free fee", "how much fee for me", "my fees")
    if _wants(q, ("my fee", "my fees", "for me", "am i eligible", "free for me", "do i pay", "how much fee", "rajasthan female", "out of rajasthan female")):
        p = facts.get("profile")
        is_free = facts.get("is_rajasthan_female", False)
        open_courses = facts.get("open_courses") or []
        who = f"{p['domicile_label']} {p['gender']}" if p else "your account"

        if "out of rajasthan" in q or "out-of-rajasthan" in q:
            rule_line = "**No** — Out-of-Rajasthan female students are **not eligible** for the ₹0 free fee. Only **Rajasthan domicile female** students get 100% free admission."
        elif is_free:
            rule_line = f"**Yes! Good news {first_name}!** Because your profile is **Rajasthan Female**, your admission fee is **₹0.00 (100% Free)** across all courses, streams, and subjects!"
        elif p:
            rule_line = f"Based on your profile (**{who}**), the ₹0 free rule applies only to **Rajasthan domicile female** students, so regular course & subject fees apply."
        else:
            rule_line = "**Rajasthan domicile female** students pay **₹0.00 (100% Free)** across all courses and streams. Male students and Out-of-Rajasthan female students pay the Course Base Fee plus selected Theory & Practical subject fees."

        lines = [rule_line, ""]
        if open_courses and not is_free:
            lines.append("**Current Course Fee Structure:**")
            for crs in open_courses:
                lines.append(
                    f"- **{crs['course_name']} ({crs['course_code']})**: Base ₹{int(crs['base_fee'])} + ₹{int(crs['theory_fee'])} per Theory subject + ₹{int(crs['practical_fee'])} per Practical subject"
                )
        return {
            "intent": "FEE_POLICY",
            "answer": "\n".join(lines),
            "quick_replies": ["Which courses are open for me?", "Show my profile & OTR details"],
        }

    return None


async def run_apply_with_ai_assist(
    db: AsyncSession,
    *,
    user_id: str,
    user_role: str,
    user_email: str,
    query: str,
    selected_course_id: int | None = None,
    selected_stream_id: int | None = None,
    selected_subject_ids: list[int] | None = None,
    consent_checked: bool = False,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """
    Conversational Course Application Wizard ('Apply with AI') for OTR-registered students:
    - Enforces active OTR registration & loads saved profile + reusable documents + last draft.
    - Suggests eligible open courses/streams based on DOB & current FormSchedules.
    - Applies conversational Course / Stream / Subject selections & runs full validation + FeeEngine.
    - Answers any rule/validation/policy questions seamlessly inline via Agentic RAG without losing state.
    """
    from app.agents.rag_agent import run_agentic_rag_workflow

    ctx = await build_student_live_context(
        db,
        user_id=user_id,
        user_role=user_role,
        user_email=user_email,
        query=query,
        history=history,
    )
    facts = ctx["facts"]
    if not facts["has_otr"] or not ctx["profile_id"]:
        return {
            "status": "OTR_REQUIRED",
            "answer": (
                "Complete your **One-Time Registration (OTR)** first to unlock **Apply with AI**. "
                "Once your OTR ID is generated, I will auto-load your photo, documents, and guide you to apply for any course."
            ),
            "suggested_courses": [],
            "state_patch": None,
            "validation": {"is_ready": False, "checks": [], "missing": ["Complete Master OTR Profile"]},
            "fee_preview": None,
            "quick_replies": ["How does OTR work?"],
        }

    prof = (
        await db.execute(select(StudentProfile).where(StudentProfile.id == ctx["profile_id"]))
    ).scalar_one()
    gender = (await db.execute(select(MasterGender).where(MasterGender.id == prof.gender_id))).scalar_one()
    draft_obj = (
        await db.execute(select(StudentFormDraft).where(StudentFormDraft.user_id == user_id))
    ).scalar_one_or_none()

    all_courses = (
        await db.execute(
            select(MasterCourse)
            .where(MasterCourse.is_active == True, MasterCourse.is_deleted == False)  # noqa: E712
            .order_by(MasterCourse.id.asc())
        )
    ).scalars().all()
    all_streams = (
        await db.execute(
            select(MasterStream)
            .where(MasterStream.is_active == True, MasterStream.is_deleted == False)  # noqa: E712
            .order_by(MasterStream.id.asc())
        )
    ).scalars().all()
    all_subjects = (
        await db.execute(
            select(MasterSubject)
            .where(MasterSubject.is_active == True, MasterSubject.is_deleted == False)  # noqa: E712
            .order_by(MasterSubject.id.asc())
        )
    ).scalars().all()
    sched_rows = (
        await db.execute(
            select(FormSchedule).where(FormSchedule.is_active == True, FormSchedule.is_deleted == False)  # noqa: E712
        )
    ).scalars().all()

    existing_apps = (
        await db.execute(
            select(Application).where(
                Application.student_id == prof.id,
                Application.is_deleted == False,  # noqa: E712
            )
        )
    ).scalars().all()
    applied_pairs = {(a.course_id, a.stream_id): a.application_no for a in existing_apps}

    now = datetime.now(timezone.utc)
    open_windows: dict[tuple[int, int], FormSchedule] = {}
    for sch in sched_rows:
        od = sch.open_date if sch.open_date.tzinfo else sch.open_date.replace(tzinfo=timezone.utc)
        cd = sch.close_date if sch.close_date.tzinfo else sch.close_date.replace(tzinfo=timezone.utc)
        if od <= now <= cd:
            open_windows[(sch.course_id, sch.stream_id)] = sch

    age = facts.get("age_years")
    is_free = facts.get("is_rajasthan_female", False)
    course_by_id = {c.id: c for c in all_courses}
    stream_by_id = {s.id: s for s in all_streams}
    subs_by_course: dict[int, list[MasterSubject]] = {}
    for sub in all_subjects:
        subs_by_course.setdefault(sub.course_id, []).append(sub)

    suggested_courses: list[dict[str, Any]] = []
    for c in all_courses:
        open_strms = [s for s in all_streams if (c.id, s.id) in open_windows]
        min_age = COURSE_MIN_AGE.get(c.code, 14)
        age_ok = True if age is None else age >= min_age
        suggested_courses.append(
            {
                "course_id": c.id,
                "course_code": c.code,
                "course_name": c.name,
                "min_age": min_age,
                "eligible_by_age": age_ok,
                "base_fee": float(c.base_fee),
                "theory_fee": float(c.theory_subject_fee),
                "practical_fee": float(c.practical_subject_fee),
                "is_free_for_student": is_free,
                "open_streams": [
                    {
                        "stream_id": s.id,
                        "stream_code": s.code,
                        "stream_label": s.label,
                        "already_applied_no": applied_pairs.get((c.id, s.id)),
                        "close_date": (
                            open_windows[(c.id, s.id)].close_date.strftime("%d %b %Y")
                        ),
                    }
                    for s in open_strms
                ],
            }
        )

    # Start from incoming UI state or resume last filled draft values
    resumed_from_draft = False
    eff_course_id = selected_course_id
    eff_stream_id = selected_stream_id
    eff_subject_ids = list(selected_subject_ids or [])
    clean_q = (query or "").strip()
    q_low = clean_q.lower()
    is_initial_query = not q_low or q_low in ("__init__", "start", "init", "continue", "continue my last form")

    if eff_course_id is None and draft_obj and draft_obj.selected_course_id in course_by_id:
        eff_course_id = draft_obj.selected_course_id
        resumed_from_draft = True
    if eff_stream_id is None and draft_obj and draft_obj.selected_stream_id in stream_by_id:
        eff_stream_id = draft_obj.selected_stream_id
        resumed_from_draft = True
    if not eff_subject_ids and draft_obj and draft_obj.selected_subject_ids:
        eff_subject_ids = [int(x) for x in draft_obj.selected_subject_ids]
        resumed_from_draft = True

    if eff_course_id not in course_by_id and all_courses:
        recommended = next(
            (
                course
                for course in all_courses
                if (age is None or age >= COURSE_MIN_AGE.get(course.code, 14))
                and any(
                    (course.id, stream.id) in open_windows and not applied_pairs.get((course.id, stream.id))
                    for stream in all_streams
                )
            ),
            None,
        )
        eff_course_id = (recommended or all_courses[0]).id

    if eff_stream_id not in stream_by_id and all_streams:
        eff_stream_id = all_streams[0].id
    if is_initial_query and eff_course_id:
        open_streams_for_course = [
            stream
            for stream in all_streams
            if (eff_course_id, stream.id) in open_windows and not applied_pairs.get((eff_course_id, stream.id))
        ]
        if not open_streams_for_course:
            open_streams_for_course = [
                stream for stream in all_streams if (eff_course_id, stream.id) in open_windows
            ]
        if open_streams_for_course and (
            eff_stream_id is None or (eff_course_id, eff_stream_id) not in open_windows
        ):
            eff_stream_id = open_streams_for_course[0].id

    valid_sub_ids_for_course = {s.id for s in subs_by_course.get(eff_course_id or -1, [])}
    eff_subject_ids = [sid for sid in eff_subject_ids if sid in valid_sub_ids_for_course]
    if not eff_subject_ids and eff_course_id in subs_by_course:
        eff_subject_ids = [s.id for s in subs_by_course[eff_course_id][:2]]

    action_notes: list[str] = []
    handled_command = False

    # Parse Course selection commands (only when query asks to pick/apply/choose or matches course name directly)
    wants_form_change = any(
        k in q_low
        for k in (
            "apply",
            "select",
            "choose",
            "pick",
            "switch",
            "change",
            "want",
            "add ",
            "remove ",
            "stream",
            "ode-",
            "sec-10",
            "srsec",
            "dip-ai",
            "10th",
            "12th",
            "diploma",
            "all subject",
            "continue",
            "validate",
            "check",
            "ready",
        )
    )
    asks_question = "?" in clean_q or any(
        q_low.startswith(w) for w in ("what", "why", "how", "when", "who", "where", "which", "is ", "am i", "can i", "do i", "explain", "tell me", "show my")
    )
    has_action_verb = any(
        k in q_low for k in ("apply", "select", "choose", "pick", "switch", "change", "want", "add ", "remove ", "validate", "check", "ready", "stream", "all subject")
    )

    if not clean_q or q_low in ("__init__", "start", "init", "continue", "continue my last form"):
        handled_command = True
    elif wants_form_change and (not asks_question or has_action_verb):
        for c in all_courses:
            aliases = [c.code.lower(), c.name.lower()]
            if "10" in c.code:
                aliases.extend(["10th", "class 10", "secondary"])
            if "12" in c.code:
                aliases.extend(["12th", "class 12", "senior secondary"])
            if "ai" in c.code.lower():
                aliases.extend(["diploma", "applied ai"])
            if any(al in q_low for al in aliases):
                if eff_course_id != c.id:
                    eff_course_id = c.id
                    eff_subject_ids = [s.id for s in subs_by_course.get(c.id, [])[:2]]
                    # Pick first open stream if current stream isn't open for this course
                    if (c.id, eff_stream_id) not in open_windows:
                        open_for_c = [s.id for s in all_streams if (c.id, s.id) in open_windows]
                        if open_for_c:
                            eff_stream_id = open_for_c[0]
                    action_notes.append(f"Selected course **{c.name} ({c.code})** and loaded default subjects.")
                handled_command = True
                break

        for s in all_streams:
            if f"stream {s.code.lower()}" in q_low or s.code.lower() in re.findall(r"[a-z0-9-]+", q_low):
                # Avoid matching single digit '1' unless explicitly 'stream 1'
                if len(s.code) == 1 and f"stream {s.code.lower()}" not in q_low:
                    continue
                eff_stream_id = s.id
                if (eff_course_id, s.id) in open_windows:
                    action_notes.append(f"Selected **Stream {s.code}** (Admission window is **Open**).")
                else:
                    action_notes.append(
                        f"Checked **Stream {s.code}** — note that its admission window is currently **CLOSED** for this course."
                    )
                handled_command = True
                break

        course_subs = subs_by_course.get(eff_course_id or -1, [])
        if "all subject" in q_low and course_subs:
            eff_subject_ids = [sub.id for sub in course_subs]
            action_notes.append(f"Selected all **{len(eff_subject_ids)} subjects** for this course.")
            handled_command = True
        else:
            matched_subs = [
                sub
                for sub in course_subs
                if sub.code.lower() in q_low or sub.name.lower() in q_low or any(len(w) >= 5 and w in q_low for w in sub.name.lower().split())
            ]
            if matched_subs:
                for sub in matched_subs:
                    if ("remove " in q_low or "unselect " in q_low) and sub.id in eff_subject_ids:
                        eff_subject_ids = [x for x in eff_subject_ids if x != sub.id]
                    elif sub.id not in eff_subject_ids:
                        eff_subject_ids.append(sub.id)
                action_notes.append(
                    "Updated subjects: " + ", ".join(s.name for s in course_subs if s.id in eff_subject_ids)
                )
                handled_command = True
            else:
                unavailable_subs = [
                    sub
                    for sub in all_subjects
                    if sub.course_id != eff_course_id
                    and (sub.name.lower() in q_low or sub.code.lower() in q_low)
                ]
                requested_course = course_by_id.get(eff_course_id or -1)
                if unavailable_subs and requested_course:
                    unavailable_names = sorted({sub.name for sub in unavailable_subs})
                    available_names = ", ".join(sub.name for sub in course_subs)
                    action_notes.append(
                        f"**{', '.join(unavailable_names)}** is not configured for **{requested_course.name}**. "
                        f"Available subjects: {available_names or 'No subjects configured'}."
                    )
                    handled_command = True

        if any(w in q_low for w in ("validate", "check", "ready", "verify")):
            handled_command = True

    # Run comprehensive validation rules for (eff_course_id, eff_stream_id, eff_subject_ids)
    chosen_course = course_by_id.get(eff_course_id) if eff_course_id else None
    chosen_stream = stream_by_id.get(eff_stream_id) if eff_stream_id else None
    chosen_subs = [s for s in subs_by_course.get(eff_course_id or -1, []) if s.id in set(eff_subject_ids)]

    docs_list = facts.get("documents") or []
    docs_count = len(docs_list)
    uploaded_cats = {(d.get("category") or "").strip().upper() for d in docs_list}
    has_photo = bool((prof.photo_storage_key or "").strip())
    min_age = COURSE_MIN_AGE.get(chosen_course.code, 14) if chosen_course else 14
    age_valid = True if age is None else age >= min_age
    window_sch = open_windows.get((eff_course_id, eff_stream_id)) if (eff_course_id and eff_stream_id) else None
    window_open = window_sch is not None
    dup_app_no = applied_pairs.get((eff_course_id, eff_stream_id)) if (eff_course_id and eff_stream_id) else None
    has_subjects = len(chosen_subs) >= 1

    # Course-level supporting document requirements configured in Admin
    course_doc_reqs = [
        r for r in (facts.get("course_doc_requirements") or [])
        if r.get("course_id") == eff_course_id
    ]
    mandatory_reqs = [r for r in course_doc_reqs if r.get("is_mandatory")]
    missing_mandatory_docs: list[str] = []
    for req in mandatory_reqs:
        cat_upper = (req.get("doc_category") or "").strip().upper()
        matched = cat_upper in uploaded_cats or (
            cat_upper.startswith("MARKSHEET") and ("MARKSHEET" in uploaded_cats or any(c.startswith("MARKSHEET") for c in uploaded_cats))
        )
        if not matched:
            missing_mandatory_docs.append(f"{req['doc_label']} ({req['eligibility_rule_text']})")
    doc_req_ok = len(missing_mandatory_docs) == 0
    if mandatory_reqs:
        doc_req_detail = (
            "All mandatory supporting documents uploaded"
            if doc_req_ok
            else "Missing: " + "; ".join(missing_mandatory_docs)
        )
    else:
        doc_req_detail = "No extra mandatory course marksheet configured"

    checks = [
        {"key": "otr", "label": f"OTR Verified ({prof.otr_number})", "ok": True, "detail": f"{prof.full_name} loaded"},
        {"key": "docs", "label": f"Photo & Saved Documents ({docs_count} file(s))", "ok": has_photo, "detail": "Photo & saved docs reused automatically" if has_photo else "Upload live passport photo in OTR Step 1"},
        {"key": "course_docs", "label": f"Course Supporting Document ({len(mandatory_reqs)} mandatory)", "ok": doc_req_ok, "detail": doc_req_detail},
        {"key": "age", "label": f"Age Eligibility ({age} yrs vs {min_age}+ yrs)", "ok": age_valid, "detail": f"Eligible for {chosen_course.code}" if age_valid else f"Requires {min_age}+ yrs"},
        {"key": "schedule", "label": "Course & Stream Open Window", "ok": window_open, "detail": f"Open until {window_sch.close_date.strftime('%d %b %Y')}" if window_open else "Selected stream window is closed right now"},
        {"key": "subjects", "label": f"Subjects Selected ({len(chosen_subs)})", "ok": has_subjects, "detail": ", ".join(s.code for s in chosen_subs) if has_subjects else "Pick at least 1 subject"},
        {"key": "duplicate", "label": "No Existing Application in Same Course & Stream", "ok": dup_app_no is None, "detail": f"Already submitted ({dup_app_no})" if dup_app_no else "Ready to submit new form"},
    ]
    missing = [c["label"] for c in checks if not c["ok"]]
    is_ready = all(c["ok"] for c in checks) and consent_checked

    fee_preview = None
    if chosen_course and chosen_subs:
        bd = calculate_application_fee(
            gender_code=gender.code,
            is_gender_fee_exempt=gender.is_fee_exempt,
            base_fee=Decimal(chosen_course.base_fee),
            theory_subject_fee=Decimal(chosen_course.theory_subject_fee),
            practical_subject_fee=Decimal(chosen_course.practical_subject_fee),
            subjects=[{"id": s.id, "code": s.code, "name": s.name, "subject_type": s.subject_type} for s in chosen_subs],
            domicile_type=prof.domicile_type,
            open_date=window_sch.open_date if window_sch else None,
            normal_close_date=getattr(window_sch, "normal_close_date", None) if window_sch else None,
            late_fee_start_date=getattr(window_sch, "late_fee_start_date", None) if window_sch else None,
            close_date=window_sch.close_date if window_sch else None,
            late_fee_type=getattr(window_sch, "late_fee_type", "FIXED") if window_sch else "FIXED",
            late_fee_amount=Decimal(getattr(window_sch, "late_fee_amount", 0) or 0) if window_sch else Decimal("0.00"),
            apply_late_fee_to_exempt=bool(getattr(window_sch, "apply_late_fee_to_exempt", False)) if window_sch else False,
        )
        fee_preview = {
            "is_exempt": bd.is_exempt,
            "exemption_reason": bd.exemption_reason,
            "base_fee": float(bd.base_fee),
            "theory_fee_total": float(bd.theory_fee_total),
            "practical_fee_total": float(bd.practical_fee_total),
            "late_fee": float(bd.late_fee),
            "fee_window_status": bd.fee_window_status,
            "grand_total": float(bd.grand_total),
        }

    # Build conversational response or delegate Q&A to RAG + chat service
    if not handled_command and clean_q:
        rag_res = await run_agentic_rag_workflow(
            db,
            user_id=user_id,
            user_role=user_role,
            query=clean_q,
            preferred_tier="AUTO",
            top_k=4,
            student_profile_id=ctx["profile_id"],
            live_context_note=ctx["live_context_note"],
            student_facts=facts,
            history=history,
        )
        answer_text = rag_res["answer"]
        quick_replies = rag_res.get("quick_replies") or [
            "Validate my application form",
            "Select all subjects for this course",
        ]
    else:
        first_name = prof.full_name.split()[0]
        avail_lines = []
        for sc in suggested_courses:
            if not sc["open_streams"]:
                continue
            open_names = ", ".join(
                f"Stream {os_['stream_code']}" + (" (Applied)" if os_["already_applied_no"] else "")
                for os_ in sc["open_streams"]
            )
            tag = "✅ Recommended" if sc["eligible_by_age"] else f"⚠️ Age {sc['min_age']}+"
            fee_lbl = "₹0 Free" if sc["is_free_for_student"] else f"Base ₹{int(sc['base_fee'])}"
            avail_lines.append(f"- **{sc['course_name']} ({sc['course_code']})** ({tag}, {fee_lbl}) — Open: {open_names}")

        resume_note = (
            f"I loaded your **last filled form progress** ({chosen_course.name} · Stream {chosen_stream.code}, {len(chosen_subs)} subject(s))."
            if (resumed_from_draft and chosen_course and chosen_stream and not action_notes)
            else ""
        )
        action_header = ("\n".join(action_notes) + "\n\n") if action_notes else ""
        fee_summary = (
            "**₹0.00 (100% Free - Rajasthan Female)**"
            if (fee_preview and fee_preview["is_exempt"])
            else (f"**₹{int(fee_preview['grand_total'])}**" if fee_preview else "Select subjects to calculate")
        )

        val_lines = [
            f"{'✅' if chk['ok'] else '❌'} **{chk['label']}**: {chk['detail']}"
            for chk in checks
        ]
        ready_hint = (
            "🎉 All rules & validations look good! Tick the Consent checkbox on the right and click **Confirm & Submit Application**."
            if not missing
            else f"⚠️ Please fix {len(missing)} item(s) highlighted above before submitting."
        )

        answer_parts = []
        if not clean_q or q_low in ("__init__", "start", "init"):
            answer_parts.append(
                f"Namaste **{prof.full_name}** (`{prof.otr_number}` · Age **{age} yrs**)! I've loaded your saved OTR profile and **{docs_count} reusable document(s)** (no re-upload needed)."
            )
            if resume_note:
                answer_parts.append(resume_note)
            if avail_lines:
                answer_parts.append("**Open Courses Available for You:**\n" + "\n".join(avail_lines))
        elif action_header:
            answer_parts.append(action_header.strip())

        if asks_question and has_action_verb:
            rag_res = await run_agentic_rag_workflow(
                db,
                user_id=user_id,
                user_role=user_role,
                query=clean_q,
                preferred_tier="AUTO",
                top_k=4,
                student_profile_id=ctx["profile_id"],
                live_context_note=ctx["live_context_note"],
                student_facts=facts,
                history=history,
            )
            if rag_res.get("answer"):
                answer_parts.append(rag_res["answer"])

        if chosen_course and chosen_stream:
            answer_parts.append(
                f"**Current Form Selection:** {chosen_course.name} · **Stream {chosen_stream.code}** · {len(chosen_subs)} subject(s) · Fee: {fee_summary}"
            )
        if course_doc_reqs:
            doc_bullets = "\n".join(
                f"- **{r['doc_label']}** ({'Mandatory' if r['is_mandatory'] else 'Optional'}): {r['eligibility_rule_text']}"
                for r in course_doc_reqs
            )
            answer_parts.append("**Supporting Document Rules for This Course:**\n" + doc_bullets)
        answer_parts.append("**Live Validation Status:**\n" + "\n".join(val_lines))
        answer_parts.append(ready_hint + "\n\nYou can also ask me any rule question here (e.g. fees, documents, stream rules) while filling your form!")
        answer_text = "\n\n".join(answer_parts)

        quick_replies = []
        for sc in suggested_courses[:3]:
            if sc["course_id"] != eff_course_id and sc["open_streams"]:
                quick_replies.append(f"Apply for {sc['course_code']}")
        if len(chosen_subs) < len(subs_by_course.get(eff_course_id or -1, [])):
            quick_replies.append("Select all subjects")
        quick_replies.append("What supporting documents are required?")
        quick_replies.append("Validate my form")
        quick_replies.append("Why is my fee this amount?")

    return {
        "status": "SUCCESS",
        "answer": answer_text,
        "suggested_courses": suggested_courses,
        "state_patch": {
            "course_id": eff_course_id,
            "stream_id": eff_stream_id,
            "subject_ids": eff_subject_ids,
        },
        "validation": {
            "is_ready": is_ready,
            "ready_without_consent": len(missing) == 0,
            "checks": checks,
            "missing": missing,
        },
        "fee_preview": fee_preview,
        "quick_replies": quick_replies[:5],
    }
