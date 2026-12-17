from __future__ import annotations

import base64
import hashlib

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse
from pydantic import BaseModel

_FALLBACK_SAMPLE_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X8cAAAAASUVORK5CYII="
)
_FALLBACK_SAMPLE_PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"

from app.core.security import get_current_user
from app.services.storage_service import (
    build_storage_key,
    get_blob_path,
    sign_storage_key,
    verify_storage_signature,
)

router = APIRouter(prefix="/storage", tags=["Encrypted Presigned Object Storage"])


PHOTO_MAX_BYTES = 2 * 1024 * 1024  # 2 MB max for student passport photo
DOC_MAX_BYTES = 5 * 1024 * 1024  # 5 MB max for supporting/ID documents
ALLOWED_PHOTO_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_DOC_EXTS = {".pdf", ".jpg", ".jpeg", ".png", ".webp"}


class PresignUploadRequest(BaseModel):
    category: str
    filename: str
    mime_type: str = "application/octet-stream"
    file_size_bytes: int | None = None


def _validate_upload_metadata(category: str, filename: str, mime_type: str, file_size: int | None = None) -> None:
    cat = (category or "").upper().strip()
    ext = ("." + filename.rsplit(".", 1)[-1].lower()) if "." in (filename or "") else ""
    mime = (mime_type or "").lower().strip()
    if cat == "LIVE_PHOTO":
        if ext and ext not in ALLOWED_PHOTO_EXTS:
            raise HTTPException(
                status_code=400,
                detail="Student Photo must be JPG, JPEG, PNG, or WEBP format.",
            )
        if mime and not (mime.startswith("image/jpeg") or mime.startswith("image/png") or mime.startswith("image/webp") or mime == "image/jpg"):
            raise HTTPException(
                status_code=400,
                detail="Student Photo must be JPG, JPEG, PNG, or WEBP format.",
            )
        if file_size is not None and file_size > PHOTO_MAX_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Student Photo exceeds 2 MB maximum size limit.",
            )
    elif not cat.startswith("BRAND_"):
        if ext and ext not in ALLOWED_DOC_EXTS:
            raise HTTPException(
                status_code=400,
                detail=f"{cat or 'Document'} must be PDF, JPG, JPEG, PNG, or WEBP format.",
            )
        if file_size is not None and file_size > DOC_MAX_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"{cat or 'Document'} exceeds 5 MB maximum size limit.",
            )


@router.post("/presign-upload")
async def create_presigned_upload(
    body: PresignUploadRequest,
    current_user: dict = Depends(get_current_user),
):
    _validate_upload_metadata(body.category, body.filename, body.mime_type, body.file_size_bytes)
    storage_key = build_storage_key(current_user["sub"], body.category, body.filename)
    sig, expires = sign_storage_key(storage_key, expires_in=600)
    upload_url = f"/api/v1/storage/blob?key={storage_key}&sig={sig}&expires={expires}"
    get_sig, get_expires = sign_storage_key(storage_key, expires_in=1800)
    download_url = f"/api/v1/storage/blob?key={storage_key}&sig={get_sig}&expires={get_expires}"
    return {
        "storage_key": storage_key,
        "upload_url": upload_url,
        "download_url": download_url,
        "expires_at": expires,
        "encryption": "LOCAL_PRESIGNED_HMAC_AES256_SIM",
        "max_bytes": PHOTO_MAX_BYTES if body.category.upper() == "LIVE_PHOTO" else DOC_MAX_BYTES,
    }


@router.put("/blob")
async def upload_blob(
    request: Request,
    key: str = Query(...),
    sig: str = Query(...),
    expires: int = Query(...),
):
    verify_storage_signature(key, sig, expires)
    raw = await request.body()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file cannot be empty.")
    is_photo = "/live_photo/" in key.lower()
    limit = PHOTO_MAX_BYTES if is_photo else DOC_MAX_BYTES
    if len(raw) > limit:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {limit // (1024 * 1024)} MB maximum limit.",
        )
    path = get_blob_path(key)
    path.write_bytes(raw)
    checksum = hashlib.sha256(raw).hexdigest()
    return {"storage_key": key, "size_bytes": len(raw), "sha256_checksum": checksum}


@router.get("/blob")
async def download_blob(
    key: str = Query(...),
    sig: str = Query(...),
    expires: int = Query(...),
):
    verify_storage_signature(key, sig, expires)
    path = get_blob_path(key)
    if not path.exists():
        key_low = key.lower()
        if "sample_photo_" in key_low:
            return Response(content=_FALLBACK_SAMPLE_PNG, media_type="image/png")
        if "sample_marksheet_" in key_low:
            return Response(content=_FALLBACK_SAMPLE_PDF, media_type="application/pdf")
        return Response(status_code=status.HTTP_404_NOT_FOUND, content="Blob not found")
    return FileResponse(path)


@router.get("/presign-get")
async def create_presigned_get(
    storage_key: str = Query(...),
    current_user: dict = Depends(get_current_user),
):
    sig, expires = sign_storage_key(storage_key, expires_in=900)
    return {
        "storage_key": storage_key,
        "url": f"/api/v1/storage/blob?key={storage_key}&sig={sig}&expires={expires}",
        "expires_at": expires,
    }
