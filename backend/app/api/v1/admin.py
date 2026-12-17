from __future__ import annotations

import json
import time
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.redis_client import (
    configure_redis_runtime,
    delete_redis_key,
    flush_redis_keys,
    get_redis,
    get_redis_runtime_status,
    inspect_redis_keys,
    is_using_fake_redis,
    reload_redis_connections,
    test_redis_connection,
)
from app.core.security import hash_password, mask_sensitive_value, require_permission, require_roles
from app.db.models import (
    AIFlowConfig,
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
    PermissionDefinition,
    PortalBrandingConfig,
    PortalNotification,
    RedisCacheConfig,
    RoleDefinition,
    RolePermission,
    SEOConfig,
    StudentProfile,
    User,
    ValidationRuleConfig,
    WorkflowAuditEvent,
)
from app.db.session import get_db
from app.services.ai_cost_service import compute_ai_cost_analytics
from app.services.ai_inspector import inspect_application_with_ai
from app.services.application_review import (
    apply_application_decision,
    fetch_application_detail,
    list_student_applications,
)
from app.services.audit_service import record_audit_event
from app.services.application_snapshot import build_submitted_profile_snapshot
from app.services.fee_engine import calculate_application_fee, evaluate_schedule_late_fee
from app.services.jan_aadhaar import (
    get_jan_aadhaar_mock_catalog,
    send_jan_aadhaar_otp,
    sync_jan_aadhaar_profile,
    verify_jan_aadhaar_otp_and_fetch,
)
from app.services.observability import get_observability_status
from app.services.rbac_service import ensure_rbac_seeded, is_role_active
from app.services.rules_engine import compile_admin_rule_prompt, evaluate_form_against_rules, sync_rule_to_vector_index

router = APIRouter(prefix="/admin", tags=["Admin Command Center"])


async def _soft_delete_row(
    db: AsyncSession,
    model: type[Any],
    pk: Any,
    label: str,
    admin_id: str,
) -> dict[str, Any]:
    obj = (await db.execute(select(model).where(model.id == pk))).scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=404, detail=f"{label} not found")
    obj.is_deleted = True
    obj.deleted_at = datetime.now(timezone.utc)
    if hasattr(obj, "is_active"):
        obj.is_active = False
    if hasattr(obj, "is_enabled"):
        obj.is_enabled = False
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=str(pk),
        actor_type="ADMIN",
        actor_id=admin_id,
        step_name=f"soft_delete_{label.lower().replace(' ', '_')}",
        status="SUCCESS",
        payload={"id": str(pk), "label": label},
    )
    await db.commit()
    return {"message": f"{label} moved to Trash (soft deleted)", "id": pk}


async def _restore_row(
    db: AsyncSession,
    model: type[Any],
    pk: Any,
    label: str,
    admin_id: str,
) -> dict[str, Any]:
    obj = (await db.execute(select(model).where(model.id == pk))).scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=404, detail=f"{label} not found")
    obj.is_deleted = False
    obj.deleted_at = None
    if hasattr(obj, "is_active"):
        obj.is_active = True
    if hasattr(obj, "is_enabled"):
        obj.is_enabled = True
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=str(pk),
        actor_type="ADMIN",
        actor_id=admin_id,
        step_name=f"restore_{label.lower().replace(' ', '_')}",
        status="SUCCESS",
        payload={"id": str(pk), "label": label},
    )
    await db.commit()
    return {"message": f"{label} restored successfully", "id": pk}


# ---------------- Schemas ----------------
class LLMConfigCreateUpdate(BaseModel):
    provider: str
    model_alias: str
    model_id: str
    is_enabled: bool = True
    priority_order: int = 1
    max_tokens: int = 2048
    temperature: float = 0.0
    endpoint_url: str | None = None
    api_key: str | None = None


class JanAadhaarUpdate(BaseModel):
    mode: str
    api_base_url: str
    client_id: str | None = None
    api_key: str | None = None
    timeout_ms: int = 5000


class RedisCacheUpdate(BaseModel):
    mode: str = "AUTO_FALLBACK"
    host: str = Field(default="127.0.0.1", min_length=1, max_length=255)
    port: int = Field(default=6379, ge=1, le=65535)
    db_index: int = Field(default=0, ge=0, le=15)
    username: str | None = None
    password: str | None = None
    clear_password: bool = False
    use_tls: bool = False
    key_prefix: str = Field(default="otr:", min_length=1, max_length=64)
    default_ttl_seconds: int = Field(default=3600, ge=10, le=2592000)
    session_ttl_seconds: int = Field(default=604800, ge=60, le=31536000)
    connect_timeout_ms: int = Field(default=1500, ge=100, le=30000)
    socket_timeout_ms: int = Field(default=2000, ge=100, le=60000)
    max_connections: int = Field(default=20, ge=1, le=500)
    is_enabled: bool = True


class RedisTestRequest(BaseModel):
    mode: str | None = None
    host: str | None = None
    port: int | None = Field(default=None, ge=1, le=65535)
    db_index: int | None = Field(default=None, ge=0, le=15)
    username: str | None = None
    password: str | None = None
    use_tls: bool | None = None
    connect_timeout_ms: int | None = Field(default=None, ge=100, le=30000)
    socket_timeout_ms: int | None = Field(default=None, ge=100, le=60000)


class CourseCreateUpdate(BaseModel):
    code: str
    name: str
    base_fee: Decimal
    theory_subject_fee: Decimal
    practical_subject_fee: Decimal
    is_active: bool = True


class SubjectCreateUpdate(BaseModel):
    course_id: int
    code: str
    name: str
    subject_type: str
    is_active: bool = True


class StreamCreateUpdate(BaseModel):
    code: str
    label: str
    is_active: bool = True


class GenderCreateUpdate(BaseModel):
    code: str
    label: str
    is_fee_exempt: bool = False


class ScheduleCreateUpdate(BaseModel):
    course_id: int
    stream_id: int
    academic_year: str = "2027-2028"
    open_date: datetime
    normal_close_date: datetime | None = None
    late_fee_start_date: datetime | None = None
    close_date: datetime
    late_fee_type: str = "FIXED"
    late_fee_amount: Decimal = Decimal("0.00")
    apply_late_fee_to_exempt: bool = False
    is_active: bool = True


class AIFlowUpdate(BaseModel):
    engine_type: str
    model_id: str
    is_enabled: bool = True
    temperature: float = 0.0
    max_tokens: int = 1024
    timeout_ms: int = 20000
    description: str | None = None


class ValidationRuleUpsert(BaseModel):
    rule_code: str
    category: str
    title: str
    description: str
    rule_config: dict[str, Any] = Field(default_factory=dict)
    is_enabled: bool = True


class RulePromptPreviewRequest(BaseModel):
    rule_code: str = Field(min_length=1, max_length=80)
    prompt: str = Field(min_length=3, max_length=1000)


class AdminRegisterStudentRequest(BaseModel):
    email: str
    full_name: str
    password: str = "Student@123"
    domicile_type: str = "RAJASTHAN"
    jan_aadhaar_id: str | None = None
    dob: str = "2006-07-15"
    gender_id: int | None = None
    mobile: str | None = None
    address_line1: str = "Admin Registered Student Address"
    state_id: int | None = None
    district_id: int | None = None
    district_name_other: str | None = None
    pincode: str = "302001"
    create_otr_profile: bool = True


class DistrictCreateUpdate(BaseModel):
    code: str
    name: str
    is_active: bool = True


class SEOUpsert(BaseModel):
    route_path: str
    meta_title: str
    meta_desc: str
    keywords: str | None = None
    og_image_url: str | None = None
    robots_index: bool = True


class FlowNoteCreate(BaseModel):
    note: str
    status: str = "SUCCESS"


class AdminOTRUpdate(BaseModel):
    full_name: str | None = None
    domicile_type: str | None = None
    is_kyc_verified: bool | None = None


class AdminApplicationDecision(BaseModel):
    decision: str
    remarks: str = ""


class AdminApplicationEditRequest(BaseModel):
    course_id: int
    stream_id: int
    subject_ids: list[int] = Field(min_length=1)
    document_ids: list[str] = Field(min_length=1)
    full_name: str = Field(min_length=2, max_length=120)
    father_name: str = ""
    mother_name: str = ""
    dob: date
    gender_id: int
    domicile_type: Literal["RAJASTHAN", "OUT_OF_RAJASTHAN"]
    category: str = ""
    mobile: str = ""
    address_line1: str = Field(min_length=5, max_length=180)
    address_line2: str = ""
    state_id: int
    district_id: int | None = None
    district_name_other: str = ""
    pincode: str = Field(pattern=r"^[1-9]\d{5}$")
    bank_account_holder: str = ""
    bank_name: str = ""
    bank_ifsc: str = ""
    remarks: str = Field(min_length=3, max_length=500)


# ---------------- 1. LLM / SLM / WebLLM CRUD + Soft Delete ----------------
@router.get("/ai-models")
async def list_ai_models(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(LLMProviderConfig).order_by(LLMProviderConfig.is_deleted.asc(), LLMProviderConfig.priority_order.asc())
    if not include_deleted:
        stmt = stmt.where(LLMProviderConfig.is_deleted == False)  # noqa: E712
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": r.id,
            "provider": r.provider,
            "model_alias": r.model_alias,
            "model_id": r.model_id,
            "is_enabled": r.is_enabled,
            "priority_order": r.priority_order,
            "max_tokens": r.max_tokens,
            "temperature": float(r.temperature),
            "endpoint_url": r.endpoint_url,
            "api_key_masked": r.api_key_masked,
            "is_deleted": r.is_deleted,
            "deleted_at": r.deleted_at.isoformat() if r.deleted_at else None,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in rows
    ]


@router.post("/ai-models")
async def upsert_ai_model(
    body: LLMConfigCreateUpdate,
    admin_user: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    provider = body.provider.upper()
    hf_ok = get_settings().huggingface_enabled
    if provider in ("GEMINI", "OPENAI") or (provider == "HUGGINGFACE" and not hf_ok):
        raise HTTPException(
            status_code=400,
            detail="Third-party cloud AI providers (Gemini, OpenAI, HuggingFace) are disabled. Only local models (Ollama / Browser AI) are allowed.",
        )
    allowed_p = ("OLLAMA", "WEBLLM", "HUGGINGFACE") if hf_ok else ("OLLAMA", "WEBLLM")
    if provider not in allowed_p:
        raise HTTPException(status_code=400, detail=f"AI model routes must use {', '.join(allowed_p)}.")

    existing = (
        await db.execute(select(LLMProviderConfig).where(LLMProviderConfig.model_alias == body.model_alias))
    ).scalar_one_or_none()
    if existing:
        existing.provider = provider
        existing.model_id = body.model_id
        existing.is_enabled = body.is_enabled
        existing.priority_order = body.priority_order
        existing.max_tokens = body.max_tokens
        existing.temperature = body.temperature
        existing.endpoint_url = body.endpoint_url
        existing.is_deleted = False
        existing.deleted_at = None
        if body.api_key is not None and body.api_key.strip():
            existing.api_key_value = body.api_key.strip()
            existing.api_key_masked = mask_sensitive_value(body.api_key.strip())
        obj = existing
    else:
        obj = LLMProviderConfig(
            provider=provider,
            model_alias=body.model_alias,
            model_id=body.model_id,
            is_enabled=body.is_enabled,
            priority_order=body.priority_order,
            max_tokens=body.max_tokens,
            temperature=body.temperature,
            endpoint_url=body.endpoint_url,
            api_key_value=body.api_key.strip() if body.api_key else None,
            api_key_masked=mask_sensitive_value(body.api_key.strip()) if body.api_key else None,
        )
        db.add(obj)

    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=body.model_alias,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="upsert_llm_provider",
        model_used=body.model_id,
        status="SUCCESS",
        payload={"provider": provider, "is_enabled": body.is_enabled, "priority_order": body.priority_order},
    )
    await db.commit()
    return {"message": "AI model configuration saved", "id": obj.id, "model_alias": obj.model_alias}


@router.put("/ai-models/{model_id}")
async def update_ai_model(
    model_id: int,
    body: LLMConfigCreateUpdate,
    admin_user: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    obj = (await db.execute(select(LLMProviderConfig).where(LLMProviderConfig.id == model_id))).scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=404, detail="AI model config not found")
    prov = body.provider.upper()
    hf_ok = get_settings().huggingface_enabled
    if prov in ("GEMINI", "OPENAI") or (prov == "HUGGINGFACE" and not hf_ok):
        raise HTTPException(
            status_code=400,
            detail="Third-party cloud AI providers are disabled. Only local models (Ollama / Browser AI) are allowed.",
        )
    allowed_p = ("OLLAMA", "WEBLLM", "HUGGINGFACE") if hf_ok else ("OLLAMA", "WEBLLM")
    if prov not in allowed_p:
        raise HTTPException(status_code=400, detail=f"AI model routes must use {', '.join(allowed_p)}.")
    obj.provider = prov
    obj.model_alias = body.model_alias
    obj.model_id = body.model_id
    obj.is_enabled = body.is_enabled
    obj.priority_order = body.priority_order
    obj.max_tokens = body.max_tokens
    obj.temperature = body.temperature
    obj.endpoint_url = body.endpoint_url
    if body.api_key and body.api_key.strip():
        obj.api_key_value = body.api_key.strip()
        obj.api_key_masked = mask_sensitive_value(body.api_key.strip())
    await db.commit()
    return {"message": "AI model updated", "id": obj.id}


