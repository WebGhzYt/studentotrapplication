from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import PermissionDefinition, RoleDefinition, RolePermission

SYSTEM_ROLES: list[dict] = [
    {
        "code": "student",
        "label": "Student Applicant",
        "description": "Manages own OTR profile, uploads reusable documents, calculates fees, submits applications, and queries Student AI RAG helper.",
        "is_system": True,
    },
    {
        "code": "operator",
        "label": "Verification Operator",
        "description": "Inspects student applications, documents, and AI RAG verification evidence; approves (mints enrollment) or rejects applications.",
        "is_system": True,
    },
    {
        "code": "admin",
        "label": "System Administrator",
        "description": "Full governance over branding, roles & permissions, LLMs/SLMs, RAG vectors, Jan Aadhaar settings, masters, and flow monitoring.",
        "is_system": True,
    },
]

PERMISSION_CATALOG: list[dict] = [
    # Student OTR
    {"code": "otr:read", "label": "View Own OTR Profile & Saved Documents", "module": "STUDENT_OTR", "action_type": "READ", "description": "Fetch master OTR details and presigned document links."},
    {"code": "otr:write", "label": "Create or Update Master OTR Profile", "module": "STUDENT_OTR", "action_type": "WRITE", "description": "Save new OTR or update existing personal/address/bank details."},
    {"code": "otr:jan_aadhaar_sync", "label": "Sync Rajasthan Jan Aadhaar", "module": "STUDENT_OTR", "action_type": "EXECUTE", "description": "Auto-fill Rajasthan resident profile from Jan Aadhaar API/Mock."},
    {"code": "otr:ocr_parse", "label": "Parse Out-of-Rajasthan ID via OCR/AI", "module": "STUDENT_OTR", "action_type": "EXECUTE", "description": "Run Docling/Surya OCR + PydanticAI on PAN, Aadhaar, DL, or ID card."},
    {"code": "documents:upload", "label": "Upload & Register Reusable Documents", "module": "STUDENT_OTR", "action_type": "WRITE", "description": "Store verification files in encrypted storage with SHA-256 & vector indexing."},
    # Applications
    {"code": "applications:submit", "label": "Submit Course & Stream Application", "module": "APPLICATIONS", "action_type": "WRITE", "description": "Create or finalize course application within active schedule windows."},
    {"code": "applications:read_own", "label": "View Own Applications & Enrollment No.", "module": "APPLICATIONS", "action_type": "READ", "description": "Inspect submitted forms, fee breakdowns, and approval status."},
    {"code": "applications:receipt_download", "label": "Download PDF Receipt", "module": "APPLICATIONS", "action_type": "READ", "description": "Download generated admission/enrollment receipt PDF."},
    # Documents, AI & RAG
    {"code": "rag:query", "label": "Query SLM/LLM Agentic RAG & Vectors", "module": "DOCUMENTS_AI_RAG", "action_type": "EXECUTE", "description": "Ask questions to LangGraph Agentic RAG across policy vectors and documents."},
    {"code": "rag:ingest", "label": "Ingest Knowledge into Vector Store", "module": "DOCUMENTS_AI_RAG", "action_type": "WRITE", "description": "Embed and index new policy, FAQ, or circular chunks into vectors."},
    # Operator Review
    {"code": "operator:queue_read", "label": "Inspect Operator Verification Queue", "module": "OPERATOR", "action_type": "READ", "description": "View paginated student applications, KYC evidence, and audit timelines."},
    {"code": "operator:approve", "label": "Approve Application & Mint Enrollment", "module": "OPERATOR", "action_type": "APPROVE", "description": "Approve verified application and mint deterministic Enrollment Number."},
    {"code": "operator:reject", "label": "Reject Application with Remarks", "module": "OPERATOR", "action_type": "APPROVE", "description": "Reject incomplete or mismatched application with mandatory remarks."},
    # Admin Governance
    {"code": "admin:users_manage", "label": "Manage Real Users & Demo Accounts", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Create, update, role-assign, soft-delete, and restore user & demo accounts."},
    {"code": "admin:roles_manage", "label": "Manage Roles & Action Permissions", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Create custom roles and toggle granular permissions per role."},
    {"code": "admin:ai_models_manage", "label": "Manage LLMs, SLMs & WebLLM Providers", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Configure Ollama, Gemini, OpenAI, HuggingFace, WebLLM and ping health."},
    {"code": "admin:rag_manage", "label": "Manage Vector Chunks & Trash", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Soft-delete and restore indexed vector knowledge chunks."},
    {"code": "admin:flows_inspect", "label": "Inspect LangGraph AI + Human Timelines", "module": "ADMIN_GOVERNANCE", "action_type": "READ", "description": "Audit step-by-step AI, Guardrails, and Operator flow traces."},
    {"code": "admin:applications_manage", "label": "Manage Student Applications & Enrollment Decisions", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "List, inspect, approve/reject, soft-delete, and restore student course applications."},
    {"code": "admin:monitoring_read", "label": "View Latency & User Activity Metrics", "module": "ADMIN_GOVERNANCE", "action_type": "READ", "description": "Monitor live user sessions, token counts, and AI response latencies."},
    {"code": "admin:janaadhaar_manage", "label": "Configure Jan Aadhaar Mode & Keys", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Toggle LIVE_API vs MOCK_DATA and test Jan Aadhaar connectivity."},
    {"code": "admin:redis_manage", "label": "Manage Redis Cache Settings, Port & Keys", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Configure Redis host, port, DB index, TLS, TTLs, test connection, inspect and flush cache keys."},
    {"code": "admin:masters_manage", "label": "Manage Courses, Subjects, Districts & Dates", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Full CRUD + soft-delete across all admission master tables."},
    {"code": "admin:seo_manage", "label": "Manage SEO Metadata & Student OTRs", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Edit route SEO tags and audit/manage registered OTR profiles."},
    {"code": "admin:branding_manage", "label": "Manage Logo, Favicon & Portal Mode", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Configure branding assets and DEMO vs REAL mode."},
    {"code": "admin:notifications_manage", "label": "Manage Landing Page Notifications", "module": "ADMIN_GOVERNANCE", "action_type": "MANAGE", "description": "Publish, pin, edit, and soft-delete public circulars."},
]

DEFAULT_ROLE_PERMISSIONS: dict[str, set[str]] = {
    "student": {
        "otr:read",
        "otr:write",
        "otr:jan_aadhaar_sync",
        "otr:ocr_parse",
        "documents:upload",
        "applications:submit",
        "applications:read_own",
        "applications:receipt_download",
        "rag:query",
    },
    "operator": {
        "otr:read",
        "applications:receipt_download",
        "rag:query",
        "operator:queue_read",
        "operator:approve",
        "operator:reject",
    },
    "admin": {p["code"] for p in PERMISSION_CATALOG},
}


async def ensure_rbac_seeded(db: AsyncSession) -> None:
    """Idempotently seed system roles, canonical permission catalog, and default role grants."""
    existing_roles = {
        r.code: r for r in (await db.execute(select(RoleDefinition))).scalars().all()
    }
    for role_item in SYSTEM_ROLES:
        if role_item["code"] not in existing_roles:
            db.add(RoleDefinition(**role_item))

    existing_perms = {
        p.code: p for p in (await db.execute(select(PermissionDefinition))).scalars().all()
    }
    for perm_item in PERMISSION_CATALOG:
        if perm_item["code"] not in existing_perms:
            db.add(PermissionDefinition(**perm_item))
        else:
            existing = existing_perms[perm_item["code"]]
            existing.label = perm_item["label"]
            existing.module = perm_item["module"]
            existing.action_type = perm_item["action_type"]
            existing.description = perm_item["description"]

    await db.flush()

    existing_grants = {
        (rp.role_code, rp.permission_code): rp
        for rp in (await db.execute(select(RolePermission))).scalars().all()
    }
    for role_code, granted_codes in DEFAULT_ROLE_PERMISSIONS.items():
        for perm_item in PERMISSION_CATALOG:
            key = (role_code, perm_item["code"])
            if key not in existing_grants:
                db.add(
                    RolePermission(
                        role_code=role_code,
                        permission_code=perm_item["code"],
                        is_allowed=(perm_item["code"] in granted_codes),
                    )
                )
    await db.flush()


async def is_role_active(db: AsyncSession, role_code: str) -> bool:
    role_obj = (
        await db.execute(
            select(RoleDefinition).where(
                RoleDefinition.code == role_code,
                RoleDefinition.is_deleted == False,  # noqa: E712
                RoleDefinition.is_active == True,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if role_obj is not None:
        return True
    # Fallback only if RBAC table has not yet been initialized
    has_any_role = (await db.execute(select(RoleDefinition.id).limit(1))).scalar_one_or_none()
    if has_any_role is None:
        return role_code in DEFAULT_ROLE_PERMISSIONS
    return False


async def role_has_permission(db: AsyncSession, role_code: str, permission_code: str) -> bool:
    if not await is_role_active(db, role_code):
        return False

    grant = (
        await db.execute(
            select(RolePermission).where(
                RolePermission.role_code == role_code,
                RolePermission.permission_code == permission_code,
            )
        )
    ).scalar_one_or_none()
    if grant is not None:
        return bool(grant.is_allowed)

    # Check if this role already has any explicit grants stored; if not, fallback to defaults
    any_for_role = (
        await db.execute(select(RolePermission.id).where(RolePermission.role_code == role_code).limit(1))
    ).scalar_one_or_none()
    if any_for_role is None:
        return permission_code in DEFAULT_ROLE_PERMISSIONS.get(role_code, set())
    return False


async def get_role_permissions(db: AsyncSession, role_code: str) -> list[str]:
    if not await is_role_active(db, role_code):
        return []
    rows = (
        await db.execute(
            select(RolePermission.permission_code).where(
                RolePermission.role_code == role_code,
                RolePermission.is_allowed == True,  # noqa: E712
            )
        )
    ).scalars().all()
    if rows:
        return sorted(rows)
    any_for_role = (
        await db.execute(select(RolePermission.id).where(RolePermission.role_code == role_code).limit(1))
    ).scalar_one_or_none()
    if any_for_role is None:
        return sorted(DEFAULT_ROLE_PERMISSIONS.get(role_code, set()))
    return []
