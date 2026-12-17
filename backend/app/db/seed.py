from __future__ import annotations

import base64
import hashlib
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import hash_password
from app.services.rag_engine import seed_rag_knowledge_base
from app.services.rbac_service import ensure_rbac_seeded
from app.services.rules_engine import seed_ai_flows_and_rules
from app.services.storage_service import build_storage_key, get_blob_path
from app.db.models import (
    Application,
    ApplicationSubject,
    CourseDocumentRequirement,
    DemoAccountEntry,
    FormSchedule,
    JanAadhaarConfig,
    LLMProviderConfig,
    MasterCourse,
    MasterDistrict,
    MasterGender,
    MasterState,
    MasterStream,
    MasterSubject,
    OTRDocument,
    PortalBrandingConfig,
    PortalNotification,
    RedisCacheConfig,
    SEOConfig,
    StudentProfile,
    User,
    WorkflowAuditEvent,
)

# 1x1 tiny PNG for valid lightweight sample student photos
_SAMPLE_PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X8cAAAAASUVORK5CYII="
)
_SAMPLE_PDF_BYTES = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"

RAJASTHAN_DISTRICTS = [
    ("AJM", "Ajmer"),
    ("ALW", "Alwar"),
    ("ANS", "Anupgarh"),
    ("BAL", "Balotra"),
    ("BNS", "Banswara"),
    ("BRN", "Baran"),
    ("BRM", "Barmer"),
    ("BPR", "Bharatpur"),
    ("BHL", "Bhilwara"),
    ("BKN", "Bikaner"),
    ("BND", "Bundi"),
    ("CHH", "Chittorgarh"),
    ("CHR", "Churu"),
    ("DSA", "Dausa"),
    ("DHG", "Deeg"),
    ("DLP", "Dholpur"),
    ("DDW", "Didwana-Kuchaman"),
    ("DNG", "Dungarpur"),
    ("GGC", "Gangapur City"),
    ("HNM", "Hanumangarh"),
    ("JPR", "Jaipur"),
    ("JSL", "Jaisalmer"),
    ("JLR", "Jalor"),
    ("JLW", "Jhalawar"),
    ("JJN", "Jhunjhunu"),
    ("JDH", "Jodhpur"),
    ("KRL", "Karauli"),
    ("KKR", "Kekri"),
    ("KOT", "Kota"),
    ("KTP", "Kotputli-Behror"),
    ("NGR", "Nagaur"),
    ("NMT", "Neem Ka Thana"),
    ("PLI", "Pali"),
    ("PHL", "Phalodi"),
    ("PRT", "Pratapgarh"),
    ("RJS", "Rajsamand"),
    ("SLB", "Salumbar"),
    ("SWM", "Sawai Madhopur"),
    ("SKR", "Sikar"),
    ("SRH", "Sirohi"),
    ("SGN", "Sri Ganganagar"),
    ("TNK", "Tonk"),
    ("UDP", "Udaipur"),
]

INDIAN_STATES = [
    ("RJ", "Rajasthan", True),
    ("DL", "Delhi", False),
    ("GJ", "Gujarat", False),
    ("HR", "Haryana", False),
    ("MP", "Madhya Pradesh", False),
    ("MH", "Maharashtra", False),
    ("PB", "Punjab", False),
    ("UP", "Uttar Pradesh", False),
    ("UK", "Uttarakhand", False),
    ("KA", "Karnataka", False),
]


COURSE_SUBJECT_CATALOGS: dict[str, list[tuple[str, str, str]]] = {
    "SEC-10": [
        ("201", "Hindi", "THEORY"),
        ("202", "English", "THEORY"),
        ("206", "Urdu", "THEORY"),
        ("209", "Sanskrit", "THEORY"),
        ("211", "Mathematics", "THEORY"),
        ("212", "Science and Technology", "BOTH"),
        ("213", "Social Science", "THEORY"),
        ("214", "Economics", "THEORY"),
        ("215", "Business Studies", "THEORY"),
        ("216", "Home Science", "BOTH"),
        ("222", "Psychology", "THEORY"),
        ("223", "Indian Culture and Heritage", "THEORY"),
        ("224", "Accountancy", "THEORY"),
        ("225", "Painting", "PRACTICAL"),
        ("229", "Data Entry Operations", "BOTH"),
    ],
    "SRSEC-12": [
        ("301", "Hindi", "THEORY"),
        ("302", "English", "THEORY"),
        ("306", "Urdu", "THEORY"),
        ("307", "Sanskrit", "THEORY"),
        ("311", "Mathematics", "THEORY"),
        ("312", "Physics", "BOTH"),
        ("313", "Chemistry", "BOTH"),
        ("314", "Biology", "BOTH"),
        ("315", "History", "THEORY"),
        ("316", "Geography", "THEORY"),
        ("317", "Political Science", "THEORY"),
        ("318", "Economics", "THEORY"),
        ("319", "Business Studies", "THEORY"),
        ("320", "Accountancy", "THEORY"),
        ("321", "Home Science", "BOTH"),
        ("322", "Psychology", "THEORY"),
        ("328", "Sociology", "THEORY"),
        ("330", "Computer Science", "BOTH"),
        ("332", "Painting", "PRACTICAL"),
        ("336", "Data Entry Operations", "BOTH"),
    ],
    "DIP-AI": [
        ("AI-101", "Foundations of Applied AI", "THEORY"),
        ("AI-102", "Python Programming and Data Engineering Lab", "PRACTICAL"),
        ("AI-103", "Mathematics and Statistics for AI", "THEORY"),
        ("AI-104", "Machine Learning and Data Analytics", "BOTH"),
        ("AI-105", "Database and Data Systems", "BOTH"),
        ("AI-106", "AI Ethics and Governance", "THEORY"),
    ],
}


