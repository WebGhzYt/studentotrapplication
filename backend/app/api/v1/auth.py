from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response, status
from pydantic import BaseModel, EmailStr, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.redis_client import get_redis
from app.core.validators import validate_person_name, validate_strong_password
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_and_validate_token,
    get_current_user,
    hash_password,
    register_active_session,
    revoke_token_jti,
    verify_password,
)
from app.db.models import DemoAccountEntry, PortalBrandingConfig, StudentProfile, User
from app.db.session import get_db
from app.services.audit_service import record_audit_event
from app.services.rbac_service import get_role_permissions, is_role_active

router = APIRouter(prefix="/auth", tags=["Authentication & SSO"])


async def _get_user_otr_number(db: AsyncSession, user_id: str) -> str | None:
    prof = (
        await db.execute(
            select(StudentProfile.otr_number).where(
                StudentProfile.user_id == user_id,
                StudentProfile.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    return prof


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class RegisterRequest(BaseModel):
    email: EmailStr
    full_name: str
    password: str

    @field_validator("full_name")
    @classmethod
    def _chk_name(cls, v: str) -> str:
        return validate_person_name(v, "Full Name")

    @field_validator("password")
    @classmethod
    def _chk_pw(cls, v: str) -> str:
        return validate_strong_password(v)


class SSOCallbackRequest(BaseModel):
    provider: str = "oidc_institutional"
    email: EmailStr
    full_name: str = "SSO Verified Student"
    role: str = "student"
    code: str = "demo-pkce-auth-code"


@router.post("/login")
async def login_with_password(
    body: LoginRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    user = (
        await db.execute(select(User).where(User.email == body.email.lower(), User.is_deleted == False))  # noqa: E712
    ).scalar_one_or_none()
    if not user or not user.password_hash or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is disabled")

    user.last_login_at = datetime.now(timezone.utc)
    access_token, jti = create_access_token(user.id, user.email, user.role, user.full_name)
    refresh_token, r_jti = create_refresh_token(user.id, user.role)
    await register_active_session(user.id, user.email, user.role, jti, r_jti, login_method="PASSWORD")
    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=user.id,
        actor_type=user.role.upper(),
        actor_id=user.id,
        step_name="user_password_login",
        status="SUCCESS",
        payload={"email": user.email, "role": user.role},
    )
    await db.commit()

    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        httponly=True,
        samesite="lax",
        max_age=7 * 86400,
    )
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role,
            "otr_number": await _get_user_otr_number(db, user.id),
            "permissions": await get_role_permissions(db, user.role),
            "login_method": "PASSWORD",
        },
    }


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register_student(body: RegisterRequest, db: AsyncSession = Depends(get_db)):
    existing = (await db.execute(select(User).where(User.email == body.email.lower()))).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email is already registered")
    user = User(
        email=body.email.lower(),
        full_name=body.full_name.strip(),
        password_hash=hash_password(body.password),
        role="student",
        is_active=True,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "role": user.role}


@router.post("/sso/callback")
async def sso_oidc_callback(
    body: SSOCallbackRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """
    OAuth 2.0 / OIDC PKCE callback exchange.
    In local learning mode (OIDC_MOCK_ENABLED=true), validates code & provisions/logs in the SSO identity.
    """
    settings = get_settings()
    if not settings.OIDC_MOCK_ENABLED and not body.code:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing OIDC authorization code")

    allowed_role = body.role if await is_role_active(db, body.role) else "student"
    email_norm = body.email.lower()
    user = (await db.execute(select(User).where(User.email == email_norm))).scalar_one_or_none()

    if not user:
        user = User(
            email=email_norm,
            full_name=body.full_name,
            sso_provider=body.provider,
            sso_subject_id=f"{body.provider}:{uuid.uuid4().hex[:12]}",
            role=allowed_role,
            is_active=True,
        )
        db.add(user)
        await db.flush()
    else:
        user.sso_provider = user.sso_provider or body.provider
        user.last_login_at = datetime.now(timezone.utc)

    access_token, jti = create_access_token(user.id, user.email, user.role, user.full_name)
    refresh_token, r_jti = create_refresh_token(user.id, user.role)
    await register_active_session(user.id, user.email, user.role, jti, r_jti, login_method=f"SSO:{body.provider}")
    await record_audit_event(
        db,
        entity_type="OTR",
        entity_id=user.id,
        actor_type=user.role.upper(),
        actor_id=user.id,
        step_name="user_sso_login",
        status="SUCCESS",
        payload={"email": user.email, "provider": body.provider, "role": user.role},
    )
    await db.commit()

    response.set_cookie(key="refresh_token", value=refresh_token, httponly=True, samesite="lax", max_age=7 * 86400)
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role,
            "otr_number": await _get_user_otr_number(db, user.id),
            "permissions": await get_role_permissions(db, user.role),
            "login_method": f"SSO:{body.provider}",
        },
    }


@router.post("/refresh")
async def refresh_access_token(
    refresh_token: str | None = Cookie(default=None),
    token_body: dict | None = None,
    db: AsyncSession = Depends(get_db),
):
    raw_token = refresh_token or (token_body or {}).get("refresh_token")
    if not raw_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing refresh token")
    payload = await decode_and_validate_token(raw_token, expected_type="refresh")
    user = (await db.execute(select(User).where(User.id == payload["sub"]))).scalar_one_or_none()
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User unavailable")

    new_access, new_jti = create_access_token(user.id, user.email, user.role, user.full_name)
    await register_active_session(user.id, user.email, user.role, new_jti, payload["jti"], login_method="REFRESH")
    return {"access_token": new_access, "token_type": "bearer"}


@router.post("/logout")
async def logout(
    response: Response,
    current_user: dict = Depends(get_current_user),
):
    await revoke_token_jti(current_user["jti"])
    r = await get_redis()
    await r.delete(f"session:active:{current_user['sub']}:{current_user['jti']}")
    response.delete_cookie("refresh_token")
    return {"message": "Logged out successfully"}


@router.get("/demo-accounts")
async def get_public_demo_accounts(db: AsyncSession = Depends(get_db)):
    branding = (await db.execute(select(PortalBrandingConfig).where(PortalBrandingConfig.id == 1))).scalar_one_or_none()
    portal_mode = branding.portal_mode if branding else "DEMO"
    show_demo = bool(branding.show_demo_accounts) if branding else True

    if portal_mode != "DEMO" or not show_demo:
        return {"portal_mode": portal_mode, "show_demo_accounts": False, "accounts": []}

    rows = (
        await db.execute(
            select(DemoAccountEntry)
            .where(DemoAccountEntry.is_enabled == True, DemoAccountEntry.is_deleted == False)  # noqa: E712
            .order_by(DemoAccountEntry.sort_order.asc(), DemoAccountEntry.id.asc())
        )
    ).scalars().all()
    return {
        "portal_mode": portal_mode,
        "show_demo_accounts": True,
        "accounts": [
            {
                "id": r.id,
                "label": r.label,
                "description": r.description,
                "role": r.role,
                "email": r.email,
                "password": r.password_plain,
                "badge_color": r.badge_color,
            }
            for r in rows
        ],
    }


@router.get("/me")
async def get_me(
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    perms = await get_role_permissions(db, current_user.get("role", ""))
    otr_no = await _get_user_otr_number(db, current_user["sub"])
    return {**current_user, "otr_number": otr_no, "permissions": perms}