@router.delete("/ai-models/{model_id}")
async def soft_delete_ai_model(
    model_id: int,
    admin_user: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await _soft_delete_row(db, LLMProviderConfig, model_id, "AI Model", admin_user["sub"])


@router.post("/ai-models/{model_id}/restore")
async def restore_ai_model(
    model_id: int,
    admin_user: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await _restore_row(db, LLMProviderConfig, model_id, "AI Model", admin_user["sub"])


@router.post("/ai-models/{model_id}/ping")
async def ping_ai_model(
    model_id: int,
    admin_user: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    cfg = (await db.execute(select(LLMProviderConfig).where(LLMProviderConfig.id == model_id))).scalar_one_or_none()
    if not cfg:
        raise HTTPException(status_code=404, detail="Model config not found")

    t0 = time.perf_counter()
    reachable = False
    detail = ""
    if cfg.provider == "OLLAMA":
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                r = await client.get(f"{(cfg.endpoint_url or 'http://127.0.0.1:11434').rstrip('/')}/api/tags")
                reachable = r.status_code == 200
                models = [m.get("name") for m in r.json().get("models", [])] if reachable else []
                detail = f"Ollama reachable ({len(models)} local models)"
        except Exception as exc:
            detail = f"Ollama unreachable: {exc}"
    elif cfg.provider == "WEBLLM":
        reachable = True
        detail = "Browser WebGPU client-side model enabled"
    elif cfg.provider == "HUGGINGFACE":
        key = (cfg.api_key_value or get_settings().HUGGINGFACE_API_KEY or "").strip()
        reachable = bool(key)
        detail = "Hugging Face API key configured" if reachable else "Set HUGGINGFACE_API_KEY in environment"
    else:
        reachable = bool(cfg.api_key_value)
        detail = "API key configured in vault" if reachable else "API key not yet set (using fallback/mock)"

    latency_ms = int((time.perf_counter() - t0) * 1000)
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=str(cfg.id),
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="ai_model_health_ping",
        model_used=cfg.model_id,
        latency_ms=latency_ms,
        status="SUCCESS" if reachable else "FAILED",
        payload={"detail": detail},
    )
    await db.commit()
    return {"model_alias": cfg.model_alias, "reachable": reachable, "latency_ms": latency_ms, "detail": detail}


@router.get("/ollama/models")
async def discover_local_ollama_models(
    _: dict = Depends(require_permission("admin:ai_models_manage")),
):
    base_url = get_settings().OLLAMA_BASE_URL.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            r = await client.get(f"{base_url}/api/tags")
            if r.status_code == 200:
                models = [
                    {
                        "name": m.get("name"),
                        "model_id": f"ollama/{m.get('name')}",
                        "capabilities": (m.get("details") or {}).get("families") or [],
                        "size_mb": round(float(m.get("size", 0)) / (1024 * 1024), 1),
                    }
                    for m in r.json().get("models", [])
                ]
                return {"reachable": True, "endpoint": base_url, "models": models}
    except Exception as exc:
        return {"reachable": False, "endpoint": base_url, "models": [], "error": str(exc)}
    return {"reachable": False, "endpoint": base_url, "models": []}


@router.get("/ai-flows")
async def list_ai_flow_configs(
    _: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(AIFlowConfig).where(AIFlowConfig.is_deleted == False).order_by(AIFlowConfig.id.asc()))  # noqa: E712
    ).scalars().all()
    return [
        {
            "id": r.id,
            "flow_key": r.flow_key,
            "display_name": r.display_name,
            "description": r.description,
            "engine_type": r.engine_type,
            "model_id": r.model_id,
            "is_enabled": r.is_enabled,
            "temperature": float(r.temperature),
            "max_tokens": r.max_tokens,
            "timeout_ms": r.timeout_ms,
        }
        for r in rows
    ]


@router.put("/ai-flows/{flow_key}")
async def update_ai_flow_config(
    flow_key: str,
    body: AIFlowUpdate,
    admin_user: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    eng = body.engine_type.strip().upper()
    allowed_eng = ("OLLAMA", "WEBLLM", "WEBGPU_ONNX", "LOCAL_RULES_ONLY", "HUGGINGFACE") if get_settings().huggingface_enabled else ("OLLAMA", "WEBLLM", "WEBGPU_ONNX", "LOCAL_RULES_ONLY")
    if eng not in allowed_eng:
        raise HTTPException(status_code=400, detail=f"engine_type must be {', '.join(allowed_eng)}")
    row = (await db.execute(select(AIFlowConfig).where(AIFlowConfig.flow_key == flow_key.upper()))).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="AI flow config not found")
    row.engine_type = eng
    row.model_id = body.model_id.strip()
    row.is_enabled = body.is_enabled
    row.temperature = body.temperature
    row.max_tokens = body.max_tokens
    row.timeout_ms = body.timeout_ms
    if body.description is not None:
        row.description = body.description.strip()

    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=row.flow_key,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_ai_flow_mapping",
        model_used=row.model_id,
        status="SUCCESS",
        payload={"flow_key": row.flow_key, "engine_type": eng, "is_enabled": row.is_enabled},
    )
    await db.commit()
    return {"message": f"Flow '{row.display_name}' updated", "flow_key": row.flow_key}


# ---------------- 2. Jan Aadhaar Integration Console (CRUD + Reset) ----------------
@router.get("/jan-aadhaar")
async def get_jan_aadhaar_config(
    _: dict = Depends(require_permission("admin:janaadhaar_manage")),
    db: AsyncSession = Depends(get_db),
):
    cfg = (await db.execute(select(JanAadhaarConfig).where(JanAadhaarConfig.id == 1))).scalar_one_or_none()
    catalog = await get_jan_aadhaar_mock_catalog(db)
    if not cfg:
        return {
            "mode": "MOCK_DATA",
            "api_base_url": "",
            "client_id": "",
            "api_key_masked": "",
            "timeout_ms": 5000,
            "mock_source_file": catalog["mock_source_file"],
            "mock_samples": catalog["all_mock_samples"],
        }
    return {
        "mode": cfg.mode,
        "api_base_url": cfg.api_base_url,
        "client_id": cfg.client_id,
        "api_key_masked": cfg.api_key_masked,
        "timeout_ms": cfg.timeout_ms,
        "updated_at": cfg.updated_at.isoformat() if cfg.updated_at else None,
        "mock_source_file": catalog["mock_source_file"],
        "mock_samples": catalog["all_mock_samples"],
    }


@router.put("/jan-aadhaar")
async def update_jan_aadhaar_config(
    body: JanAadhaarUpdate,
    admin_user: dict = Depends(require_permission("admin:janaadhaar_manage")),
    db: AsyncSession = Depends(get_db),
):
    mode = body.mode.upper()
    if mode not in ("LIVE_API", "MOCK_DATA"):
        raise HTTPException(status_code=400, detail="Mode must be LIVE_API or MOCK_DATA")

    cfg = (await db.execute(select(JanAadhaarConfig).where(JanAadhaarConfig.id == 1))).scalar_one_or_none()
    if not cfg:
        cfg = JanAadhaarConfig(id=1)
        db.add(cfg)
    cfg.mode = mode
    cfg.api_base_url = body.api_base_url
    cfg.client_id = body.client_id
    cfg.timeout_ms = body.timeout_ms
    if body.api_key and body.api_key.strip():
        cfg.api_key_value = body.api_key.strip()
        cfg.api_key_masked = mask_sensitive_value(body.api_key.strip())

    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id="jan_aadhaar",
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_jan_aadhaar_mode",
        status="SUCCESS",
        payload={"mode": mode, "api_base_url": body.api_base_url},
    )
    await db.commit()
    return {"message": f"Jan Aadhaar mode set to {mode}", "mode": cfg.mode}


@router.post("/jan-aadhaar/reset")
async def reset_jan_aadhaar_config(
    admin_user: dict = Depends(require_permission("admin:janaadhaar_manage")),
    db: AsyncSession = Depends(get_db),
):
    cfg = (await db.execute(select(JanAadhaarConfig).where(JanAadhaarConfig.id == 1))).scalar_one_or_none()
    if not cfg:
        cfg = JanAadhaarConfig(id=1)
        db.add(cfg)
    cfg.mode = "MOCK_DATA"
    cfg.api_base_url = "https://janaadhaar.rajasthan.gov.in/api/v1/member"
    cfg.client_id = "DEMO_RAJ_PORTAL_CLIENT"
    cfg.api_key_value = ""
    cfg.api_key_masked = "XXXX-DEMO-KEY"
    cfg.timeout_ms = 5000
    await db.commit()
    return {"message": "Jan Aadhaar config reset to safe MOCK_DATA defaults"}