async def seed_database(db: AsyncSession) -> None:
    """Idempotent seed for masters, AI configs, SEO, and demo learning accounts."""
    settings = get_settings()

    # 1. Users (student, operator, admin)
    existing_user = (await db.execute(select(User).limit(1))).scalar_one_or_none()
    if not existing_user:
        db.add_all(
            [
                User(
                    email="student@demo.org",
                    full_name="Aarav Sharma (Demo Student)",
                    password_hash=hash_password("Student@123"),
                    role="student",
                    is_active=True,
                ),
                User(
                    email="priya.student@demo.org",
                    full_name="Priya Verma (Demo Female Student)",
                    password_hash=hash_password("Student@123"),
                    role="student",
                    is_active=True,
                ),
                User(
                    email="operator@demo.org",
                    full_name="Vikram Singh (Demo Operator)",
                    password_hash=hash_password("Operator@123"),
                    role="operator",
                    is_active=True,
                ),
                User(
                    email="admin@demo.org",
                    full_name="Rohit Jain (Demo Admin)",
                    password_hash=hash_password("Admin@123"),
                    role="admin",
                    is_active=True,
                ),
            ]
        )
        await db.flush()

    # 2. Genders
    if not (await db.execute(select(MasterGender).limit(1))).scalar_one_or_none():
        db.add_all(
            [
                MasterGender(code="MALE", label="Male", is_fee_exempt=False),
                MasterGender(code="FEMALE", label="Female (Rajasthan 100% Free)", is_fee_exempt=True),
                MasterGender(code="OTHER", label="Other / Transgender", is_fee_exempt=False),
            ]
        )
        await db.flush()

    # 3. States & Rajasthan-only Districts
    if not (await db.execute(select(MasterState).limit(1))).scalar_one_or_none():
        state_objs = [MasterState(code=c, name=n, is_home_state=home) for c, n, home in INDIAN_STATES]
        db.add_all(state_objs)
        await db.flush()
        rj_state = next(s for s in state_objs if s.code == "RJ")
        db.add_all(
            [MasterDistrict(state_id=rj_state.id, code=code, name=name, is_active=True) for code, name in RAJASTHAN_DISTRICTS]
        )
        await db.flush()

    # 4. Streams (1, 2, ODE-1, ODE-2, ODE-3, ODE-4)
    if not (await db.execute(select(MasterStream).limit(1))).scalar_one_or_none():
        streams = [
            MasterStream(code="1", label="Stream 1 (Regular Academic)"),
            MasterStream(code="2", label="Stream 2 (Supplementary / Re-Appear)"),
            MasterStream(code="ODE-1", label="ODE-1 (On-Demand Exam Block 1)"),
            MasterStream(code="ODE-2", label="ODE-2 (On-Demand Exam Block 2)"),
            MasterStream(code="ODE-3", label="ODE-3 (On-Demand Exam Block 3)"),
            MasterStream(code="ODE-4", label="ODE-4 (On-Demand Exam Block 4)"),
        ]
        db.add_all(streams)
        await db.flush()

    # 5. Courses, Subjects & Open/Close Schedules
    if not (await db.execute(select(MasterCourse).limit(1))).scalar_one_or_none():
        c_sec = MasterCourse(
            code="SEC-10",
            name="Secondary (Class 10th)",
            base_fee=Decimal("500.00"),
            theory_subject_fee=Decimal("300.00"),
            practical_subject_fee=Decimal("200.00"),
        )
        c_srsec = MasterCourse(
            code="SRSEC-12",
            name="Senior Secondary (Class 12th)",
            base_fee=Decimal("700.00"),
            theory_subject_fee=Decimal("350.00"),
            practical_subject_fee=Decimal("250.00"),
        )
        c_ai_dip = MasterCourse(
            code="DIP-AI",
            name="Diploma in Applied AI & Data Systems",
            base_fee=Decimal("1000.00"),
            theory_subject_fee=Decimal("450.00"),
            practical_subject_fee=Decimal("400.00"),
        )
        db.add_all([c_sec, c_srsec, c_ai_dip])
        await db.flush()

        db.add_all(
            [
                # Secondary subjects
                MasterSubject(course_id=c_sec.id, code="HIN101", name="Hindi", subject_type="THEORY"),
                MasterSubject(course_id=c_sec.id, code="ENG102", name="English", subject_type="THEORY"),
                MasterSubject(course_id=c_sec.id, code="MAT103", name="Mathematics", subject_type="THEORY"),
                MasterSubject(course_id=c_sec.id, code="SCI104", name="Science & Tech", subject_type="BOTH"),
                MasterSubject(course_id=c_sec.id, code="CMP105", name="Computer Applications Lab", subject_type="PRACTICAL"),
                # Sr Secondary subjects
                MasterSubject(course_id=c_srsec.id, code="ENG201", name="English Core", subject_type="THEORY"),
                MasterSubject(course_id=c_srsec.id, code="PHY202", name="Physics", subject_type="BOTH"),
                MasterSubject(course_id=c_srsec.id, code="CHM203", name="Chemistry", subject_type="BOTH"),
                MasterSubject(course_id=c_srsec.id, code="MAT204", name="Mathematics", subject_type="THEORY"),
                MasterSubject(course_id=c_srsec.id, code="CSC205", name="Computer Science", subject_type="BOTH"),
                MasterSubject(course_id=c_srsec.id, code="ITL206", name="IT Workshop Practical", subject_type="PRACTICAL"),
                MasterSubject(course_id=c_srsec.id, code="HIN207", name="Hindi", subject_type="THEORY"),
                # Diploma AI subjects
                MasterSubject(course_id=c_ai_dip.id, code="AI301", name="Foundations of Machine Learning", subject_type="BOTH"),
                MasterSubject(course_id=c_ai_dip.id, code="AI302", name="Python & Agentic Engineering Lab", subject_type="PRACTICAL"),
                MasterSubject(course_id=c_ai_dip.id, code="AI303", name="AI Governance & Ethics", subject_type="THEORY"),
            ]
        )

        all_streams = (await db.execute(select(MasterStream))).scalars().all()
        now = datetime.now(timezone.utc)
        for course in [c_sec, c_srsec, c_ai_dip]:
            for idx, stream in enumerate(all_streams):
                # Keep Stream 1, 2, ODE-1, ODE-2, ODE-3 open; ODE-4 scheduled future/closed demo
                if stream.code == "ODE-4" and course.code == "SEC-10":
                    open_dt = (now + timedelta(days=15)).replace(hour=9, minute=0, second=0, microsecond=0)
                    close_dt = (now + timedelta(days=45)).replace(hour=23, minute=59, second=0, microsecond=0)
                    normal_dt = close_dt
                else:
                    open_dt = (now - timedelta(days=10 + idx)).replace(hour=9, minute=0, second=0, microsecond=0)
                    close_dt = (now + timedelta(days=90)).replace(hour=23, minute=59, second=0, microsecond=0)
                    normal_dt = (now + timedelta(days=60)).replace(hour=23, minute=59, second=0, microsecond=0)
                db.add(
                    FormSchedule(
                        course_id=course.id,
                        stream_id=stream.id,
                        academic_year=settings.ACADEMIC_YEAR,
                        open_date=open_dt,
                        normal_close_date=normal_dt,
                        late_fee_start_date=normal_dt,
                        close_date=close_dt,
                        late_fee_type="FIXED",
                        late_fee_amount=Decimal("200.00"),
                        apply_late_fee_to_exempt=False,
                        is_active=True,
                    )
                )
        await db.flush()

    srsec12 = (
        await db.execute(select(MasterCourse).where(MasterCourse.code == "SRSEC-12"))
    ).scalar_one_or_none()
    if srsec12:
        srsec12_subjects = (
            await db.execute(select(MasterSubject).where(MasterSubject.course_id == srsec12.id))
        ).scalars().all()
        if not any(subject.code == "HIN207" or subject.name.strip().casefold() == "hindi" for subject in srsec12_subjects):
            db.add(
                MasterSubject(
                    course_id=srsec12.id,
                    code="HIN207",
                    name="Hindi",
                    subject_type="THEORY",
                    is_active=True,
                )
            )
            await db.flush()

    legacy_subject_codes = {
        "SEC-10": {"HIN101": "201", "ENG102": "202", "MAT103": "211", "SCI104": "212", "CMP105": "229"},
        "SRSEC-12": {
            "ENG201": "302",
            "PHY202": "312",
            "CHM203": "313",
            "MAT204": "311",
            "CSC205": "330",
            "ITL206": "336",
            "HIN207": "301",
        },
        "DIP-AI": {"AI301": "AI-101", "AI302": "AI-102", "AI303": "AI-106"},
    }
    for course_code, catalog in COURSE_SUBJECT_CATALOGS.items():
        course = (
            await db.execute(select(MasterCourse).where(MasterCourse.code == course_code))
        ).scalar_one_or_none()
        if not course:
            continue
        existing_subjects = (
            await db.execute(select(MasterSubject).where(MasterSubject.course_id == course.id))
        ).scalars().all()
        subjects_by_code = {subject.code: subject for subject in existing_subjects}
        catalog_by_code = {code: (name, subject_type) for code, name, subject_type in catalog}

        for legacy_code, official_code in legacy_subject_codes.get(course_code, {}).items():
            legacy = subjects_by_code.get(legacy_code)
            if not legacy:
                continue
            official = subjects_by_code.get(official_code)
            if official and official.id != legacy.id:
                legacy.is_active = False
                legacy.is_deleted = True
                legacy.deleted_at = datetime.now(timezone.utc)
                continue
            name, subject_type = catalog_by_code[official_code]
            legacy.code = official_code
            legacy.name = name
            legacy.subject_type = subject_type
            subjects_by_code.pop(legacy_code, None)
            subjects_by_code[official_code] = legacy

        for code, name, subject_type in catalog:
            if code not in subjects_by_code:
                db.add(
                    MasterSubject(
                        course_id=course.id,
                        code=code,
                        name=name,
                        subject_type=subject_type,
                        is_active=True,
                    )
                )
        await db.flush()

    # 6. Local-Only AI Provider Configs (Ollama + WebLLM — zero third-party cloud APIs)
    existing_llm_rows = (await db.execute(select(LLMProviderConfig))).scalars().all()
    if not existing_llm_rows:
        db.add_all(
            [
                LLMProviderConfig(
                    provider="OLLAMA",
                    model_alias="local-slm-primary",
                    model_id=f"ollama/{settings.DEFAULT_OLLAMA_MODEL}",
                    is_enabled=True,
                    priority_order=1,
                    max_tokens=2048,
                    temperature=0.0,
                    endpoint_url=settings.OLLAMA_BASE_URL,
                ),
                LLMProviderConfig(
                    provider="OLLAMA",
                    model_alias="local-fast-llama",
                    model_id="ollama/llama3.2:1b",
                    is_enabled=True,
                    priority_order=2,
                    max_tokens=1024,
                    temperature=0.0,
                    endpoint_url=settings.OLLAMA_BASE_URL,
                ),
                LLMProviderConfig(
                    provider="WEBLLM",
                    model_alias="browser-webgpu-precheck",
                    model_id="Gemma-2-2b-it-q4f16_1-MLC",
                    is_enabled=True,
                    priority_order=1,
                    max_tokens=512,
                    temperature=0.0,
                    endpoint_url="browser://webgpu",
                ),
            ]
        )
        await db.flush()
    else:
        # Ensure legacy Gemini/OpenAI rows remain disabled; allow HuggingFace when configured via HUGGINGFACE_API_KEY
        for row in existing_llm_rows:
            if row.provider in ("GEMINI", "OPENAI") and row.is_enabled:
                row.is_enabled = False
            elif row.provider == "HUGGINGFACE" and not settings.huggingface_enabled and row.is_enabled:
                row.is_enabled = False
        await db.flush()

    if settings.huggingface_enabled:
        has_hf = any(r.provider == "HUGGINGFACE" and not r.is_deleted for r in existing_llm_rows)
        if not has_hf:
            db.add(
                LLMProviderConfig(
                    provider="HUGGINGFACE",
                    model_alias="hf-qwen-primary",
                    model_id=f"huggingface/{settings.DEFAULT_HUGGINGFACE_MODEL}",
                    is_enabled=True,
                    priority_order=1,
                    max_tokens=2048,
                    temperature=0.1,
                    endpoint_url=settings.HUGGINGFACE_API_BASE_URL,
                )
            )
            await db.flush()

    # 7. Jan Aadhaar Config (Admin Toggleable)
    if not (await db.execute(select(JanAadhaarConfig).limit(1))).scalar_one_or_none():
        db.add(
            JanAadhaarConfig(
                id=1,
                mode="MOCK_DATA",
                api_base_url="https://janaadhaar.rajasthan.gov.in/api/v1/member",
                client_id="DEMO_RAJ_PORTAL_CLIENT",
                api_key_masked="XXXX-DEMO-KEY",
                api_key_value="",
                timeout_ms=5000,
            )
        )
        await db.flush()

    # 7B. Redis Cache System Settings (Admin Configurable Host/Port/DB/TTL)
    if not (await db.execute(select(RedisCacheConfig).limit(1))).scalar_one_or_none():
        from urllib.parse import urlparse

        parsed_redis = urlparse(settings.REDIS_URL or "redis://127.0.0.1:6379/0")
        redis_host = parsed_redis.hostname or "127.0.0.1"
        redis_port = int(parsed_redis.port or 6379)
        try:
            redis_db = int((parsed_redis.path or "/0").lstrip("/") or "0")
        except ValueError:
            redis_db = 0
        db.add(
            RedisCacheConfig(
                id=1,
                mode="AUTO_FALLBACK",
                host=redis_host,
                port=redis_port,
                db_index=max(0, min(15, redis_db)),
                username=parsed_redis.username or "",
                password_value=parsed_redis.password or "",
                password_masked=("****" if parsed_redis.password else ""),
                use_tls=(parsed_redis.scheme == "rediss"),
                key_prefix="otr:",
                default_ttl_seconds=3600,
                session_ttl_seconds=604800,
                connect_timeout_ms=1500,
                socket_timeout_ms=2000,
                max_connections=20,
                is_enabled=True,
            )
        )
        await db.flush()

    # 8. SEO Configs
    if not (await db.execute(select(SEOConfig).limit(1))).scalar_one_or_none():
        db.add_all(
            [
                SEOConfig(
                    route_path="/",
                    meta_title="Student OTR & Course Application Portal | AI Forward Software Engineer - Rohit Jain",
                    meta_desc="AI-native One-Time Registration (OTR) & multi-stream course application portal with Jan Aadhaar & Docling/Surya OCR. For learning purposes only.",
                    keywords="Student OTR, Rajasthan Jan Aadhaar, Course Application, LangGraph, FastAPI, Angular",
                    robots_index=True,
                ),
                SEOConfig(
                    route_path="/student/otr",
                    meta_title="Student OTR & 6-Tab Application | Rohit Jain",
                    meta_desc="Complete master OTR profile with domicile KYC, live photo check, and automatic fee calculation.",
                    keywords="OTR Profile, Stream ODE-1, Rajasthan Districts",
                    robots_index=True,
                ),
                SEOConfig(
                    route_path="/admin",
                    meta_title="Admin AI & Governance Command Center | Rohit Jain",
                    meta_desc="Manage LLMs, SLMs, WebLLM, Jan Aadhaar API/Mock modes, masters, and flow inspector.",
                    keywords="Admin AI Command Center, LiteLLM, Flow Inspector",
                    robots_index=False,
                ),
            ]
        )
        await db.flush()

    # 9. Portal Branding & Logo / Favicon + Demo vs Real Mode
    if not (await db.execute(select(PortalBrandingConfig).limit(1))).scalar_one_or_none():
        db.add(
            PortalBrandingConfig(
                id=1,
                portal_name="Student OTR & Admission Portal",
                portal_subtitle="Easy 10th & 12th Form Portal | AI Forward Software Engineer - Rohit Jain",
                logo_url="portal-logo.svg",
                favicon_url="favicon.svg",
                portal_mode="DEMO",
                show_demo_accounts=True,
            )
        )
        await db.flush()

    # 10. Multi-Role Demo Accounts (Managed by Admin)
    if not (await db.execute(select(DemoAccountEntry).limit(1))).scalar_one_or_none():
        db.add_all(
            [
                DemoAccountEntry(
                    label="Student (Boy / Male - Fee Calculator)",
                    description="Try filling 10th/12th form with subject-wise fees",
                    role="student",
                    email="student@demo.org",
                    password_plain="Student@123",
                    badge_color="indigo",
                    sort_order=1,
                    is_enabled=True,
                ),
                DemoAccountEntry(
                    label="Student (Girl / Female - Rajasthan ₹0 Free)",
                    description="Rajasthan female students pay ₹0; Out-of-Rajasthan females pay regular fee",
                    role="student",
                    email="priya.student@demo.org",
                    password_plain="Student@123",
                    badge_color="emerald",
                    sort_order=2,
                    is_enabled=True,
                ),
                DemoAccountEntry(
                    label="Operator (Verify & Issue Enrollment)",
                    description="Approve/Reject student forms & issue Enrollment No.",
                    role="operator",
                    email="operator@demo.org",
                    password_plain="Operator@123",
                    badge_color="amber",
                    sort_order=3,
                    is_enabled=True,
                ),
                DemoAccountEntry(
                    label="Admin (Logo, Users, LLMs, Masters, Flows)",
                    description="Full portal, branding, AI, and master control",
                    role="admin",
                    email="admin@demo.org",
                    password_plain="Admin@123",
                    badge_color="rose",
                    sort_order=4,
                    is_enabled=True,
                ),
            ]
        )
        await db.flush()

    # 11. Landing Page Notifications & Communications Circulars (Admin Managed - 14 Entries for Manual Verification)
    existing_notif_titles = {
        n.title for n in (await db.execute(select(PortalNotification))).scalars().all()
    }
    sample_notifications = [
        (
            "Class 10th & 12th Admission Forms Open (2027-2028)",
            "Online admission forms for Secondary (10th), Senior Secondary (12th), and Diploma AI are open for Streams 1, 2, ODE-1, ODE-2, and ODE-3. Rajasthan students can auto-fill using Jan Aadhaar.",
            "URGENT",
            "OPEN NOW",
            True,
        ),
        (
            "100% Free Admission Fee for Rajasthan Girls / Female Students",
            "Female applicants with Rajasthan domicile pay ₹0 (completely free) across all courses, streams, and theory/practical subjects. Out-of-Rajasthan female students pay regular subject-wise fees. (केवल राजस्थान की लड़कियों के लिए सभी कोर्स की फीस ₹0 है)",
            "FEE_POLICY",
            "FREE ₹0",
            True,
        ),
        (
            "Already Have an OTR Number? Reuse Saved Documents",
            "Students who already have an OTR ID (e.g., OTR2027...) do not need to upload documents again. Log in, edit details if needed, and submit your new course form directly.",
            "ADMISSION",
            "OTR REUSE",
            False,
        ),
        (
            "Class 10th ODE-4 Schedule Notice",
            "On-Demand Exam Block ODE-4 for Secondary (Class 10th) opens in 15 days. Please verify live open/close dates inside Step 4 before submitting.",
            "EXAM",
            "UPCOMING",
            False,
        ),
        (
            "Supporting Documents Required for Class 10th Admission",
            "For Secondary (Class 10th / SEC-10): students must upload 8th Passed, 9th Passed, or 10th Failed marksheet in OTR Documents before final form submission.",
            "ADMISSION",
            "10TH DOCS",
            False,
        ),
        (
            "Supporting Documents Required for Class 12th Admission",
            "For Senior Secondary (Class 12th / SRSEC-12): students must upload 10th Passed, 11th Passed, or 12th Failed marksheet along with photo ID.",
            "ADMISSION",
            "12TH DOCS",
            False,
        ),
        (
            "Diploma in Applied AI & Data Systems Admissions",
            "Candidates who have passed Class 10th or Class 12th can apply for Diploma in Applied AI & Data Systems (DIP-AI) across active streams.",
            "ADMISSION",
            "DIPLOMA AI",
            False,
        ),
        (
            "Student Photo & Document Size Guidelines (2 MB / 5 MB)",
            "Passport photo must be JPG/PNG/WEBP under 2 MB on a clean background. Supporting marksheets and IDs support PDF, JPG, PNG, or WEBP up to 5 MB.",
            "GENERAL",
            "GUIDELINES",
            False,
        ),
        (
            "Jan Aadhaar OTP Verification & Profile Sync Circular",
            "Rajasthan residents can select YES on Quick Auto-Fill, enter their 10-digit Jan Aadhaar ID, verify via OTP, and auto-populate Name, DOB, Address, and Bank details.",
            "ADMISSION",
            "JAN AADHAAR",
            False,
        ),
        (
            "Late Fee Window & Normal Deadline Communication",
            "Submit before the Normal Close Date to avoid late fees. Forms submitted during the Late Fee Window apply Admin-configured fixed or per-day charges.",
            "FEE_POLICY",
            "DEADLINE",
            False,
        ),
        (
            "On-Demand Exam (ODE-1 to ODE-4) Practical Subject Rules",
            "Subjects marked BOTH or PRACTICAL require attending practical assessment sessions at the allotted study center after Enrollment Number issuance.",
            "EXAM",
            "PRACTICALS",
            False,
        ),
        (
            "Personal Counselor & Apply with AI Assistant Live",
            "Use Smart Help Assistant for career path advice (e.g. what to do after 10th/12th) and Apply with AI once your OTR ID is generated.",
            "GENERAL",
            "NEW GUIDE",
            False,
        ),
        (
            "Operator Verification & Enrollment Issuance Turnaround",
            "Submitted applications enter Under Review status. Verified applications receive a permanent ENR-27-... Enrollment Number and downloadable PDF receipt.",
            "GENERAL",
            "VERIFICATION",
            False,
        ),
        (
            "Out-of-Rajasthan District & Fee Policy Clarification",
            "Out-of-Rajasthan applicants enter their home State & District manually and are billed standard Base + Theory/Practical subject fees.",
            "FEE_POLICY",
            "OTHER STATE",
            False,
        ),
    ]
    new_notifs = [
        PortalNotification(
            title=t,
            message=m,
            category=c,
            badge_text=b,
            is_pinned=p,
            is_active=True,
        )
        for t, m, c, b, p in sample_notifications
        if t not in existing_notif_titles
    ]
    if new_notifs:
        db.add_all(new_notifs)
        await db.flush()

    await ensure_rbac_seeded(db)
    await seed_rag_knowledge_base(db)
    await seed_ai_flows_and_rules(db)

    # 12. Course-Level Required Supporting Documents & Eligibility Rules
    if not (await db.execute(select(CourseDocumentRequirement).limit(1))).scalar_one_or_none():
        all_crs = {c.code: c.id for c in (await db.execute(select(MasterCourse))).scalars().all()}
        reqs_to_seed: list[CourseDocumentRequirement] = []
        if "SEC-10" in all_crs:
            reqs_to_seed.extend(
                [
                    CourseDocumentRequirement(
                        course_id=all_crs["SEC-10"],
                        doc_category="MARKSHEET_10TH_ELIGIBILITY",
                        doc_label="Passed 8th / 9th or 10th Failed Marksheet",
                        eligibility_rule_text="For Class 10th admission: Student must have passed 8th class, passed 9th class, or failed 10th class.",
                        accepted_qualifications=["8TH_PASSED", "9TH_PASSED", "10TH_FAILED"],
                        is_mandatory=True,
                        allowed_formats="PDF, JPG, PNG, WEBP",
                        max_size_mb=5,
                        is_active=True,
                    ),
                    CourseDocumentRequirement(
                        course_id=all_crs["SEC-10"],
                        doc_category="CASTE_CERT",
                        doc_label="Caste / Category Certificate",
                        eligibility_rule_text="Optional supporting certificate for reserved category students.",
                        accepted_qualifications=[],
                        is_mandatory=False,
                        allowed_formats="PDF, JPG, PNG, WEBP",
                        max_size_mb=5,
                        is_active=True,
                    ),
                ]
            )
        if "SRSEC-12" in all_crs:
            reqs_to_seed.extend(
                [
                    CourseDocumentRequirement(
                        course_id=all_crs["SRSEC-12"],
                        doc_category="MARKSHEET_12TH_ELIGIBILITY",
                        doc_label="Passed 10th / 11th or 12th Failed Marksheet",
                        eligibility_rule_text="For Class 12th admission: Student must have passed 10th class, passed 11th class, or failed 12th class.",
                        accepted_qualifications=["10TH_PASSED", "11TH_PASSED", "12TH_FAILED"],
                        is_mandatory=True,
                        allowed_formats="PDF, JPG, PNG, WEBP",
                        max_size_mb=5,
                        is_active=True,
                    ),
                    CourseDocumentRequirement(
                        course_id=all_crs["SRSEC-12"],
                        doc_category="TC_MIGRATION",
                        doc_label="Transfer / Migration Certificate",
                        eligibility_rule_text="Optional transfer certificate from previous school/board.",
                        accepted_qualifications=[],
                        is_mandatory=False,
                        allowed_formats="PDF, JPG, PNG, WEBP",
                        max_size_mb=5,
                        is_active=True,
                    ),
                ]
            )
        if "DIP-AI" in all_crs:
            reqs_to_seed.append(
                CourseDocumentRequirement(
                    course_id=all_crs["DIP-AI"],
                    doc_category="MARKSHEET_DIPLOMA_ELIGIBILITY",
                    doc_label="10th / 12th Passed Marksheet",
                    eligibility_rule_text="For Diploma in Applied AI & Data Systems: Student must have passed 10th or 12th class.",
                    accepted_qualifications=["10TH_PASSED", "12TH_PASSED"],
                    is_mandatory=True,
                    allowed_formats="PDF, JPG, PNG, WEBP",
                    max_size_mb=5,
                    is_active=True,
                )
            )
        if reqs_to_seed:
            db.add_all(reqs_to_seed)
            await db.flush()

    # 13. Sample Multi-Role Users, Complete OTRs & Applications (15 Users for Manual Checking)
    await _seed_sample_users_and_applications(db, academic_year=settings.ACADEMIC_YEAR)
    await db.commit()


