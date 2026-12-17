from __future__ import annotations

import hashlib
import hmac
import time
import uuid
from pathlib import Path

from fastapi import HTTPException, status

from app.core.config import get_settings


def sign_storage_key(storage_key: str, expires_in: int = 300) -> tuple[str, int]:
    settings = get_settings()
    expires_at = int(time.time()) + expires_in
    msg = f"{storage_key}:{expires_at}".encode("utf-8")
    sig = hmac.new(settings.PRESIGN_SECRET.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return sig, expires_at


def verify_storage_signature(storage_key: str, sig: str, expires: int) -> None:
    if int(time.time()) > expires:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Presigned URL expired")
    settings = get_settings()
    expected = hmac.new(
        settings.PRESIGN_SECRET.encode("utf-8"),
        f"{storage_key}:{expires}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, sig):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid presigned signature")


def build_storage_key(user_id: str, category: str, filename: str) -> str:
    safe_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in filename)[:80]
    return f"{user_id}/{category.lower()}/{uuid.uuid4().hex}_{safe_name}"


def get_blob_path(storage_key: str) -> Path:
    settings = get_settings()
    root = settings.storage_path.resolve()
    target = (root / storage_key).resolve()
    if not str(target).startswith(str(root)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid storage path")
    target.parent.mkdir(parents=True, exist_ok=True)
    return target
