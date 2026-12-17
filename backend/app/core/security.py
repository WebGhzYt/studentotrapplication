from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.redis_client import get_redis
from app.db.session import get_db
from app.services.rbac_service import role_has_permission

ph = PasswordHasher()
bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return ph.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return ph.verify(password_hash, password)
    except VerifyMismatchError:
        return False


def hash_identifier(value: str) -> str:
    """Salted deterministic SHA-256 hash for duplicate identity prevention."""
    settings = get_settings()
    return hmac.new(
        settings.PRESIGN_SECRET.encode("utf-8"),
        value.strip().upper().encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def mask_sensitive_value(value: str | None, keep_last: int = 4) -> str:
    if not value:
        return ""
    clean = value.strip()
    if len(clean) <= keep_last:
        return "*" * len(clean)
    return ("X" * (len(clean) - keep_last)) + clean[-keep_last:]


def create_access_token(
    user_id: str,
    email: str,
    role: str,
    full_name: str,
    jti: str | None = None,
) -> tuple[str, str]:
    settings = get_settings()
    token_jti = jti or str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=settings.JWT_ACCESS_EXPIRES_MINUTES)
    payload = {
        "sub": user_id,
        "email": email,
        "role": role,
        "name": full_name,
        "jti": token_jti,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    encoded = jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    return encoded, token_jti


def create_refresh_token(user_id: str, role: str) -> tuple[str, str]:
    settings = get_settings()
    token_jti = str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    exp = now + timedelta(days=settings.JWT_REFRESH_EXPIRES_DAYS)
    payload = {
        "sub": user_id,
        "role": role,
        "jti": token_jti,
        "type": "refresh",
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    encoded = jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    return encoded, token_jti


async def register_active_session(
    user_id: str,
    email: str,
    role: str,
    jti: str,
    refresh_jti: str,
    login_method: str,
) -> None:
    r = await get_redis()
    settings = get_settings()
    ttl_refresh = settings.JWT_REFRESH_EXPIRES_DAYS * 86400
    session_data = {
        "user_id": user_id,
        "email": email,
        "role": role,
        "access_jti": jti,
        "refresh_jti": refresh_jti,
        "login_method": login_method,
        "last_seen": datetime.now(timezone.utc).isoformat(),
    }
    await r.setex(f"session:refresh:{refresh_jti}", ttl_refresh, json.dumps(session_data))
    await r.setex(f"session:active:{user_id}:{jti}", settings.JWT_ACCESS_EXPIRES_MINUTES * 60, json.dumps(session_data))


async def revoke_token_jti(jti: str, ttl_seconds: int = 3600) -> None:
    r = await get_redis()
    await r.setex(f"jwt:revoked:{jti}", ttl_seconds, "1")


async def decode_and_validate_token(token: str, expected_type: str = "access") -> dict[str, Any]:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authentication token")

    if payload.get("type") != expected_type:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token type")

    r = await get_redis()
    if await r.get(f"jwt:revoked:{payload.get('jti')}"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token has been revoked")

    return payload


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any]:
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    payload = await decode_and_validate_token(credentials.credentials, expected_type="access")
    r = await get_redis()
    # Update live user activity heartbeat for Admin monitoring
    await r.setex(
        f"activity:user:{payload['sub']}",
        1800,
        json.dumps(
            {
                "user_id": payload["sub"],
                "email": payload["email"],
                "role": payload["role"],
                "name": payload.get("name", ""),
                "last_seen": datetime.now(timezone.utc).isoformat(),
            }
        ),
    )
    return payload


def require_roles(*allowed_roles: str):
    async def _role_checker(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
        if user.get("role") not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{user.get('role')}' lacks permission. Required: {', '.join(allowed_roles)}",
            )
        return user

    return _role_checker


def require_permission(permission_code: str):
    async def _perm_checker(
        user: dict[str, Any] = Depends(get_current_user),
        db: AsyncSession = Depends(get_db),
    ) -> dict[str, Any]:
        role_code = user.get("role", "")
        allowed = await role_has_permission(db, role_code, permission_code)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{role_code}' does not have permission '{permission_code}'.",
            )
        return user

    return _perm_checker