async def _seed_sample_users_and_applications(db: AsyncSession, *, academic_year: str) -> None:
    """Seed 15 realistic sample users (12 students with OTR/docs/applications + 2 operators + 1 admin)."""
    existing_emails = {e for e in (await db.execute(select(User.email))).scalars().all()}

    staff_samples = [
        ("kavita.operator@demo.org", "Kavita Rathore (Operator)", "Operator@123", "operator"),
        ("ramesh.operator@demo.org", "Ramesh Choudhary (Operator)", "Operator@123", "operator"),
        ("super.admin@demo.org", "Neha Agarwal (Portal Admin)", "Admin@123", "admin"),
    ]
    for email, name, pwd, role in staff_samples:
        if email not in existing_emails:
            db.add(User(email=email, full_name=name, password_hash=hash_password(pwd), role=role, is_active=True))
            existing_emails.add(email)
    await db.flush()

    genders = {g.code: g for g in (await db.execute(select(MasterGender))).scalars().all()}
    states = {s.code: s for s in (await db.execute(select(MasterState))).scalars().all()}
    districts = {d.code: d for d in (await db.execute(select(MasterDistrict))).scalars().all()}
    courses = {c.code: c for c in (await db.execute(select(MasterCourse))).scalars().all()}
    streams = {s.code: s for s in (await db.execute(select(MasterStream))).scalars().all()}
    subjects = (await db.execute(select(MasterSubject).where(MasterSubject.is_deleted == False))).scalars().all()  # noqa: E712
    subs_by_course: dict[int, list[MasterSubject]] = {}
    for sub in subjects:
        subs_by_course.setdefault(sub.course_id, []).append(sub)

    if not genders or not states or not courses or not streams:
        return

    sample_students = [
        ("ananya.sharma@demo.org", "Ananya Sharma", "RAJASTHAN", "FEMALE", "RJ", "JPR", "2008-04-12", "SEC-10", "1", "APPROVED", "Verified and approved by desk."),
        ("rahul.meena@demo.org", "Rahul Meena", "RAJASTHAN", "MALE", "RJ", "KOT", "2007-08-21", "SRSEC-12", "1", "UNDER_REVIEW", None),
        ("pooja.shekhawat@demo.org", "Pooja Shekhawat", "RAJASTHAN", "FEMALE", "RJ", "SKR", "2006-11-03", "DIP-AI", "1", "APPROVED", "Rajasthan female fee exemption verified."),
        ("vikas.bishnoi@demo.org", "Vikas Bishnoi", "RAJASTHAN", "MALE", "RJ", "JDH", "2009-01-19", "SEC-10", "2", "UNDER_REVIEW", None),
        ("kiran.kanwar@demo.org", "Kiran Kanwar", "RAJASTHAN", "FEMALE", "RJ", "UDP", "2007-05-15", "SRSEC-12", "ODE-1", "APPROVED", "All 10th eligibility documents verified."),
        ("rohit.verma@demo.org", "Rohit Verma", "OUT_OF_RAJASTHAN", "MALE", "DL", None, "2006-09-27", "DIP-AI", "ODE-1", "UNDER_REVIEW", None),
        ("sneha.patel@demo.org", "Sneha Patel", "OUT_OF_RAJASTHAN", "FEMALE", "GJ", None, "2007-02-14", "SRSEC-12", "ODE-2", "UNDER_REVIEW", None),
        ("arjun.yadav@demo.org", "Arjun Yadav", "OUT_OF_RAJASTHAN", "MALE", "UP", None, "2008-12-08", "SEC-10", "ODE-2", "REJECTED", "Marksheet scan was blurry; please re-upload clear PDF."),
        ("divya.rathore@demo.org", "Divya Rathore", "RAJASTHAN", "FEMALE", "RJ", "AJM", "2008-06-30", "SEC-10", "ODE-3", "APPROVED", "OTR & marksheet approved."),
        ("deepak.gupta@demo.org", "Deepak Gupta", "RAJASTHAN", "MALE", "RJ", "ALW", "2006-03-11", "DIP-AI", "ODE-2", "UNDER_REVIEW", None),
        ("nidhi.khandelwal@demo.org", "Nidhi Khandelwal", "OUT_OF_RAJASTHAN", "FEMALE", "MP", None, "2007-10-25", "SRSEC-12", "1", "APPROVED", "Fee & documents verified."),
        ("manish.parihar@demo.org", "Manish Parihar", "RAJASTHAN", "MALE", "RJ", "BKN", "2007-07-04", "SRSEC-12", "2", "DRAFT", None),
    ]

    photo_sha = hashlib.sha256(_SAMPLE_PNG_BYTES).hexdigest()
    pdf_sha = hashlib.sha256(_SAMPLE_PDF_BYTES).hexdigest()
    op_user = (await db.execute(select(User).where(User.email == "operator@demo.org"))).scalar_one_or_none()
    now = datetime.now(timezone.utc)

    for idx, (email, full_name, domicile, g_code, s_code, d_code, dob_str, c_code, st_code, app_status, remarks) in enumerate(sample_students, start=1):
        if email in existing_emails:
            continue
        user = User(
            email=email,
            full_name=full_name,
            password_hash=hash_password("Student@123"),
            role="student",
            is_active=True,
        )
        db.add(user)
        await db.flush()

        photo_key = build_storage_key(user.id, "LIVE_PHOTO", f"sample_photo_{idx}.png")
        get_blob_path(photo_key).write_bytes(_SAMPLE_PNG_BYTES)
        doc_key = build_storage_key(user.id, "MARKSHEET", f"sample_marksheet_{idx}.pdf")
        get_blob_path(doc_key).write_bytes(_SAMPLE_PDF_BYTES)

        gender = genders.get(g_code) or next(iter(genders.values()))
        state = states.get(s_code) or next(iter(states.values()))
        dist = districts.get(d_code) if d_code else None
        otr_no = f"OTR2027{10000 + idx}"

        profile = StudentProfile(
            user_id=user.id,
            otr_number=otr_no,
            domicile_type=domicile,
            jan_aadhaar_id=(f"4500000{100 + idx}" if domicile == "RAJASTHAN" else None),
            jan_aadhaar_sync_mode=("MOCK_DATA" if domicile == "RAJASTHAN" else None),
            id_doc_type=("JAN_AADHAAR" if domicile == "RAJASTHAN" else "PAN"),
            id_doc_number_hash=hashlib.sha256(f"ID-{idx}".encode()).hexdigest(),
            id_doc_number_masked=("XXXX10" + str(idx).zfill(2)),
            full_name=full_name,
            father_name=f"Shri Rajendra {full_name.split()[-1]}",
            mother_name=f"Smt Sunita {full_name.split()[-1]}",
            dob=date.fromisoformat(dob_str),
            gender_id=gender.id,
            category="GENERAL",
            mobile=f"982900{1000 + idx}",
            photo_storage_key=photo_key,
            address_line1=f"{100 + idx} Vidyadhar Nagar",
            address_line2="Sector 2",
            state_id=state.id,
            district_id=dist.id if dist else None,
            district_name_other=(None if dist else f"{state.name} Central"),
            pincode=f"3020{10 + idx}",
            bank_account_holder=full_name,
            bank_name="State Bank of India",
            bank_ifsc="SBIN0001234",
            bank_account_masked=f"XXXXXX{1000 + idx}",
            is_kyc_verified=True,
        )
        db.add(profile)
        await db.flush()

        marksheet_cat = (
            "MARKSHEET_10TH_ELIGIBILITY"
            if c_code == "SEC-10"
            else "MARKSHEET_12TH_ELIGIBILITY"
            if c_code == "SRSEC-12"
            else "MARKSHEET_DIPLOMA_ELIGIBILITY"
        )
        db.add_all(
            [
                OTRDocument(
                    student_id=profile.id,
                    doc_category="LIVE_PHOTO",
                    file_name=f"{full_name.lower().replace(' ', '_')}_photo.png",
                    mime_type="image/png",
                    file_size_bytes=len(_SAMPLE_PNG_BYTES),
                    sha256_checksum=photo_sha,
                    storage_key=photo_key,
                    verification_status="AI_VERIFIED",
                ),
                OTRDocument(
                    student_id=profile.id,
                    doc_category=marksheet_cat,
                    file_name=f"{full_name.lower().replace(' ', '_')}_marksheet.pdf",
                    mime_type="application/pdf",
                    file_size_bytes=len(_SAMPLE_PDF_BYTES),
                    sha256_checksum=pdf_sha,
                    storage_key=doc_key,
                    verification_status="HUMAN_VERIFIED" if app_status == "APPROVED" else "AI_VERIFIED",
                ),
            ]
        )

        course = courses.get(c_code)
        stream = streams.get(st_code)
        if not course or not stream:
            continue
        c_subs = subs_by_course.get(course.id, [])[:3]
        is_free = domicile == "RAJASTHAN" and gender.code == "FEMALE"
        th_total = Decimal("0.00")
        pr_total = Decimal("0.00")
        if not is_free:
            for sub in c_subs:
                if sub.subject_type in ("THEORY", "BOTH"):
                    th_total += Decimal(course.theory_subject_fee)
                if sub.subject_type in ("PRACTICAL", "BOTH"):
                    pr_total += Decimal(course.practical_subject_fee)
        base_f = Decimal("0.00") if is_free else Decimal(course.base_fee)
        total_f = base_f + th_total + pr_total

        app_no = f"APP-2027-{8000 + idx}"
        enr_no = f"ENR-27-{stream.code}-{course.code}-{100 + idx:04d}" if app_status == "APPROVED" else None
        app = Application(
            application_no=app_no,
            student_id=profile.id,
            course_id=course.id,
            stream_id=stream.id,
            academic_year=academic_year,
            status=app_status,
            submission_mode="SELF",
            is_fee_exempt=is_free,
            exemption_reason=("RAJASTHAN_FEMALE_FREE_POLICY" if is_free else None),
            base_fee=base_f,
            theory_fee_total=th_total,
            practical_fee_total=pr_total,
            late_fee=Decimal("0.00"),
            fee_window_status="NORMAL_WINDOW",
            total_fee=total_f,
            enrollment_no=enr_no,
            reviewed_by=(op_user.id if (op_user and app_status in ("APPROVED", "REJECTED")) else None),
            review_remarks=remarks,
            reviewed_at=(now if app_status in ("APPROVED", "REJECTED") else None),
            submitted_at=(None if app_status == "DRAFT" else now - timedelta(hours=idx * 3)),
        )
        db.add(app)
        await db.flush()
        for sub in c_subs:
            sub_fee = Decimal("0.00")
            if not is_free:
                if sub.subject_type in ("THEORY", "BOTH"):
                    sub_fee += Decimal(course.theory_subject_fee)
                if sub.subject_type in ("PRACTICAL", "BOTH"):
                    sub_fee += Decimal(course.practical_subject_fee)
            db.add(
                ApplicationSubject(
                    application_id=app.id,
                    subject_id=sub.id,
                    applied_type=sub.subject_type,
                    fee_charged=sub_fee,
                )
            )
    await db.flush()

    seeded_apps = (
        await db.execute(
            select(Application).where(Application.application_no.like("APP-2027-80%"))
        )
    ).scalars().all()
    if seeded_apps:
        app_id_list = [a.id for a in seeded_apps]
        existing_app_ev_ids = {
            row[0]
            for row in (
                await db.execute(
                    select(WorkflowAuditEvent.entity_id).where(
                        WorkflowAuditEvent.entity_id.in_(app_id_list),
                        WorkflowAuditEvent.token_usage.is_not(None),
                    )
                )
            ).all()
        }
        for app_idx, s_app in enumerate(seeded_apps, start=1):
            if s_app.id in existing_app_ev_ids:
                continue
            flow_steps = [
                ("ai_photo_inspection", "ollama/gemma4:e2b-vision", 540 + app_idx * 15, 145 + app_idx * 5, 58 + app_idx * 3),
                ("ocr_pydantic_extract", "ollama/gemma4:e2b", 760 + app_idx * 20, 390 + app_idx * 18, 175 + app_idx * 9),
                ("apply_with_ai_assist", "ollama/llama3.2:1b", 230 + app_idx * 12, 320 + app_idx * 15, 150 + app_idx * 8),
                ("student_preview_ai_validate", "ollama/llama3.2:1b", 265 + app_idx * 10, 285 + app_idx * 14, 120 + app_idx * 6),
            ]
            if s_app.status in ("APPROVED", "REJECTED"):
                insp_model = "huggingface/Qwen/Qwen2.5-7B-Instruct" if app_idx % 4 == 0 else "ollama/gemma4:e2b"
                flow_steps.append(
                    ("operator_ai_inspect", insp_model, 490 + app_idx * 18, 510 + app_idx * 20, 215 + app_idx * 10)
                )
            base_ts = s_app.submitted_at or s_app.created_at or now
            for s_offset, (st_name, st_model, st_lat, p_tok, c_tok) in enumerate(flow_steps):
                db.add(
                    WorkflowAuditEvent(
                        correlation_id=f"app-flow-{s_app.application_no}-{s_offset + 1}",
                        entity_type="APPLICATION",
                        entity_id=s_app.id,
                        actor_type="AI_AGENT",
                        actor_id=op_user.id if op_user else None,
                        step_name=st_name,
                        model_used=st_model,
                        latency_ms=st_lat,
                        token_usage={"prompt_tokens": p_tok, "completion_tokens": c_tok},
                        status="SUCCESS",
                        payload_masked={"application_no": s_app.application_no, "seeded_flow": True},
                        created_at=base_ts + timedelta(minutes=s_offset * 3),
                    )
                )
        await db.flush()

    existing_ai_events = (
        await db.execute(
            select(WorkflowAuditEvent).where(WorkflowAuditEvent.token_usage.is_not(None))
        )
    ).scalars().all()
    if len(existing_ai_events) < 3:
        ai_samples = [
            ("OTR", "seed-student-1", "AI_AGENT", "ai_photo_inspection", "ollama/gemma4:e2b-vision", 620, 145, 58, 5),
            ("OTR", "seed-student-2", "AI_AGENT", "ocr_pydantic_extract", "ollama/gemma4:e2b", 890, 410, 195, 4),
            ("APPLICATION", "seed-app-1", "AI_AGENT", "rag_generate", "huggingface/Qwen/Qwen2.5-7B-Instruct", 740, 680, 260, 3),
            ("OTR", "seed-student-3", "AI_AGENT", "student_preview_ai_validate", "ollama/llama3.2:1b", 285, 290, 118, 2),
            ("APPLICATION", "seed-app-2", "AI_AGENT", "operator_ai_inspect", "ollama/gemma4:e2b", 510, 520, 210, 2),
            ("APPLICATION", "seed-app-3", "AI_AGENT", "apply_with_ai_assist", "ollama/llama3.2:1b", 240, 340, 165, 1),
            ("APPLICATION", "seed-app-4", "AI_AGENT", "rag_generate", "ollama/llama3.2:1b", 310, 790, 320, 1),
            ("APPLICATION", "seed-app-5", "AI_AGENT", "operator_ai_inspect", "webllm/Llama-3.2-1B-Instruct-q4f16_1", 190, 460, 175, 0),
        ]
        for idx_ev, (etype, eid, atype, step_n, model_n, lat, ptok, ctok, days_ago) in enumerate(ai_samples):
            ev_ts = now - timedelta(days=days_ago, hours=idx_ev + 1)
            db.add(
                WorkflowAuditEvent(
                    correlation_id=f"seed-ai-cost-{idx_ev + 1}",
                    entity_type=etype,
                    entity_id=eid,
                    actor_type=atype,
                    actor_id=op_user.id if op_user else None,
                    step_name=step_n,
                    model_used=model_n,
                    latency_ms=lat,
                    token_usage={"prompt_tokens": ptok, "completion_tokens": ctok},
                    status="SUCCESS",
                    payload_masked={"seeded_sample": True, "tier_sample": True},
                    created_at=ev_ts,
                )
            )
        await db.flush()