@router.post("/jan-aadhaar/test")
async def test_jan_aadhaar(
    jan_aadhaar_id: str = Query(default="8492017463"),
    member_id: int | None = Query(default=None),
    _: dict = Depends(require_permission("admin:janaadhaar_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await sync_jan_aadhaar_profile(db, jan_aadhaar_id=jan_aadhaar_id, member_id=member_id)


@router.get("/jan-aadhaar/mock-samples")
async def get_admin_jan_aadhaar_mock_samples(
    _: dict = Depends(require_permission("admin:janaadhaar_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await get_jan_aadhaar_mock_catalog(db)


@router.post("/jan-aadhaar/test-send-otp")
async def admin_test_jan_aadhaar_send_otp(
    jan_aadhaar_id: str = Query(default="8492017463"),
    member_id: int | None = Query(default=None),
    admin_user: dict = Depends(require_permission("admin:janaadhaar_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await send_jan_aadhaar_otp(
        db,
        user_id=f"admin-test-{admin_user['sub']}",
        jan_aadhaar_id=jan_aadhaar_id,
        member_id=member_id,
    )


@router.post("/jan-aadhaar/test-verify-otp")
async def admin_test_jan_aadhaar_verify_otp(
    jan_aadhaar_id: str = Query(default="8492017463"),
    otp: str = Query(...),
    member_id: int | None = Query(default=None),
    admin_user: dict = Depends(require_permission("admin:janaadhaar_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await verify_jan_aadhaar_otp_and_fetch(
        db,
        user_id=f"admin-test-{admin_user['sub']}",
        jan_aadhaar_id=jan_aadhaar_id,
        otp=otp,
        member_id=member_id,
    )


# ---------------- 2B. Redis Cache System Settings (Host/Port/TTL/Key Inspector) ----------------
def _serialize_redis_config(cfg: RedisCacheConfig) -> dict[str, Any]:
    return {
        "mode": cfg.mode,
        "host": cfg.host,
        "port": cfg.port,
        "db_index": cfg.db_index,
        "username": cfg.username or "",
        "password_masked": cfg.password_masked or "",
        "use_tls": cfg.use_tls,
        "key_prefix": cfg.key_prefix,
        "default_ttl_seconds": cfg.default_ttl_seconds,
        "session_ttl_seconds": cfg.session_ttl_seconds,
        "connect_timeout_ms": cfg.connect_timeout_ms,
        "socket_timeout_ms": cfg.socket_timeout_ms,
        "max_connections": cfg.max_connections,
        "is_enabled": cfg.is_enabled,
        "updated_at": cfg.updated_at.isoformat() if cfg.updated_at else None,
    }


def _apply_redis_runtime_from_row(cfg: RedisCacheConfig) -> None:
    configure_redis_runtime(
        {
            "mode": cfg.mode,
            "host": cfg.host,
            "port": cfg.port,
            "db_index": cfg.db_index,
            "username": cfg.username or "",
            "password": cfg.password_value or "",
            "use_tls": cfg.use_tls,
            "key_prefix": cfg.key_prefix,
            "default_ttl_seconds": cfg.default_ttl_seconds,
            "session_ttl_seconds": cfg.session_ttl_seconds,
            "connect_timeout_ms": cfg.connect_timeout_ms,
            "socket_timeout_ms": cfg.socket_timeout_ms,
            "max_connections": cfg.max_connections,
            "is_enabled": cfg.is_enabled,
        }
    )


async def _get_or_create_redis_cfg(db: AsyncSession) -> RedisCacheConfig:
    cfg = (await db.execute(select(RedisCacheConfig).where(RedisCacheConfig.id == 1))).scalar_one_or_none()
    if cfg is None:
        cfg = RedisCacheConfig(id=1)
        db.add(cfg)
        await db.flush()
    return cfg


@router.get("/redis")
async def get_redis_config(
    _: dict = Depends(require_permission("admin:redis_manage")),
    db: AsyncSession = Depends(get_db),
):
    cfg = await _get_or_create_redis_cfg(db)
    await db.commit()
    return {
        "config": _serialize_redis_config(cfg),
        "runtime": await get_redis_runtime_status(),
    }


@router.put("/redis")
async def update_redis_config(
    body: RedisCacheUpdate,
    admin_user: dict = Depends(require_permission("admin:redis_manage")),
    db: AsyncSession = Depends(get_db),
):
    mode = body.mode.upper().strip()
    if mode not in ("AUTO_FALLBACK", "LIVE_REDIS", "FAKE_REDIS"):
        raise HTTPException(status_code=400, detail="Mode must be AUTO_FALLBACK, LIVE_REDIS, or FAKE_REDIS")

    clean_host = body.host.strip()
    if not clean_host or any(ch.isspace() for ch in clean_host):
        raise HTTPException(status_code=400, detail="Redis host must be a valid hostname or IP address without spaces")

    cfg = await _get_or_create_redis_cfg(db)
    cfg.mode = mode
    cfg.host = clean_host
    cfg.port = body.port
    cfg.db_index = body.db_index
    cfg.username = (body.username or "").strip() or None
    if body.clear_password:
        cfg.password_value = ""
        cfg.password_masked = ""
    elif body.password and body.password.strip():
        cfg.password_value = body.password.strip()
        cfg.password_masked = mask_sensitive_value(body.password.strip(), keep_last=2)
    cfg.use_tls = body.use_tls
    cfg.key_prefix = body.key_prefix.strip() or "otr:"
    cfg.default_ttl_seconds = body.default_ttl_seconds
    cfg.session_ttl_seconds = body.session_ttl_seconds
    cfg.connect_timeout_ms = body.connect_timeout_ms
    cfg.socket_timeout_ms = body.socket_timeout_ms
    cfg.max_connections = body.max_connections
    cfg.is_enabled = body.is_enabled

    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id="redis_cache",
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_redis_config",
        status="SUCCESS",
        payload={
            "mode": mode,
            "host": cfg.host,
            "port": cfg.port,
            "db_index": cfg.db_index,
            "use_tls": cfg.use_tls,
            "is_enabled": cfg.is_enabled,
        },
    )
    await db.commit()
    await db.refresh(cfg)

    _apply_redis_runtime_from_row(cfg)
    await reload_redis_connections()
    runtime = await get_redis_runtime_status()

    return {
        "message": f"Redis settings applied ({cfg.host}:{cfg.port}/{cfg.db_index}, active: {runtime['active_backend']})",
        "config": _serialize_redis_config(cfg),
        "runtime": runtime,
    }


@router.post("/redis/test")
async def test_redis_settings(
    body: RedisTestRequest | None = None,
    _: dict = Depends(require_permission("admin:redis_manage")),
    db: AsyncSession = Depends(get_db),
):
    cfg = await _get_or_create_redis_cfg(db)
    override: dict[str, Any] = {
        "mode": cfg.mode,
        "host": cfg.host,
        "port": cfg.port,
        "db_index": cfg.db_index,
        "username": cfg.username or "",
        "password": cfg.password_value or "",
        "use_tls": cfg.use_tls,
        "connect_timeout_ms": cfg.connect_timeout_ms,
        "socket_timeout_ms": cfg.socket_timeout_ms,
    }
    if body is not None:
        if body.mode is not None:
            override["mode"] = body.mode.upper().strip()
        if body.host is not None:
            override["host"] = body.host.strip()
        if body.port is not None:
            override["port"] = body.port
        if body.db_index is not None:
            override["db_index"] = body.db_index
        if body.username is not None:
            override["username"] = body.username.strip()
        if body.password and body.password.strip():
            override["password"] = body.password.strip()
        if body.use_tls is not None:
            override["use_tls"] = body.use_tls
        if body.connect_timeout_ms is not None:
            override["connect_timeout_ms"] = body.connect_timeout_ms
        if body.socket_timeout_ms is not None:
            override["socket_timeout_ms"] = body.socket_timeout_ms

    return await test_redis_connection(override)


@router.post("/redis/reset")
async def reset_redis_config(
    admin_user: dict = Depends(require_permission("admin:redis_manage")),
    db: AsyncSession = Depends(get_db),
):
    cfg = await _get_or_create_redis_cfg(db)
    cfg.mode = "AUTO_FALLBACK"
    cfg.host = "127.0.0.1"
    cfg.port = 6379
    cfg.db_index = 0
    cfg.username = None
    cfg.password_value = ""
    cfg.password_masked = ""
    cfg.use_tls = False
    cfg.key_prefix = "otr:"
    cfg.default_ttl_seconds = 3600
    cfg.session_ttl_seconds = 604800
    cfg.connect_timeout_ms = 1500
    cfg.socket_timeout_ms = 2000
    cfg.max_connections = 20
    cfg.is_enabled = True

    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id="redis_cache",
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="reset_redis_config",
        status="SUCCESS",
        payload={"host": cfg.host, "port": cfg.port, "mode": cfg.mode},
    )
    await db.commit()
    await db.refresh(cfg)

    _apply_redis_runtime_from_row(cfg)
    await reload_redis_connections()
    return {
        "message": "Redis settings reset to default (127.0.0.1:6379/0 AUTO_FALLBACK)",
        "config": _serialize_redis_config(cfg),
        "runtime": await get_redis_runtime_status(),
    }


@router.get("/redis/keys")
async def list_redis_keys(
    pattern: str = Query(default="*", max_length=120),
    limit: int = Query(default=100, ge=1, le=250),
    _: dict = Depends(require_permission("admin:redis_manage")),
):
    keys = await inspect_redis_keys(pattern=pattern, limit=limit)
    return {
        "pattern": pattern,
        "total_returned": len(keys),
        "keys": keys,
        "runtime": await get_redis_runtime_status(),
    }


@router.delete("/redis/keys")
async def delete_or_flush_redis_keys(
    key: str | None = Query(default=None),
    pattern: str | None = Query(default=None),
    admin_user: dict = Depends(require_permission("admin:redis_manage")),
    db: AsyncSession = Depends(get_db),
):
    if key:
        deleted = await delete_redis_key(key)
        await record_audit_event(
            db,
            entity_type="ADMIN_CONFIG",
            entity_id="redis_cache",
            actor_type="ADMIN",
            actor_id=admin_user["sub"],
            step_name="delete_redis_key",
            status="SUCCESS",
            payload={"key": key, "deleted": deleted},
        )
        await db.commit()
        return {"deleted_count": deleted, "message": f"Removed Redis key '{key}' ({deleted} deleted)"}

    clean_pattern = (pattern or "*").strip() or "*"
    deleted = await flush_redis_keys(clean_pattern)
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id="redis_cache",
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="flush_redis_keys",
        status="SUCCESS",
        payload={"pattern": clean_pattern, "deleted": deleted},
    )
    await db.commit()
    return {
        "deleted_count": deleted,
        "message": f"Flushed {deleted} Redis key(s) matching '{clean_pattern}'",
    }


# ---------------- 3. Monitoring, Latency & Audit Soft-Archive/Restore ----------------
@router.get("/monitoring/metrics")
async def get_monitoring_metrics(
    include_deleted: bool = Query(default=False),
    _: dict = Depends(require_permission("admin:monitoring_read")),
    db: AsyncSession = Depends(get_db),
):
    total_students = (
        await db.execute(select(func.count(StudentProfile.id)).where(StudentProfile.is_deleted == False))  # noqa: E712
    ).scalar_one()
    total_apps = (
        await db.execute(select(func.count(Application.id)).where(Application.is_deleted == False))  # noqa: E712
    ).scalar_one()
    approved_apps = (
        await db.execute(
            select(func.count(Application.id)).where(Application.status == "APPROVED", Application.is_deleted == False)  # noqa: E712
        )
    ).scalar_one()
    pending_apps = (
        await db.execute(
            select(func.count(Application.id)).where(
                Application.status == "UNDER_REVIEW", Application.is_deleted == False  # noqa: E712
            )
        )
    ).scalar_one()

    stmt = select(WorkflowAuditEvent).order_by(WorkflowAuditEvent.created_at.desc()).limit(250)
    if not include_deleted:
        stmt = stmt.where(WorkflowAuditEvent.is_deleted == False)  # noqa: E712
    events = (await db.execute(stmt)).scalars().all()

    model_stats: dict[str, dict] = {}
    for ev in events:
        key = ev.model_used or ev.actor_type
        bucket = model_stats.setdefault(
            key,
            {"name": key, "calls": 0, "failures": 0, "latencies": [], "prompt_tokens": 0, "completion_tokens": 0},
        )
        bucket["calls"] += 1
        if ev.status in ("FAILED", "BLOCKED"):
            bucket["failures"] += 1
        if ev.latency_ms is not None:
            bucket["latencies"].append(ev.latency_ms)
        if ev.token_usage:
            bucket["prompt_tokens"] += int(ev.token_usage.get("prompt_tokens", 0))
            bucket["completion_tokens"] += int(ev.token_usage.get("completion_tokens", 0))

    perf_summary = []
    for bucket in model_stats.values():
        lats = sorted(bucket["latencies"])
        avg_lat = round(sum(lats) / len(lats), 1) if lats else 0
        p95_lat = lats[int(0.95 * (len(lats) - 1))] if lats else 0
        perf_summary.append(
            {
                "model_or_agent": bucket["name"],
                "calls": bucket["calls"],
                "failures": bucket["failures"],
                "avg_latency_ms": avg_lat,
                "p95_latency_ms": p95_lat,
                "total_tokens": bucket["prompt_tokens"] + bucket["completion_tokens"],
            }
        )

    r = await get_redis()
    active_users = []
    keys = await r.keys("activity:user:*")
    for k in keys[:50]:
        raw = await r.get(k)
        if raw:
            active_users.append(json.loads(raw))

    recent_activity = [
        {
            "id": ev.id,
            "entity_type": ev.entity_type,
            "entity_id": ev.entity_id,
            "actor_type": ev.actor_type,
            "step_name": ev.step_name,
            "model_used": ev.model_used,
            "latency_ms": ev.latency_ms,
            "status": ev.status,
            "is_deleted": ev.is_deleted,
            "created_at": ev.created_at.isoformat() if ev.created_at else None,
        }
        for ev in events[:50]
    ]

    return {
        "kpis": {
            "total_otr_profiles": total_students,
            "total_applications": total_apps,
            "approved_enrollments": approved_apps,
            "pending_operator_review": pending_apps,
            "redis_mode": "FakeRedis (Local Dev)" if is_using_fake_redis() else "Redis Live",
        },
        "model_performance": perf_summary,
        "active_user_sessions": active_users,
        "recent_user_activities": recent_activity,
        "observability": get_observability_status(),
    }


@router.get("/monitoring/ai-costs")
async def get_monitoring_ai_costs(
    days: int = Query(default=0, ge=0, le=3650),
    from_date: str | None = Query(default=None),
    to_date: str | None = Query(default=None),
    search: str | None = Query(default=None),
    tier: str | None = Query(default=None),
    model_filter: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: str = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=200),
    include_deleted: bool = Query(default=False),
    _: dict = Depends(require_permission("admin:monitoring_read")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(WorkflowAuditEvent).order_by(WorkflowAuditEvent.created_at.desc()).limit(2000)
    if not include_deleted:
        stmt = stmt.where(WorkflowAuditEvent.is_deleted == False)  # noqa: E712
    events = (await db.execute(stmt)).scalars().all()
    return compute_ai_cost_analytics(
        events,
        days=days,
        from_date=from_date,
        to_date=to_date,
        search=search,
        tier=tier,
        model_filter=model_filter,
        sort_by=sort_by,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
    )


@router.get("/observability/status")
async def get_admin_observability_status(
    _: dict = Depends(require_permission("admin:monitoring_read")),
):
    return get_observability_status()


@router.delete("/audit-events/{event_id}")
async def soft_delete_audit_event(
    event_id: int,
    admin_user: dict = Depends(require_permission("admin:monitoring_read")),
    db: AsyncSession = Depends(get_db),
):
    obj = (await db.execute(select(WorkflowAuditEvent).where(WorkflowAuditEvent.id == event_id))).scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=404, detail="Audit event not found")
    obj.is_deleted = True
    obj.deleted_at = datetime.now(timezone.utc)
    await db.commit()
    return {"message": "Audit event archived", "id": event_id}


@router.post("/audit-events/{event_id}/restore")
async def restore_audit_event(
    event_id: int,
    admin_user: dict = Depends(require_permission("admin:monitoring_read")),
    db: AsyncSession = Depends(get_db),
):
    obj = (await db.execute(select(WorkflowAuditEvent).where(WorkflowAuditEvent.id == event_id))).scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=404, detail="Audit event not found")
    obj.is_deleted = False
    obj.deleted_at = None
    await db.commit()
    return {"message": "Audit event restored", "id": event_id}


# ---------------- 4. Unified AI + Human Flow Inspector (Read + Note + Soft Delete) ----------------
@router.get("/flows/entities")
async def list_flow_entities(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:flows_inspect")),
    db: AsyncSession = Depends(get_db),
):
    app_stmt = select(Application).order_by(Application.is_deleted.asc(), Application.created_at.desc()).limit(100)
    prof_stmt = select(StudentProfile).order_by(StudentProfile.is_deleted.asc(), StudentProfile.created_at.desc())
    if not include_deleted:
        app_stmt = app_stmt.where(Application.is_deleted == False)  # noqa: E712
        prof_stmt = prof_stmt.where(StudentProfile.is_deleted == False)  # noqa: E712

    apps = (await db.execute(app_stmt)).scalars().all()
    profiles = {p.id: p for p in (await db.execute(prof_stmt)).scalars().all()}
    return {
        "applications": [
            {
                "entity_type": "APPLICATION",
                "entity_id": a.id,
                "label": f"{a.application_no} ({profiles[a.student_id].full_name if a.student_id in profiles else ''})",
                "status": a.status,
                "enrollment_no": a.enrollment_no,
                "is_deleted": a.is_deleted,
            }
            for a in apps
        ],
        "otr_profiles": [
            {
                "entity_type": "OTR",
                "entity_id": p.id,
                "label": f"{p.otr_number} - {p.full_name} ({p.domicile_type})",
                "user_id": p.user_id,
                "is_deleted": p.is_deleted,
            }
            for p in profiles.values()
        ],
    }


@router.get("/flows/{entity_type}/{entity_id}")
async def inspect_flow_timeline(
    entity_type: str,
    entity_id: str,
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:flows_inspect")),
    db: AsyncSession = Depends(get_db),
):
    et = entity_type.upper()
    target_ids = [entity_id]
    if et == "APPLICATION":
        app = (await db.execute(select(Application).where(Application.id == entity_id))).scalar_one_or_none()
        if app:
            prof = (await db.execute(select(StudentProfile).where(StudentProfile.id == app.student_id))).scalar_one_or_none()
            if prof:
                target_ids.extend([prof.id, prof.user_id])
    elif et == "OTR":
        prof = (await db.execute(select(StudentProfile).where(StudentProfile.id == entity_id))).scalar_one_or_none()
        if prof:
            target_ids.append(prof.user_id)

    stmt = (
        select(WorkflowAuditEvent)
        .where(WorkflowAuditEvent.entity_id.in_(target_ids))
        .order_by(WorkflowAuditEvent.created_at.asc())
    )
    if not include_deleted:
        stmt = stmt.where(WorkflowAuditEvent.is_deleted == False)  # noqa: E712
    events = (await db.execute(stmt)).scalars().all()

    return {
        "entity_type": et,
        "entity_id": entity_id,
        "steps": [
            {
                "id": e.id,
                "actor_type": e.actor_type,
                "step_name": e.step_name,
                "model_used": e.model_used,
                "latency_ms": e.latency_ms,
                "token_usage": e.token_usage,
                "status": e.status,
                "trace_id": e.trace_id,
                "payload_masked": e.payload_masked,
                "is_deleted": e.is_deleted,
                "created_at": e.created_at.isoformat() if e.created_at else None,
            }
            for e in events
        ],
    }


@router.post("/flows/{entity_type}/{entity_id}/note")
async def add_flow_admin_note(
    entity_type: str,
    entity_id: str,
    body: FlowNoteCreate,
    admin_user: dict = Depends(require_permission("admin:flows_inspect")),
    db: AsyncSession = Depends(get_db),
):
    ev = await record_audit_event(
        db,
        entity_type=entity_type.upper(),
        entity_id=entity_id,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="admin_flow_review_note",
        status=body.status,
        payload={"note": body.note.strip()},
    )
    await db.commit()
    return {"id": ev.id, "message": "Admin note recorded in flow timeline"}


@router.get("/applications")
async def list_admin_student_applications(
    status_filter: str | None = Query(default=None),
    course_id: int | None = Query(default=None),
    stream_id: int | None = Query(default=None),
    domicile_type: str | None = Query(default=None),
    search: str | None = Query(default=None),
    include_deleted: bool = Query(default=True),
    sort_by: str = Query(default="submitted_at"),
    sort_dir: str = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    _: dict = Depends(require_permission("admin:applications_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await list_student_applications(
        db,
        status_filter=status_filter,
        course_id=course_id,
        stream_id=stream_id,
        domicile_type=domicile_type,
        search=search,
        include_deleted=include_deleted,
        sort_by=sort_by,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
    )


@router.get("/applications/{app_id}")
async def get_admin_application_detail(
    app_id: str,
    _: dict = Depends(require_permission("admin:applications_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await fetch_application_detail(db, app_id)


@router.put("/applications/{app_id}/edit-and-resubmit")
async def edit_and_resubmit_admin_application(
    app_id: str,
    body: AdminApplicationEditRequest,
    admin_user: dict = Depends(require_permission("admin:applications_manage")),
    db: AsyncSession = Depends(get_db),
):
    app = (
        await db.execute(
            select(Application).where(Application.id == app_id, Application.is_deleted == False)  # noqa: E712
        )
    ).scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")
    if app.status not in ("UNDER_REVIEW", "APPROVED", "REJECTED") and app.submitted_at is None:
        raise HTTPException(status_code=409, detail="Only submitted applications can be edited and resubmitted")

    profile = (await db.execute(select(StudentProfile).where(StudentProfile.id == app.student_id))).scalar_one()
    snapshot = dict(app.submitted_profile_snapshot or {})
    if not snapshot:
        original_gender = (
            await db.execute(select(MasterGender).where(MasterGender.id == profile.gender_id))
        ).scalar_one()
        original_docs = (
            await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))
        ).scalars().all()
        snapshot = build_submitted_profile_snapshot(profile, original_gender, original_docs)

    course = (
        await db.execute(
            select(MasterCourse).where(
                MasterCourse.id == body.course_id,
                MasterCourse.is_active == True,  # noqa: E712
                MasterCourse.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    stream = (
        await db.execute(
            select(MasterStream).where(
                MasterStream.id == body.stream_id,
                MasterStream.is_active == True,  # noqa: E712
                MasterStream.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    gender = (
        await db.execute(
            select(MasterGender).where(
                MasterGender.id == body.gender_id,
                MasterGender.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    state = (
        await db.execute(
            select(MasterState).where(MasterState.id == body.state_id)
        )
    ).scalar_one_or_none()
    if not course or not stream or not gender or not state:
        raise HTTPException(status_code=400, detail="Invalid or inactive course, stream, gender, or state")

    district = None
    if body.district_id:
        district = (
            await db.execute(
                select(MasterDistrict).where(
                    MasterDistrict.id == body.district_id,
                    MasterDistrict.state_id == state.id,
                    MasterDistrict.is_deleted == False,  # noqa: E712
                )
            )
        ).scalar_one_or_none()
        if not district:
            raise HTTPException(status_code=400, detail="Selected district does not belong to the selected state")
    if state.code == "RJ" and not district:
        raise HTTPException(status_code=400, detail="Rajasthan applicants must select a Rajasthan master district")
    if state.code != "RJ" and not body.district_name_other.strip():
        raise HTTPException(status_code=400, detail="Enter the district name for the selected state")

    duplicate = (
        await db.execute(
            select(Application).where(
                Application.id != app.id,
                Application.student_id == app.student_id,
                Application.course_id == course.id,
                Application.stream_id == stream.id,
                Application.academic_year == app.academic_year,
                Application.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if duplicate:
        raise HTTPException(status_code=409, detail="The student already has an application for this course and stream")

    subjects = (
        await db.execute(
            select(MasterSubject).where(
                MasterSubject.course_id == course.id,
                MasterSubject.id.in_(body.subject_ids),
                MasterSubject.is_active == True,  # noqa: E712
                MasterSubject.is_deleted == False,  # noqa: E712
            )
        )
    ).scalars().all()
    if len(subjects) != len(set(body.subject_ids)):
        raise HTTPException(status_code=400, detail="One or more selected subjects do not belong to the active course")
    if len(body.subject_ids) != len(set(body.subject_ids)):
        raise HTTPException(status_code=400, detail="Duplicate subject selections are not allowed")

    stored_docs = (
        await db.execute(select(OTRDocument).where(OTRDocument.student_id == profile.id))
    ).scalars().all()
    stored_docs_by_id = {document.id: document for document in stored_docs}
    old_snapshot_docs = {
        str(document["id"]): document
        for document in (snapshot.get("documents") or [])
        if isinstance(document, dict) and document.get("id")
    }
    if len(body.document_ids) != len(set(body.document_ids)):
        raise HTTPException(status_code=400, detail="Duplicate document selections are not allowed")
    if any(doc_id not in stored_docs_by_id and doc_id not in old_snapshot_docs for doc_id in body.document_ids):
        raise HTTPException(status_code=400, detail="One or more selected documents are not available to this student")
    selected_documents = []
    for doc_id in body.document_ids:
        document = stored_docs_by_id.get(doc_id)
        if document:
            selected_documents.append(
                {
                    "id": document.id,
                    "doc_category": document.doc_category,
                    "file_name": document.file_name,
                    "storage_key": document.storage_key,
                    "verification_status": document.verification_status,
                    "ocr_confidence": float(document.ocr_confidence) if document.ocr_confidence is not None else None,
                }
            )
        else:
            selected_documents.append(old_snapshot_docs[doc_id])

    schedule = (
        await db.execute(
            select(FormSchedule).where(
                FormSchedule.course_id == course.id,
                FormSchedule.stream_id == stream.id,
                FormSchedule.academic_year == app.academic_year,
                FormSchedule.is_active == True,  # noqa: E712
                FormSchedule.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    if not schedule:
        raise HTTPException(status_code=400, detail="No active form schedule found for this course and stream")
    now = datetime.now(timezone.utc)
    open_date = schedule.open_date if schedule.open_date.tzinfo else schedule.open_date.replace(tzinfo=timezone.utc)
    close_date = schedule.close_date if schedule.close_date.tzinfo else schedule.close_date.replace(tzinfo=timezone.utc)
    if not open_date <= now <= close_date:
        raise HTTPException(status_code=400, detail="The selected course and stream are outside the application window")

    validation = await evaluate_form_against_rules(
        db,
        form_data={
            "domicile_type": body.domicile_type,
            "jan_aadhaar_id": snapshot.get("jan_aadhaar_id"),
            "id_doc_type": snapshot.get("id_doc_type"),
            "full_name": body.full_name,
            "dob": body.dob.isoformat(),
            "gender_id": body.gender_id,
            "photo_storage_key": snapshot.get("photo_storage_key"),
            "address_line1": body.address_line1,
            "state_id": body.state_id,
            "district_id": body.district_id,
            "district_name_other": body.district_name_other,
            "pincode": body.pincode,
            "bank_ifsc": body.bank_ifsc,
            "bank_account_masked": snapshot.get("bank_account_masked"),
        },
        course_id=course.id,
        stream_id=stream.id,
        subject_ids=body.subject_ids,
        doc_count=len(selected_documents),
    )
    if validation["status"] != "PASS":
        warnings = "; ".join(validation.get("warnings") or [])
        raise HTTPException(status_code=400, detail=f"Application must pass validation before resubmission. {warnings}")

    breakdown = calculate_application_fee(
        gender_code=gender.code,
        is_gender_fee_exempt=gender.is_fee_exempt,
        base_fee=Decimal(course.base_fee),
        theory_subject_fee=Decimal(course.theory_subject_fee),
        practical_subject_fee=Decimal(course.practical_subject_fee),
        subjects=[
            {"id": subject.id, "code": subject.code, "name": subject.name, "subject_type": subject.subject_type}
            for subject in subjects
        ],
        domicile_type=body.domicile_type,
        now=now,
        open_date=schedule.open_date,
        normal_close_date=schedule.normal_close_date,
        late_fee_start_date=schedule.late_fee_start_date,
        close_date=schedule.close_date,
        late_fee_type=schedule.late_fee_type,
        late_fee_amount=Decimal(schedule.late_fee_amount),
        apply_late_fee_to_exempt=bool(schedule.apply_late_fee_to_exempt),
    )

    updated_snapshot = {
        **snapshot,
        "full_name": body.full_name.strip(),
        "father_name": body.father_name.strip(),
        "mother_name": body.mother_name.strip(),
        "date_of_birth": body.dob.isoformat(),
        "gender_id": gender.id,
        "gender_label": gender.label,
        "domicile": body.domicile_type,
        "category": body.category.strip(),
        "mobile": body.mobile.strip(),
        "address_line1": body.address_line1.strip(),
        "address_line2": body.address_line2.strip(),
        "state_id": state.id,
        "district_id": district.id if district else None,
        "district_name_other": body.district_name_other.strip(),
        "pincode": body.pincode,
        "bank_account_holder": body.bank_account_holder.strip(),
        "bank_name": body.bank_name.strip(),
        "bank_ifsc": body.bank_ifsc.strip().upper(),
        "documents": selected_documents,
    }

    previous_status = app.status
    app.course_id = course.id
    app.stream_id = stream.id
    app.status = "UNDER_REVIEW"
    app.submitted_at = now
    app.enrollment_no = None
    app.reviewed_by = None
    app.reviewed_at = None
    app.review_remarks = None
    app.submitted_profile_snapshot = updated_snapshot
    app.is_fee_exempt = breakdown.is_exempt
    app.exemption_reason = breakdown.exemption_reason
    app.base_fee = breakdown.base_fee
    app.theory_fee_total = breakdown.theory_fee_total
    app.practical_fee_total = breakdown.practical_fee_total
    app.late_fee = breakdown.late_fee
    app.fee_window_status = breakdown.fee_window_status
    app.total_fee = breakdown.grand_total

    old_subjects = (
        await db.execute(select(ApplicationSubject).where(ApplicationSubject.application_id == app.id))
    ).scalars().all()
    for old_subject in old_subjects:
        await db.delete(old_subject)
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
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="admin_edited_and_resubmitted_application",
        status="SUCCESS",
        payload={
            "previous_status": previous_status,
            "status": app.status,
            "course_id": course.id,
            "stream_id": stream.id,
            "subject_ids": body.subject_ids,
            "document_ids": body.document_ids,
            "total_fee": float(breakdown.grand_total),
            "remarks": body.remarks.strip(),
        },
    )
    await db.commit()
    await db.refresh(app)
    return {
        "id": app.id,
        "application_no": app.application_no,
        "status": app.status,
        "total_fee": float(app.total_fee),
        "fee_window_status": app.fee_window_status,
        "message": "Application updated by admin and resubmitted for operator verification",
    }


@router.post("/applications/{app_id}/ai-inspect")
async def ai_inspect_admin_application(
    app_id: str,
    admin_user: dict = Depends(require_permission("admin:applications_manage")),
    db: AsyncSession = Depends(get_db),
):
    res = await inspect_application_with_ai(
        db,
        app_id=app_id,
        actor_id=admin_user["sub"],
        actor_role="admin",
    )
    if res.get("error"):
        raise HTTPException(status_code=404, detail=res["error"])
    return res


@router.post("/applications/{app_id}/decision")
async def decide_admin_application(
    app_id: str,
    body: AdminApplicationDecision,
    admin_user: dict = Depends(require_permission("admin:applications_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await apply_application_decision(
        db,
        app_id=app_id,
        decision=body.decision,
        remarks=body.remarks,
        actor_id=admin_user["sub"],
        actor_type="ADMIN",
    )


@router.delete("/applications/{app_id}")
async def soft_delete_application(
    app_id: str,
    admin_user: dict = Depends(require_permission("admin:flows_inspect")),
    db: AsyncSession = Depends(get_db),
):
    return await _soft_delete_row(db, Application, app_id, "Application", admin_user["sub"])


@router.post("/applications/{app_id}/restore")
async def restore_application(
    app_id: str,
    admin_user: dict = Depends(require_permission("admin:flows_inspect")),
    db: AsyncSession = Depends(get_db),
):
    return await _restore_row(db, Application, app_id, "Application", admin_user["sub"])


# ---------------- 5. Master Data & Schedules Full CRUD + Soft Delete ----------------
@router.get("/masters/all")
async def list_all_masters_admin(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    def _q(model, order_col):
        s = select(model).order_by(model.is_deleted.asc(), order_col)
        return s if include_deleted else s.where(model.is_deleted == False)  # noqa: E712

    courses = (await db.execute(_q(MasterCourse, MasterCourse.id))).scalars().all()
    subjects = (await db.execute(_q(MasterSubject, MasterSubject.id))).scalars().all()
    streams = (await db.execute(_q(MasterStream, MasterStream.id))).scalars().all()
    genders = (await db.execute(_q(MasterGender, MasterGender.id))).scalars().all()
    schedules = (await db.execute(_q(FormSchedule, FormSchedule.id))).scalars().all()
    doc_reqs = (await db.execute(_q(CourseDocumentRequirement, CourseDocumentRequirement.id))).scalars().all()
    course_code_map = {c.id: c.code for c in courses}
    rj = (await db.execute(select(MasterState).where(MasterState.code == "RJ"))).scalar_one_or_none()
    districts = []
    if rj:
        d_stmt = select(MasterDistrict).where(MasterDistrict.state_id == rj.id).order_by(MasterDistrict.is_deleted.asc(), MasterDistrict.name)
        if not include_deleted:
            d_stmt = d_stmt.where(MasterDistrict.is_deleted == False)  # noqa: E712
        districts = (await db.execute(d_stmt)).scalars().all()

    now = datetime.now(timezone.utc)

    def _is_open(sch: FormSchedule) -> bool:
        od = sch.open_date if sch.open_date.tzinfo else sch.open_date.replace(tzinfo=timezone.utc)
        cd = sch.close_date if sch.close_date.tzinfo else sch.close_date.replace(tzinfo=timezone.utc)
        return not sch.is_deleted and sch.is_active and (od <= now <= cd)

    return {
        "courses": [
            {
                "id": c.id,
                "code": c.code,
                "name": c.name,
                "base_fee": float(c.base_fee),
                "theory_subject_fee": float(c.theory_subject_fee),
                "practical_subject_fee": float(c.practical_subject_fee),
                "is_active": c.is_active,
                "is_deleted": c.is_deleted,
            }
            for c in courses
        ],
        "subjects": [
            {
                "id": s.id,
                "course_id": s.course_id,
                "code": s.code,
                "name": s.name,
                "subject_type": s.subject_type,
                "is_active": s.is_active,
                "is_deleted": s.is_deleted,
            }
            for s in subjects
        ],
        "streams": [
            {"id": st.id, "code": st.code, "label": st.label, "is_active": st.is_active, "is_deleted": st.is_deleted}
            for st in streams
        ],
        "genders": [
            {"id": g.id, "code": g.code, "label": g.label, "is_fee_exempt": g.is_fee_exempt, "is_deleted": g.is_deleted}
            for g in genders
        ],
        "schedules": [
            {
                "id": sch.id,
                "course_id": sch.course_id,
                "stream_id": sch.stream_id,
                "academic_year": sch.academic_year,
                "open_date": sch.open_date.isoformat(),
                "normal_close_date": sch.normal_close_date.isoformat() if sch.normal_close_date else None,
                "late_fee_start_date": sch.late_fee_start_date.isoformat() if sch.late_fee_start_date else None,
                "close_date": sch.close_date.isoformat(),
                "late_fee_type": sch.late_fee_type,
                "late_fee_amount": float(sch.late_fee_amount),
                "apply_late_fee_to_exempt": sch.apply_late_fee_to_exempt,
                "fee_window_status": evaluate_schedule_late_fee(
                    now=now,
                    open_date=sch.open_date,
                    normal_close_date=sch.normal_close_date,
                    late_fee_start_date=sch.late_fee_start_date,
                    close_date=sch.close_date,
                    late_fee_type=sch.late_fee_type,
                    late_fee_amount=Decimal(sch.late_fee_amount),
                )[0],
                "is_active": sch.is_active,
                "is_currently_open": _is_open(sch),
                "is_deleted": sch.is_deleted,
            }
            for sch in schedules
        ],
        "rajasthan_districts": [
            {"id": d.id, "code": d.code, "name": d.name, "is_active": d.is_active, "is_deleted": d.is_deleted}
            for d in districts
        ],
        "course_document_requirements": [
            {
                "id": r.id,
                "course_id": r.course_id,
                "course_code": course_code_map.get(r.course_id, "ALL") if r.course_id else "ALL",
                "doc_category": r.doc_category,
                "doc_label": r.doc_label,
                "eligibility_rule_text": r.eligibility_rule_text,
                "accepted_qualifications": r.accepted_qualifications or [],
                "is_mandatory": r.is_mandatory,
                "allowed_formats": r.allowed_formats,
                "max_size_mb": r.max_size_mb,
                "is_active": r.is_active,
                "is_deleted": r.is_deleted,
            }
            for r in doc_reqs
        ],
    }


@router.post("/masters/courses")
async def create_course(body: CourseCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    course = MasterCourse(
        code=body.code.strip().upper(),
        name=body.name.strip(),
        base_fee=body.base_fee,
        theory_subject_fee=body.theory_subject_fee,
        practical_subject_fee=body.practical_subject_fee,
        is_active=body.is_active,
    )
    db.add(course)
    await db.commit()
    await db.refresh(course)
    return {"id": course.id, "code": course.code, "name": course.name}


@router.put("/masters/courses/{course_id}")
async def update_course(course_id: int, body: CourseCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    course = (await db.execute(select(MasterCourse).where(MasterCourse.id == course_id))).scalar_one_or_none()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")
    course.code = body.code.strip().upper()
    course.name = body.name.strip()
    course.base_fee = body.base_fee
    course.theory_subject_fee = body.theory_subject_fee
    course.practical_subject_fee = body.practical_subject_fee
    course.is_active = body.is_active
    await db.commit()
    return {"message": "Course updated"}


@router.delete("/masters/courses/{course_id}")
async def soft_delete_course(course_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, MasterCourse, course_id, "Course", admin_user["sub"])


@router.post("/masters/courses/{course_id}/restore")
async def restore_course(course_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, MasterCourse, course_id, "Course", admin_user["sub"])


@router.post("/masters/subjects")
async def create_subject(body: SubjectCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    stype = body.subject_type.upper()
    if stype not in ("THEORY", "PRACTICAL", "BOTH"):
        raise HTTPException(status_code=400, detail="subject_type must be THEORY, PRACTICAL, or BOTH")
    sub = MasterSubject(course_id=body.course_id, code=body.code.strip().upper(), name=body.name.strip(), subject_type=stype, is_active=body.is_active)
    db.add(sub)
    await db.commit()
    await db.refresh(sub)
    return {"id": sub.id, "code": sub.code, "name": sub.name, "subject_type": sub.subject_type}


@router.put("/masters/subjects/{subject_id}")
async def update_subject(subject_id: int, body: SubjectCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    sub = (await db.execute(select(MasterSubject).where(MasterSubject.id == subject_id))).scalar_one_or_none()
    if not sub:
        raise HTTPException(status_code=404, detail="Subject not found")
    sub.course_id = body.course_id
    sub.code = body.code.strip().upper()
    sub.name = body.name.strip()
    sub.subject_type = body.subject_type.upper()
    sub.is_active = body.is_active
    await db.commit()
    return {"message": "Subject updated"}


@router.delete("/masters/subjects/{subject_id}")
async def soft_delete_subject(subject_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, MasterSubject, subject_id, "Subject", admin_user["sub"])


@router.post("/masters/subjects/{subject_id}/restore")
async def restore_subject(subject_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, MasterSubject, subject_id, "Subject", admin_user["sub"])


@router.post("/masters/streams")
async def create_stream(body: StreamCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    st = MasterStream(code=body.code.strip().upper(), label=body.label.strip(), is_active=body.is_active)
    db.add(st)
    await db.commit()
    await db.refresh(st)
    return {"id": st.id, "code": st.code, "label": st.label}


@router.put("/masters/streams/{stream_id}")
async def update_stream(stream_id: int, body: StreamCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    st = (await db.execute(select(MasterStream).where(MasterStream.id == stream_id))).scalar_one_or_none()
    if not st:
        raise HTTPException(status_code=404, detail="Stream not found")
    st.code = body.code.strip().upper()
    st.label = body.label.strip()
    st.is_active = body.is_active
    await db.commit()
    return {"message": "Stream updated"}


@router.delete("/masters/streams/{stream_id}")
async def soft_delete_stream(stream_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, MasterStream, stream_id, "Stream", admin_user["sub"])


@router.post("/masters/streams/{stream_id}/restore")
async def restore_stream(stream_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, MasterStream, stream_id, "Stream", admin_user["sub"])


@router.post("/masters/genders")
async def create_gender(body: GenderCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    g = MasterGender(code=body.code.strip().upper(), label=body.label.strip(), is_fee_exempt=body.is_fee_exempt)
    db.add(g)
    await db.commit()
    await db.refresh(g)
    return {"id": g.id, "code": g.code, "label": g.label}


@router.put("/masters/genders/{gender_id}")
async def update_gender(gender_id: int, body: GenderCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    g = (await db.execute(select(MasterGender).where(MasterGender.id == gender_id))).scalar_one_or_none()
    if not g:
        raise HTTPException(status_code=404, detail="Gender not found")
    g.code = body.code.strip().upper()
    g.label = body.label.strip()
    g.is_fee_exempt = body.is_fee_exempt
    await db.commit()
    return {"message": "Gender updated"}


@router.delete("/masters/genders/{gender_id}")
async def soft_delete_gender(gender_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, MasterGender, gender_id, "Gender", admin_user["sub"])


@router.post("/masters/genders/{gender_id}/restore")
async def restore_gender(gender_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, MasterGender, gender_id, "Gender", admin_user["sub"])


@router.post("/masters/schedules")
async def upsert_schedule(body: ScheduleCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    if body.close_date <= body.open_date:
        raise HTTPException(status_code=400, detail="close_date must be after open_date")
    ltype = body.late_fee_type.upper().strip()
    if ltype not in ("FIXED", "PER_DAY"):
        raise HTTPException(status_code=400, detail="late_fee_type must be FIXED or PER_DAY")
    existing = (
        await db.execute(
            select(FormSchedule).where(
                FormSchedule.course_id == body.course_id,
                FormSchedule.stream_id == body.stream_id,
                FormSchedule.academic_year == body.academic_year,
            )
        )
    ).scalar_one_or_none()
    if existing:
        existing.open_date = body.open_date
        existing.normal_close_date = body.normal_close_date or body.close_date
        existing.late_fee_start_date = body.late_fee_start_date or body.normal_close_date or body.close_date
        existing.close_date = body.close_date
        existing.late_fee_type = ltype
        existing.late_fee_amount = body.late_fee_amount
        existing.apply_late_fee_to_exempt = body.apply_late_fee_to_exempt
        existing.is_active = body.is_active
        existing.is_deleted = False
        existing.deleted_at = None
        sch = existing
    else:
        sch = FormSchedule(
            course_id=body.course_id,
            stream_id=body.stream_id,
            academic_year=body.academic_year,
            open_date=body.open_date,
            normal_close_date=body.normal_close_date or body.close_date,
            late_fee_start_date=body.late_fee_start_date or body.normal_close_date or body.close_date,
            close_date=body.close_date,
            late_fee_type=ltype,
            late_fee_amount=body.late_fee_amount,
            apply_late_fee_to_exempt=body.apply_late_fee_to_exempt,
            is_active=body.is_active,
        )
        db.add(sch)
    await db.commit()
    await db.refresh(sch)
    return {"id": sch.id, "message": "Course-Stream schedule & late-fee settings saved"}


@router.put("/masters/schedules/{schedule_id}")
async def update_schedule(schedule_id: int, body: ScheduleCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    if body.close_date <= body.open_date:
        raise HTTPException(status_code=400, detail="close_date must be after open_date")
    ltype = body.late_fee_type.upper().strip()
    if ltype not in ("FIXED", "PER_DAY"):
        raise HTTPException(status_code=400, detail="late_fee_type must be FIXED or PER_DAY")
    sch = (await db.execute(select(FormSchedule).where(FormSchedule.id == schedule_id))).scalar_one_or_none()
    if not sch:
        raise HTTPException(status_code=404, detail="Schedule not found")
    sch.course_id = body.course_id
    sch.stream_id = body.stream_id
    sch.academic_year = body.academic_year
    sch.open_date = body.open_date
    sch.normal_close_date = body.normal_close_date or body.close_date
    sch.late_fee_start_date = body.late_fee_start_date or body.normal_close_date or body.close_date
    sch.close_date = body.close_date
    sch.late_fee_type = ltype
    sch.late_fee_amount = body.late_fee_amount
    sch.apply_late_fee_to_exempt = body.apply_late_fee_to_exempt
    sch.is_active = body.is_active
    await db.commit()
    return {"message": "Schedule & late-fee settings updated"}


@router.delete("/masters/schedules/{schedule_id}")
async def soft_delete_schedule(schedule_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, FormSchedule, schedule_id, "Schedule", admin_user["sub"])


@router.post("/masters/schedules/{schedule_id}/restore")
async def restore_schedule(schedule_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, FormSchedule, schedule_id, "Schedule", admin_user["sub"])


@router.post("/masters/rajasthan-districts")
async def add_rajasthan_district(body: DistrictCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    rj = (await db.execute(select(MasterState).where(MasterState.code == "RJ"))).scalar_one_or_none()
    if not rj:
        raise HTTPException(status_code=404, detail="Rajasthan state master missing")
    dist = MasterDistrict(state_id=rj.id, code=body.code.strip().upper(), name=body.name.strip(), is_active=body.is_active)
    db.add(dist)
    await db.commit()
    await db.refresh(dist)
    return {"id": dist.id, "code": dist.code, "name": dist.name}


@router.put("/masters/rajasthan-districts/{district_id}")
async def update_rajasthan_district(district_id: int, body: DistrictCreateUpdate, _: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    dist = (await db.execute(select(MasterDistrict).where(MasterDistrict.id == district_id))).scalar_one_or_none()
    if not dist:
        raise HTTPException(status_code=404, detail="District not found")
    dist.code = body.code.strip().upper()
    dist.name = body.name.strip()
    dist.is_active = body.is_active
    await db.commit()
    return {"message": "District updated"}


@router.delete("/masters/rajasthan-districts/{district_id}")
async def soft_delete_district(district_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, MasterDistrict, district_id, "District", admin_user["sub"])


@router.post("/masters/rajasthan-districts/{district_id}/restore")
async def restore_district(district_id: int, admin_user: dict = Depends(require_permission("admin:masters_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, MasterDistrict, district_id, "District", admin_user["sub"])


class DocumentRequirementCreateUpdate(BaseModel):
    course_id: int | None = None
    doc_category: str = Field(min_length=2, max_length=60)
    doc_label: str = Field(min_length=2, max_length=160)
    eligibility_rule_text: str = ""
    accepted_qualifications: list[str] = Field(default_factory=list)
    is_mandatory: bool = True
    allowed_formats: str = "PDF, JPG, PNG, WEBP"
    max_size_mb: int = Field(default=5, ge=1, le=20)
    is_active: bool = True


async def _sync_doc_req_to_knowledge(db: AsyncSession, req: CourseDocumentRequirement, course_code: str) -> None:
    try:
        from app.services.rag_engine import ingest_knowledge_chunk

        req_label = "MANDATORY" if req.is_mandatory else "OPTIONAL"
        quals = ", ".join(req.accepted_qualifications or []) or "All eligible students"
        await ingest_knowledge_chunk(
            db,
            source_type="COURSE_DOC_REQ",
            source_id=f"DOCREQ-{req.id}",
            title=f"{course_code} Required Supporting Document: {req.doc_label}",
            content=(
                f"Course: {course_code} | Document Category: {req.doc_category} ({req.doc_label}) | "
                f"Requirement: {req_label} | Accepted Qualifications: {quals} | "
                f"Eligibility Rule: {req.eligibility_rule_text} | Formats: {req.allowed_formats} (Max {req.max_size_mb} MB)"
            ),
        )
    except Exception:
        pass


@router.get("/masters/document-requirements")
async def list_document_requirements(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(CourseDocumentRequirement).order_by(
        CourseDocumentRequirement.is_deleted.asc(),
        CourseDocumentRequirement.course_id.asc(),
        CourseDocumentRequirement.id.asc(),
    )
    if not include_deleted:
        stmt = stmt.where(CourseDocumentRequirement.is_deleted == False)  # noqa: E712
    rows = (await db.execute(stmt)).scalars().all()
    courses = {c.id: c.code for c in (await db.execute(select(MasterCourse))).scalars().all()}
    return [
        {
            "id": r.id,
            "course_id": r.course_id,
            "course_code": courses.get(r.course_id, "ALL") if r.course_id else "ALL",
            "doc_category": r.doc_category,
            "doc_label": r.doc_label,
            "eligibility_rule_text": r.eligibility_rule_text,
            "accepted_qualifications": r.accepted_qualifications or [],
            "is_mandatory": r.is_mandatory,
            "allowed_formats": r.allowed_formats,
            "max_size_mb": r.max_size_mb,
            "is_active": r.is_active,
            "is_deleted": r.is_deleted,
        }
        for r in rows
    ]


@router.post("/masters/document-requirements")
async def create_document_requirement(
    body: DocumentRequirementCreateUpdate,
    admin_user: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    course_code = "ALL"
    if body.course_id is not None:
        crs = (await db.execute(select(MasterCourse).where(MasterCourse.id == body.course_id))).scalar_one_or_none()
        if not crs:
            raise HTTPException(status_code=404, detail="Selected course not found")
        course_code = crs.code
    req = CourseDocumentRequirement(
        course_id=body.course_id,
        doc_category=body.doc_category.strip().upper().replace(" ", "_"),
        doc_label=body.doc_label.strip(),
        eligibility_rule_text=(body.eligibility_rule_text or "").strip(),
        accepted_qualifications=[q.strip().upper() for q in body.accepted_qualifications if q.strip()],
        is_mandatory=body.is_mandatory,
        allowed_formats=body.allowed_formats.strip() or "PDF, JPG, PNG, WEBP",
        max_size_mb=body.max_size_mb,
        is_active=body.is_active,
    )
    db.add(req)
    await db.flush()
    await _sync_doc_req_to_knowledge(db, req, course_code)
    await record_audit_event(
        db,
        entity_type="COURSE_DOC_REQ",
        entity_id=str(req.id),
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="create_document_requirement",
        status="SUCCESS",
        payload={"course_code": course_code, "doc_category": req.doc_category, "is_mandatory": req.is_mandatory},
    )
    await db.commit()
    await db.refresh(req)
    return {"id": req.id, "course_code": course_code, "doc_category": req.doc_category, "message": "Document requirement created"}


@router.put("/masters/document-requirements/{req_id}")
async def update_document_requirement(
    req_id: int,
    body: DocumentRequirementCreateUpdate,
    admin_user: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    req = (await db.execute(select(CourseDocumentRequirement).where(CourseDocumentRequirement.id == req_id))).scalar_one_or_none()
    if not req:
        raise HTTPException(status_code=404, detail="Document requirement not found")
    course_code = "ALL"
    if body.course_id is not None:
        crs = (await db.execute(select(MasterCourse).where(MasterCourse.id == body.course_id))).scalar_one_or_none()
        if not crs:
            raise HTTPException(status_code=404, detail="Selected course not found")
        course_code = crs.code
    req.course_id = body.course_id
    req.doc_category = body.doc_category.strip().upper().replace(" ", "_")
    req.doc_label = body.doc_label.strip()
    req.eligibility_rule_text = (body.eligibility_rule_text or "").strip()
    req.accepted_qualifications = [q.strip().upper() for q in body.accepted_qualifications if q.strip()]
    req.is_mandatory = body.is_mandatory
    req.allowed_formats = body.allowed_formats.strip() or "PDF, JPG, PNG, WEBP"
    req.max_size_mb = body.max_size_mb
    req.is_active = body.is_active
    await _sync_doc_req_to_knowledge(db, req, course_code)
    await record_audit_event(
        db,
        entity_type="COURSE_DOC_REQ",
        entity_id=str(req.id),
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_document_requirement",
        status="SUCCESS",
        payload={"course_code": course_code, "doc_category": req.doc_category, "is_mandatory": req.is_mandatory},
    )
    await db.commit()
    return {"message": "Document requirement updated"}


@router.delete("/masters/document-requirements/{req_id}")
async def soft_delete_document_requirement(
    req_id: int,
    admin_user: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await _soft_delete_row(db, CourseDocumentRequirement, req_id, "Document Requirement", admin_user["sub"])


@router.post("/masters/document-requirements/{req_id}/restore")
async def restore_document_requirement(
    req_id: int,
    admin_user: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await _restore_row(db, CourseDocumentRequirement, req_id, "Document Requirement", admin_user["sub"])


# ---------------- 6. Student OTRs & SEO CRUD + Soft Delete ----------------
@router.get("/students/otr")
async def list_all_student_otrs(
    search: str | None = Query(default=None),
    domicile_type: str | None = Query(default=None),
    include_deleted: bool = Query(default=True),
    sort_by: str = Query(default="created_at"),
    sort_dir: str = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    _: dict = Depends(require_permission("admin:seo_manage")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(StudentProfile)
    if domicile_type:
        stmt = stmt.where(StudentProfile.domicile_type == domicile_type)
    if not include_deleted:
        stmt = stmt.where(StudentProfile.is_deleted == False)  # noqa: E712
    profiles = (await db.execute(stmt)).scalars().all()
    rows = []
    for p in profiles:
        if search:
            q = search.strip().lower()
            if q not in p.full_name.lower() and q not in p.otr_number.lower():
                continue
        rows.append(
            {
                "id": p.id,
                "otr_number": p.otr_number,
                "full_name": p.full_name,
                "domicile_type": p.domicile_type,
                "jan_aadhaar_sync_mode": p.jan_aadhaar_sync_mode,
                "is_kyc_verified": p.is_kyc_verified,
                "is_deleted": p.is_deleted,
                "deleted_at": p.deleted_at.isoformat() if p.deleted_at else None,
                "created_at": p.created_at.isoformat() if p.created_at else "",
            }
        )
    reverse = sort_dir.lower() != "asc"
    key_name = sort_by if sort_by in {"otr_number", "full_name", "domicile_type", "created_at"} else "created_at"
    rows.sort(key=lambda r: r.get(key_name) or "", reverse=reverse)
    total = len(rows)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * page_size
    return {
        "items": rows[start : start + page_size],
        "total": total,
        "page": safe_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@router.put("/students/otr/{profile_id}")
async def admin_update_student_otr(
    profile_id: str,
    body: AdminOTRUpdate,
    _: dict = Depends(require_permission("admin:seo_manage")),
    db: AsyncSession = Depends(get_db),
):
    prof = (await db.execute(select(StudentProfile).where(StudentProfile.id == profile_id))).scalar_one_or_none()
    if not prof:
        raise HTTPException(status_code=404, detail="OTR profile not found")
    if body.full_name is not None:
        prof.full_name = body.full_name.strip()
    if body.domicile_type is not None and body.domicile_type in ("RAJASTHAN", "OUT_OF_RAJASTHAN"):
        prof.domicile_type = body.domicile_type
    if body.is_kyc_verified is not None:
        prof.is_kyc_verified = body.is_kyc_verified
    await db.commit()
    return {"message": "OTR profile updated"}


@router.delete("/students/otr/{profile_id}")
async def soft_delete_student_otr(profile_id: str, admin_user: dict = Depends(require_permission("admin:seo_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, StudentProfile, profile_id, "Student OTR", admin_user["sub"])


@router.post("/students/otr/{profile_id}/restore")
async def restore_student_otr(profile_id: str, admin_user: dict = Depends(require_permission("admin:seo_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, StudentProfile, profile_id, "Student OTR", admin_user["sub"])


@router.post("/students/register")
async def admin_register_student_behalf(
    body: AdminRegisterStudentRequest,
    admin_user: dict = Depends(require_permission("admin:users_manage")),
    db: AsyncSession = Depends(get_db),
):
    """Allow Admin to register a student account and optional Master OTR profile on behalf of a student."""
    import uuid
    from datetime import date as _date

    clean_email = body.email.strip().lower()
    if (await db.execute(select(User).where(User.email == clean_email))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Email already registered")

    u = User(
        email=clean_email,
        full_name=body.full_name.strip(),
        password_hash=hash_password(body.password),
        role="student",
        is_active=True,
    )
    db.add(u)
    await db.flush()

    otr_number: str | None = None
    if body.create_otr_profile:
        domicile = body.domicile_type.upper()
        if domicile not in ("RAJASTHAN", "OUT_OF_RAJASTHAN"):
            domicile = "RAJASTHAN"
        state = (
            (await db.execute(select(MasterState).where(MasterState.id == body.state_id))).scalar_one_or_none()
            if body.state_id
            else (await db.execute(select(MasterState).where(MasterState.code == ("RJ" if domicile == "RAJASTHAN" else "DL")))).scalar_one_or_none()
        )
        gender = (
            (await db.execute(select(MasterGender).where(MasterGender.id == body.gender_id))).scalar_one_or_none()
            if body.gender_id
            else (await db.execute(select(MasterGender).order_by(MasterGender.id.asc()))).scalars().first()
        )
        district_id = body.district_id
        if state and state.code == "RJ" and not district_id:
            dist = (await db.execute(select(MasterDistrict).where(MasterDistrict.state_id == state.id))).scalars().first()
            district_id = dist.id if dist else None

        otr_number = f"OTR{get_settings().RUNNING_YEAR}{uuid.uuid4().hex[:6].upper()}"
        prof = StudentProfile(
            user_id=u.id,
            otr_number=otr_number,
            domicile_type=domicile,
            jan_aadhaar_id=body.jan_aadhaar_id if domicile == "RAJASTHAN" else None,
            jan_aadhaar_sync_mode="ADMIN_CREATED" if domicile == "RAJASTHAN" else None,
            id_doc_type="JAN_AADHAAR" if domicile == "RAJASTHAN" else "AADHAAR",
            id_doc_number_masked=mask_sensitive_value(body.jan_aadhaar_id or "0000"),
            full_name=body.full_name.strip(),
            dob=_date.fromisoformat(body.dob[:10]),
            gender_id=gender.id if gender else 1,
            mobile=body.mobile,
            photo_storage_key=f"{u.id}/live_photo/admin_registered_placeholder.png",
            address_line1=body.address_line1.strip(),
            state_id=state.id if state else 1,
            district_id=district_id if (state and state.code == "RJ") else None,
            district_name_other=body.district_name_other if (not state or state.code != "RJ") else None,
            pincode=body.pincode.strip(),
            is_kyc_verified=True,
        )
        db.add(prof)

    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=u.id,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="admin_register_student",
        status="SUCCESS",
        payload={"email": clean_email, "otr_number": otr_number},
    )
    await db.commit()
    return {
        "user_id": u.id,
        "email": clean_email,
        "full_name": u.full_name,
        "otr_number": otr_number,
        "message": "Student registered successfully" + (f" (OTR: {otr_number})" if otr_number else ""),
    }


# ---------------- 6B. Dynamic Validation Rules (Vector-Synced) ----------------
@router.post("/rules/prompt-preview")
async def preview_validation_rule_prompt(
    body: RulePromptPreviewRequest,
    _: dict = Depends(require_permission("admin:masters_manage")),
):
    try:
        config = compile_admin_rule_prompt(body.rule_code, body.prompt)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"rule_config": config}


@router.get("/rules")
async def list_validation_rules(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(ValidationRuleConfig).order_by(ValidationRuleConfig.is_deleted.asc(), ValidationRuleConfig.id.asc())
    if not include_deleted:
        stmt = stmt.where(ValidationRuleConfig.is_deleted == False)  # noqa: E712
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": r.id,
            "rule_code": r.rule_code,
            "category": r.category,
            "title": r.title,
            "description": r.description,
            "rule_config": r.rule_config,
            "is_enabled": r.is_enabled,
            "is_deleted": r.is_deleted,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in rows
    ]


@router.post("/rules")
async def create_or_upsert_rule(
    body: ValidationRuleUpsert,
    admin_user: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    code = body.rule_code.strip().upper().replace(" ", "_")
    try:
        compiled_config = compile_admin_rule_prompt(code, body.description)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if body.rule_config != compiled_config:
        raise HTTPException(
            status_code=400,
            detail="Rule settings must match the deterministic preview generated from the English description.",
        )
    existing = (await db.execute(select(ValidationRuleConfig).where(ValidationRuleConfig.rule_code == code))).scalar_one_or_none()
    if existing:
        existing.category = body.category.strip().upper()
        existing.title = body.title.strip()
        existing.description = body.description.strip()
        existing.rule_config = body.rule_config
        existing.is_enabled = body.is_enabled
        existing.is_deleted = False
        existing.deleted_at = None
        rule = existing
    else:
        rule = ValidationRuleConfig(
            rule_code=code,
            category=body.category.strip().upper(),
            title=body.title.strip(),
            description=body.description.strip(),
            rule_config=body.rule_config,
            is_enabled=body.is_enabled,
        )
        db.add(rule)
        await db.flush()

    await sync_rule_to_vector_index(db, rule)
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=code,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="upsert_validation_rule_vector",
        status="SUCCESS",
        payload={"rule_code": code, "category": rule.category, "is_enabled": rule.is_enabled},
    )
    await db.commit()
    return {"id": rule.id, "rule_code": rule.rule_code, "message": "Rule saved and synced to knowledge vectors"}


@router.put("/rules/{rule_id}")
async def update_validation_rule(
    rule_id: int,
    body: ValidationRuleUpsert,
    admin_user: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    rule = (await db.execute(select(ValidationRuleConfig).where(ValidationRuleConfig.id == rule_id))).scalar_one_or_none()
    if not rule:
        raise HTTPException(status_code=404, detail="Rule not found")
    try:
        compiled_config = compile_admin_rule_prompt(rule.rule_code, body.description)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if body.rule_config != compiled_config:
        raise HTTPException(
            status_code=400,
            detail="Rule settings must match the deterministic preview generated from the English description.",
        )
    rule.category = body.category.strip().upper()
    rule.title = body.title.strip()
    rule.description = body.description.strip()
    rule.rule_config = body.rule_config
    rule.is_enabled = body.is_enabled
    await sync_rule_to_vector_index(db, rule)
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=rule.rule_code,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_validation_rule_vector",
        status="SUCCESS",
        payload={"rule_code": rule.rule_code, "is_enabled": rule.is_enabled},
    )
    await db.commit()
    return {"message": "Rule updated and synced to knowledge vectors", "id": rule.id}


@router.delete("/rules/{rule_id}")
async def soft_delete_rule(
    rule_id: int,
    admin_user: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    res = await _soft_delete_row(db, ValidationRuleConfig, rule_id, "Validation Rule", admin_user["sub"])
    rule = (await db.execute(select(ValidationRuleConfig).where(ValidationRuleConfig.id == rule_id))).scalar_one_or_none()
    if rule:
        await sync_rule_to_vector_index(db, rule)
        await db.commit()
    return res


@router.post("/rules/{rule_id}/restore")
async def restore_rule(
    rule_id: int,
    admin_user: dict = Depends(require_permission("admin:masters_manage")),
    db: AsyncSession = Depends(get_db),
):
    res = await _restore_row(db, ValidationRuleConfig, rule_id, "Validation Rule", admin_user["sub"])
    rule = (await db.execute(select(ValidationRuleConfig).where(ValidationRuleConfig.id == rule_id))).scalar_one_or_none()
    if rule:
        await sync_rule_to_vector_index(db, rule)
        await db.commit()
    return res


@router.get("/seo")
async def list_seo_configs(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:seo_manage")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(SEOConfig).order_by(SEOConfig.is_deleted.asc(), SEOConfig.route_path)
    if not include_deleted:
        stmt = stmt.where(SEOConfig.is_deleted == False)  # noqa: E712
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": r.id,
            "route_path": r.route_path,
            "meta_title": r.meta_title,
            "meta_desc": r.meta_desc,
            "keywords": r.keywords,
            "og_image_url": r.og_image_url,
            "robots_index": r.robots_index,
            "is_deleted": r.is_deleted,
            "deleted_at": r.deleted_at.isoformat() if r.deleted_at else None,
        }
        for r in rows
    ]


@router.put("/seo")
async def upsert_seo_config(
    body: SEOUpsert,
    admin_user: dict = Depends(require_permission("admin:seo_manage")),
    db: AsyncSession = Depends(get_db),
):
    existing = (await db.execute(select(SEOConfig).where(SEOConfig.route_path == body.route_path))).scalar_one_or_none()
    if existing:
        existing.meta_title = body.meta_title
        existing.meta_desc = body.meta_desc
        existing.keywords = body.keywords
        existing.og_image_url = body.og_image_url
        existing.robots_index = body.robots_index
        existing.is_deleted = False
        existing.deleted_at = None
    else:
        db.add(
            SEOConfig(
                route_path=body.route_path,
                meta_title=body.meta_title,
                meta_desc=body.meta_desc,
                keywords=body.keywords,
                og_image_url=body.og_image_url,
                robots_index=body.robots_index,
            )
        )
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=body.route_path,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="upsert_seo_config",
        status="SUCCESS",
        payload={"route_path": body.route_path, "meta_title": body.meta_title},
    )
    await db.commit()
    return {"message": "SEO metadata saved", "route_path": body.route_path}


@router.delete("/seo/{seo_id}")
async def soft_delete_seo(seo_id: int, admin_user: dict = Depends(require_permission("admin:seo_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, SEOConfig, seo_id, "SEO Config", admin_user["sub"])


@router.post("/seo/{seo_id}/restore")
async def restore_seo(seo_id: int, admin_user: dict = Depends(require_permission("admin:seo_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, SEOConfig, seo_id, "SEO Config", admin_user["sub"])


# ---------------- 7. Portal Branding (Logo, Favicon & Demo/Real Mode + Reset) ----------------
class BrandingUpdate(BaseModel):
    portal_name: str
    portal_subtitle: str
    apply_ai_button_label: str = Field(default="Apply with AI", max_length=80)
    logo_url: str | None = None
    favicon_url: str | None = None
    portal_mode: str = "DEMO"
    show_demo_accounts: bool = True
    ai_photo_check_enabled: bool | None = None
    ai_photo_strict_block: bool | None = None
    ai_photo_provider: str | None = None


class AiPhotoPolicyUpdate(BaseModel):
    ai_photo_check_enabled: bool = True
    ai_photo_strict_block: bool = False
    ai_photo_provider: str = "AUTO"


@router.get("/ai-photo-policy")
async def get_ai_photo_policy(
    _: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    cfg = (await db.execute(select(PortalBrandingConfig).where(PortalBrandingConfig.id == 1))).scalar_one_or_none()
    if not cfg:
        return {"ai_photo_check_enabled": True, "ai_photo_strict_block": False, "ai_photo_provider": "AUTO"}
    return {
        "ai_photo_check_enabled": cfg.ai_photo_check_enabled,
        "ai_photo_strict_block": cfg.ai_photo_strict_block,
        "ai_photo_provider": cfg.ai_photo_provider,
    }


@router.put("/ai-photo-policy")
async def update_ai_photo_policy(
    body: AiPhotoPolicyUpdate,
    admin_user: dict = Depends(require_permission("admin:ai_models_manage")),
    db: AsyncSession = Depends(get_db),
):
    provider = body.ai_photo_provider.strip().upper()
    if provider not in ("AUTO", "OLLAMA", "LOCAL_ONLY"):
        raise HTTPException(status_code=400, detail="Only AUTO, OLLAMA, or LOCAL_ONLY photo inspection is supported.")

    cfg = (await db.execute(select(PortalBrandingConfig).where(PortalBrandingConfig.id == 1))).scalar_one_or_none()
    if not cfg:
        cfg = PortalBrandingConfig(id=1)
        db.add(cfg)
    cfg.ai_photo_check_enabled = body.ai_photo_check_enabled
    cfg.ai_photo_strict_block = body.ai_photo_strict_block
    cfg.ai_photo_provider = provider

    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id="ai_photo_policy",
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_ai_photo_policy",
        status="SUCCESS",
        payload={
            "ai_photo_check_enabled": cfg.ai_photo_check_enabled,
            "ai_photo_strict_block": cfg.ai_photo_strict_block,
            "ai_photo_provider": cfg.ai_photo_provider,
        },
    )
    await db.commit()
    return {
        "message": "AI Photo Inspection Policy saved",
        "ai_photo_check_enabled": cfg.ai_photo_check_enabled,
        "ai_photo_strict_block": cfg.ai_photo_strict_block,
        "ai_photo_provider": cfg.ai_photo_provider,
    }


@router.get("/branding")
async def get_admin_branding(_: dict = Depends(require_permission("admin:branding_manage")), db: AsyncSession = Depends(get_db)):
    cfg = (await db.execute(select(PortalBrandingConfig).where(PortalBrandingConfig.id == 1))).scalar_one_or_none()
    if not cfg:
        return {
            "portal_name": "Student OTR & Admission Portal",
            "portal_subtitle": "Easy 10th & 12th Form Portal | AI Forward Software Engineer - Rohit Jain",
            "apply_ai_button_label": "Apply with AI",
            "logo_url": "portal-logo.svg",
            "favicon_url": "favicon.svg",
            "portal_mode": "DEMO",
            "show_demo_accounts": True,
            "ai_photo_check_enabled": True,
            "ai_photo_strict_block": False,
            "ai_photo_provider": "AUTO",
        }
    return {
        "portal_name": cfg.portal_name,
        "portal_subtitle": cfg.portal_subtitle,
        "apply_ai_button_label": cfg.apply_ai_button_label,
        "logo_url": cfg.logo_url,
        "favicon_url": cfg.favicon_url,
        "portal_mode": cfg.portal_mode,
        "show_demo_accounts": cfg.show_demo_accounts,
        "ai_photo_check_enabled": cfg.ai_photo_check_enabled,
        "ai_photo_strict_block": cfg.ai_photo_strict_block,
        "ai_photo_provider": cfg.ai_photo_provider,
    }


@router.put("/branding")
async def update_admin_branding(body: BrandingUpdate, admin_user: dict = Depends(require_permission("admin:branding_manage")), db: AsyncSession = Depends(get_db)):
    mode = body.portal_mode.upper()
    if mode not in ("DEMO", "REAL"):
        raise HTTPException(status_code=400, detail="portal_mode must be DEMO or REAL")

    cfg = (await db.execute(select(PortalBrandingConfig).where(PortalBrandingConfig.id == 1))).scalar_one_or_none()
    if not cfg:
        cfg = PortalBrandingConfig(id=1)
        db.add(cfg)
    cfg.portal_name = body.portal_name.strip()
    cfg.portal_subtitle = body.portal_subtitle.strip()
    cfg.apply_ai_button_label = body.apply_ai_button_label.strip() or "Apply with AI"
    cfg.logo_url = body.logo_url
    cfg.favicon_url = body.favicon_url
    cfg.portal_mode = mode
    cfg.show_demo_accounts = body.show_demo_accounts
    if body.ai_photo_check_enabled is not None:
        cfg.ai_photo_check_enabled = body.ai_photo_check_enabled
    if body.ai_photo_strict_block is not None:
        cfg.ai_photo_strict_block = body.ai_photo_strict_block
    if body.ai_photo_provider is not None:
        prov = body.ai_photo_provider.strip().upper()
        if prov not in ("AUTO", "OLLAMA", "LOCAL_ONLY"):
            raise HTTPException(status_code=400, detail="Only AUTO, OLLAMA, or LOCAL_ONLY photo inspection is supported.")
        cfg.ai_photo_provider = prov

    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id="branding",
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_portal_branding",
        status="SUCCESS",
        payload={
            "portal_mode": mode,
            "show_demo_accounts": body.show_demo_accounts,
            "ai_photo_check_enabled": cfg.ai_photo_check_enabled,
        },
    )
    await db.commit()
    return {"message": "Portal logo, favicon & mode updated", "portal_mode": cfg.portal_mode}


@router.post("/branding/reset")
async def reset_admin_branding(admin_user: dict = Depends(require_permission("admin:branding_manage")), db: AsyncSession = Depends(get_db)):
    cfg = (await db.execute(select(PortalBrandingConfig).where(PortalBrandingConfig.id == 1))).scalar_one_or_none()
    if not cfg:
        cfg = PortalBrandingConfig(id=1)
        db.add(cfg)
    cfg.portal_name = "Student OTR & Admission Portal"
    cfg.portal_subtitle = "Easy 10th & 12th Form Portal | AI Forward Software Engineer - Rohit Jain"
    cfg.apply_ai_button_label = "Apply with AI"
    cfg.logo_url = "portal-logo.svg"
    cfg.favicon_url = "favicon.svg"
    cfg.portal_mode = "DEMO"
    cfg.show_demo_accounts = True
    cfg.ai_photo_check_enabled = True
    cfg.ai_photo_strict_block = False
    cfg.ai_photo_provider = "AUTO"
    await db.commit()
    return {"message": "Branding reset to defaults"}


# ---------------- 8. Multi-Role Demo Accounts CRUD + Soft Delete ----------------
class DemoAccountUpsert(BaseModel):
    label: str
    description: str | None = ""
    role: str
    email: str
    password: str
    badge_color: str = "indigo"
    sort_order: int = 1
    is_enabled: bool = True


@router.get("/demo-accounts")
async def list_admin_demo_accounts(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:users_manage")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(DemoAccountEntry).order_by(DemoAccountEntry.is_deleted.asc(), DemoAccountEntry.sort_order.asc(), DemoAccountEntry.id.asc())
    if not include_deleted:
        stmt = stmt.where(DemoAccountEntry.is_deleted == False)  # noqa: E712
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": r.id,
            "label": r.label,
            "description": r.description,
            "role": r.role,
            "email": r.email,
            "password": r.password_plain,
            "badge_color": r.badge_color,
            "sort_order": r.sort_order,
            "is_enabled": r.is_enabled,
            "is_deleted": r.is_deleted,
            "deleted_at": r.deleted_at.isoformat() if r.deleted_at else None,
        }
        for r in rows
    ]


@router.post("/demo-accounts")
async def create_demo_account(body: DemoAccountUpsert, _: dict = Depends(require_permission("admin:users_manage")), db: AsyncSession = Depends(get_db)):
    role_code = body.role.strip().lower()
    if not await is_role_active(db, role_code):
        raise HTTPException(status_code=400, detail=f"Role '{role_code}' is not an active role")
    entry = DemoAccountEntry(
        label=body.label.strip(),
        description=body.description,
        role=role_code,
        email=body.email.strip().lower(),
        password_plain=body.password,
        badge_color=body.badge_color,
        sort_order=body.sort_order,
        is_enabled=body.is_enabled,
    )
    db.add(entry)
    existing_user = (await db.execute(select(User).where(User.email == entry.email))).scalar_one_or_none()
    if not existing_user:
        db.add(User(email=entry.email, full_name=entry.label, password_hash=hash_password(body.password), role=body.role, is_active=True))
    await db.commit()
    await db.refresh(entry)
    return {"id": entry.id, "message": "Demo quick-fill account created"}


@router.put("/demo-accounts/{entry_id}")
async def update_demo_account(entry_id: int, body: DemoAccountUpsert, _: dict = Depends(require_permission("admin:users_manage")), db: AsyncSession = Depends(get_db)):
    entry = (await db.execute(select(DemoAccountEntry).where(DemoAccountEntry.id == entry_id))).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Demo account entry not found")
    entry.label = body.label.strip()
    entry.description = body.description
    entry.role = body.role
    entry.email = body.email.strip().lower()
    entry.password_plain = body.password
    entry.badge_color = body.badge_color
    entry.sort_order = body.sort_order
    entry.is_enabled = body.is_enabled
    await db.commit()
    return {"message": "Demo account updated"}


@router.delete("/demo-accounts/{entry_id}")
async def soft_delete_demo_account(entry_id: int, admin_user: dict = Depends(require_permission("admin:users_manage")), db: AsyncSession = Depends(get_db)):
    return await _soft_delete_row(db, DemoAccountEntry, entry_id, "Demo Account", admin_user["sub"])


@router.post("/demo-accounts/{entry_id}/restore")
async def restore_demo_account(entry_id: int, admin_user: dict = Depends(require_permission("admin:users_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, DemoAccountEntry, entry_id, "Demo Account", admin_user["sub"])


# ---------------- 9. Real Users CRUD + Soft Delete ----------------
class RealUserCreate(BaseModel):
    email: str
    full_name: str
    password: str
    role: str = "student"
    is_active: bool = True


class RealUserUpdate(BaseModel):
    full_name: str | None = None
    role: str | None = None
    is_active: bool | None = None
    new_password: str | None = None


@router.get("/users")
async def list_real_users(
    search: str | None = Query(default=None),
    role: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    include_deleted: bool = Query(default=True),
    sort_by: str = Query(default="full_name"),
    sort_dir: str = Query(default="asc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    _: dict = Depends(require_permission("admin:users_manage")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(User)
    if role:
        stmt = stmt.where(User.role == role)
    if is_active is not None:
        stmt = stmt.where(User.is_active == is_active)
    if not include_deleted:
        stmt = stmt.where(User.is_deleted == False)  # noqa: E712
    rows = (await db.execute(stmt)).scalars().all()
    filtered = []
    for u in rows:
        if search:
            q = search.strip().lower()
            if q not in u.full_name.lower() and q not in u.email.lower():
                continue
        filtered.append(
            {
                "id": u.id,
                "email": u.email,
                "full_name": u.full_name,
                "role": u.role,
                "is_active": u.is_active,
                "is_deleted": u.is_deleted,
                "deleted_at": u.deleted_at.isoformat() if u.deleted_at else None,
                "sso_provider": u.sso_provider,
                "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None,
            }
        )
    reverse = sort_dir.lower() != "asc"
    key_name = sort_by if sort_by in {"email", "full_name", "role", "last_login_at"} else "full_name"
    filtered.sort(key=lambda r: (r.get(key_name) is None, str(r.get(key_name) or "").lower()), reverse=reverse)
    total = len(filtered)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * page_size
    return {
        "items": filtered[start : start + page_size],
        "total": total,
        "page": safe_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@router.post("/users")
async def create_real_user(body: RealUserCreate, admin_user: dict = Depends(require_permission("admin:users_manage")), db: AsyncSession = Depends(get_db)):
    role_code = body.role.strip().lower()
    if not await is_role_active(db, role_code):
        raise HTTPException(status_code=400, detail=f"Role '{role_code}' is not an active role")
    email_norm = body.email.strip().lower()
    if (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="User with this email already exists")
    user = User(email=email_norm, full_name=body.full_name.strip(), password_hash=hash_password(body.password), role=role_code, is_active=body.is_active)
    db.add(user)
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=email_norm,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="create_real_user",
        status="SUCCESS",
        payload={"email": email_norm, "role": body.role},
    )
    await db.commit()
    await db.refresh(user)
    return {"id": user.id, "email": user.email, "role": user.role}


@router.put("/users/{user_id}")
async def update_real_user(user_id: str, body: RealUserUpdate, _: dict = Depends(require_permission("admin:users_manage")), db: AsyncSession = Depends(get_db)):
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if body.full_name is not None:
        user.full_name = body.full_name.strip()
    if body.role is not None:
        role_code = body.role.strip().lower()
        if not await is_role_active(db, role_code):
            raise HTTPException(status_code=400, detail=f"Invalid or inactive role '{role_code}'")
        user.role = role_code
    if body.is_active is not None:
        user.is_active = body.is_active
    if body.new_password and body.new_password.strip():
        user.password_hash = hash_password(body.new_password.strip())
    await db.commit()
    return {"message": "User updated", "id": user.id}


@router.delete("/users/{user_id}")
async def soft_delete_real_user(user_id: str, admin_user: dict = Depends(require_permission("admin:users_manage")), db: AsyncSession = Depends(get_db)):
    if user_id == admin_user["sub"]:
        raise HTTPException(status_code=400, detail="Cannot soft-delete your own currently logged-in admin account")
    return await _soft_delete_row(db, User, user_id, "User", admin_user["sub"])


@router.post("/users/{user_id}/restore")
async def restore_real_user(user_id: str, admin_user: dict = Depends(require_permission("admin:users_manage")), db: AsyncSession = Depends(get_db)):
    return await _restore_row(db, User, user_id, "User", admin_user["sub"])


# ---------------- 10. Landing Page Notifications CRUD + Soft Delete ----------------
class NotificationUpsert(BaseModel):
    title: str
    message: str
    category: str = "ADMISSION"  # ADMISSION | EXAM | FEE_POLICY | URGENT | GENERAL
    badge_text: str | None = None
    is_pinned: bool = False
    is_active: bool = True


@router.get("/notifications")
async def list_admin_notifications(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:notifications_manage")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(PortalNotification).order_by(
        PortalNotification.is_deleted.asc(),
        PortalNotification.is_pinned.desc(),
        PortalNotification.published_at.desc(),
    )
    if not include_deleted:
        stmt = stmt.where(PortalNotification.is_deleted == False)  # noqa: E712
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": n.id,
            "title": n.title,
            "message": n.message,
            "category": n.category,
            "badge_text": n.badge_text,
            "is_pinned": n.is_pinned,
            "is_active": n.is_active,
            "is_deleted": n.is_deleted,
            "deleted_at": n.deleted_at.isoformat() if n.deleted_at else None,
            "published_at": n.published_at.isoformat() if n.published_at else None,
        }
        for n in rows
    ]


@router.post("/notifications")
async def create_notification(
    body: NotificationUpsert,
    admin_user: dict = Depends(require_permission("admin:notifications_manage")),
    db: AsyncSession = Depends(get_db),
):
    cat = body.category.upper()
    if cat not in ("ADMISSION", "EXAM", "FEE_POLICY", "URGENT", "GENERAL"):
        raise HTTPException(status_code=400, detail="Invalid notification category")
    n = PortalNotification(
        title=body.title.strip(),
        message=body.message.strip(),
        category=cat,
        badge_text=body.badge_text.strip() if body.badge_text else None,
        is_pinned=body.is_pinned,
        is_active=body.is_active,
    )
    db.add(n)
    await db.flush()
    await record_audit_event(
        db,
        entity_type="ADMIN_CONFIG",
        entity_id=str(n.id),
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="create_portal_notification",
        status="SUCCESS",
        payload={"title": n.title, "category": cat},
    )
    await db.commit()
    await db.refresh(n)
    return {"id": n.id, "message": "Notification published"}


@router.put("/notifications/{notif_id}")
async def update_notification(
    notif_id: int,
    body: NotificationUpsert,
    _: dict = Depends(require_permission("admin:notifications_manage")),
    db: AsyncSession = Depends(get_db),
):
    n = (await db.execute(select(PortalNotification).where(PortalNotification.id == notif_id))).scalar_one_or_none()
    if not n:
        raise HTTPException(status_code=404, detail="Notification not found")
    cat = body.category.upper()
    if cat not in ("ADMISSION", "EXAM", "FEE_POLICY", "URGENT", "GENERAL"):
        raise HTTPException(status_code=400, detail="Invalid notification category")
    n.title = body.title.strip()
    n.message = body.message.strip()
    n.category = cat
    n.badge_text = body.badge_text.strip() if body.badge_text else None
    n.is_pinned = body.is_pinned
    n.is_active = body.is_active
    await db.commit()
    return {"message": "Notification updated", "id": n.id}


@router.delete("/notifications/{notif_id}")
async def soft_delete_notification(
    notif_id: int,
    admin_user: dict = Depends(require_permission("admin:notifications_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await _soft_delete_row(db, PortalNotification, notif_id, "Notification", admin_user["sub"])


@router.post("/notifications/{notif_id}/restore")
async def restore_notification(
    notif_id: int,
    admin_user: dict = Depends(require_permission("admin:notifications_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await _restore_row(db, PortalNotification, notif_id, "Notification", admin_user["sub"])


# ---------------- 11. Roles & Action-Level Permission Management ----------------
class RoleCreateUpdate(BaseModel):
    code: str | None = None
    label: str
    description: str | None = ""
    is_active: bool = True


class RolePermissionsUpdate(BaseModel):
    granted_permissions: list[str]


@router.get("/rbac/matrix")
async def get_rbac_matrix(
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("admin:roles_manage")),
    db: AsyncSession = Depends(get_db),
):
    await ensure_rbac_seeded(db)
    role_stmt = select(RoleDefinition).order_by(RoleDefinition.is_deleted.asc(), RoleDefinition.is_system.desc(), RoleDefinition.id.asc())
    if not include_deleted:
        role_stmt = role_stmt.where(RoleDefinition.is_deleted == False)  # noqa: E712
    roles = (await db.execute(role_stmt)).scalars().all()
    perms = (await db.execute(select(PermissionDefinition).order_by(PermissionDefinition.module.asc(), PermissionDefinition.id.asc()))).scalars().all()
    rp_rows = (await db.execute(select(RolePermission))).scalars().all()
    user_counts_rows = (await db.execute(select(User.role, func.count(User.id)).where(User.is_deleted == False).group_by(User.role))).all()  # noqa: E712
    user_counts = {r: int(c) for r, c in user_counts_rows}

    matrix: dict[str, list[str]] = {r.code: [] for r in roles}
    for rp in rp_rows:
        if rp.is_allowed and rp.role_code in matrix:
            matrix[rp.role_code].append(rp.permission_code)

    return {
        "roles": [
            {
                "id": r.id,
                "code": r.code,
                "label": r.label,
                "description": r.description,
                "is_system": r.is_system,
                "is_active": r.is_active,
                "is_deleted": r.is_deleted,
                "deleted_at": r.deleted_at.isoformat() if r.deleted_at else None,
                "user_count": user_counts.get(r.code, 0),
                "granted_count": len(matrix.get(r.code, [])),
            }
            for r in roles
        ],
        "permissions": [
            {
                "id": p.id,
                "code": p.code,
                "label": p.label,
                "module": p.module,
                "action_type": p.action_type,
                "description": p.description,
            }
            for p in perms
        ],
        "matrix": matrix,
    }


@router.post("/rbac/roles")
async def create_rbac_role(
    body: RoleCreateUpdate,
    admin_user: dict = Depends(require_permission("admin:roles_manage")),
    db: AsyncSession = Depends(get_db),
):
    code = (body.code or body.label).strip().lower().replace(" ", "_")
    if len(code) < 2 or len(code) > 30:
        raise HTTPException(status_code=400, detail="Role code must be 2 to 30 characters")
    existing = (await db.execute(select(RoleDefinition).where(RoleDefinition.code == code))).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=409, detail=f"Role '{code}' already exists")

    role = RoleDefinition(
        code=code,
        label=body.label.strip(),
        description=(body.description or "").strip(),
        is_system=False,
        is_active=body.is_active,
    )
    db.add(role)
    await db.flush()
    await record_audit_event(
        db,
        entity_type="RBAC_POLICY",
        entity_id=code,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="create_rbac_role",
        status="SUCCESS",
        payload={"code": code, "label": role.label},
    )
    await db.commit()
    await db.refresh(role)
    return {"id": role.id, "code": role.code, "label": role.label, "message": f"Role '{role.code}' created"}


@router.put("/rbac/roles/{role_id}")
async def update_rbac_role(
    role_id: int,
    body: RoleCreateUpdate,
    admin_user: dict = Depends(require_permission("admin:roles_manage")),
    db: AsyncSession = Depends(get_db),
):
    role = (await db.execute(select(RoleDefinition).where(RoleDefinition.id == role_id))).scalar_one_or_none()
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")
    role.label = body.label.strip()
    role.description = (body.description or "").strip()
    if not (role.code == "admin" and not body.is_active):
        role.is_active = body.is_active
    await record_audit_event(
        db,
        entity_type="RBAC_POLICY",
        entity_id=role.code,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_rbac_role",
        status="SUCCESS",
        payload={"code": role.code, "label": role.label, "is_active": role.is_active},
    )
    await db.commit()
    return {"message": f"Role '{role.code}' updated"}


@router.delete("/rbac/roles/{role_id}")
async def soft_delete_rbac_role(
    role_id: int,
    admin_user: dict = Depends(require_permission("admin:roles_manage")),
    db: AsyncSession = Depends(get_db),
):
    role = (await db.execute(select(RoleDefinition).where(RoleDefinition.id == role_id))).scalar_one_or_none()
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")
    if role.is_system:
        raise HTTPException(status_code=400, detail=f"System role '{role.code}' cannot be soft-deleted; adjust its permissions instead.")
    return await _soft_delete_row(db, RoleDefinition, role_id, f"Role {role.code}", admin_user["sub"])


@router.post("/rbac/roles/{role_id}/restore")
async def restore_rbac_role(
    role_id: int,
    admin_user: dict = Depends(require_permission("admin:roles_manage")),
    db: AsyncSession = Depends(get_db),
):
    return await _restore_row(db, RoleDefinition, role_id, "Role", admin_user["sub"])


@router.put("/rbac/roles/{role_code}/permissions")
async def update_role_permissions(
    role_code: str,
    body: RolePermissionsUpdate,
    admin_user: dict = Depends(require_permission("admin:roles_manage")),
    db: AsyncSession = Depends(get_db),
):
    await ensure_rbac_seeded(db)
    code_norm = role_code.strip().lower()
    role = (await db.execute(select(RoleDefinition).where(RoleDefinition.code == code_norm))).scalar_one_or_none()
    if not role:
        raise HTTPException(status_code=404, detail=f"Role '{code_norm}' not found")

    all_perms = (await db.execute(select(PermissionDefinition.code))).scalars().all()
    valid_set = set(all_perms)
    requested_set = {p for p in body.granted_permissions if p in valid_set}

    # Prevent locking admin out of RBAC management itself
    if code_norm == "admin":
        requested_set.add("admin:roles_manage")

    existing_rows = {
        rp.permission_code: rp
        for rp in (await db.execute(select(RolePermission).where(RolePermission.role_code == code_norm))).scalars().all()
    }

    for perm_code in valid_set:
        allowed = perm_code in requested_set
        if perm_code in existing_rows:
            existing_rows[perm_code].is_allowed = allowed
        else:
            db.add(RolePermission(role_code=code_norm, permission_code=perm_code, is_allowed=allowed))

    await record_audit_event(
        db,
        entity_type="RBAC_POLICY",
        entity_id=code_norm,
        actor_type="ADMIN",
        actor_id=admin_user["sub"],
        step_name="update_role_permissions",
        status="SUCCESS",
        payload={"role_code": code_norm, "granted_count": len(requested_set), "granted_permissions": sorted(requested_set)},
    )
    await db.commit()
    return {
        "role_code": code_norm,
        "granted_permissions": sorted(requested_set),
        "message": f"Saved {len(requested_set)} action permissions for role '{code_norm}'",
    }
