from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import require_permission
from app.db.session import get_db
from app.services.ai_inspector import inspect_application_with_ai
from app.services.application_review import (
    apply_application_decision,
    fetch_application_detail,
    list_student_applications,
)
from app.services.rbac_service import role_has_permission

router = APIRouter(prefix="/operator", tags=["Operator Verification & Enrollment"])


class OperatorDecisionRequest(BaseModel):
    decision: str  # APPROVED | REJECTED
    remarks: str = ""


@router.get("/applications")
async def list_operator_applications(
    status_filter: str | None = Query(default=None),
    course_id: int | None = Query(default=None),
    stream_id: int | None = Query(default=None),
    domicile_type: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="submitted_at"),
    sort_dir: str = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    current_user: dict = Depends(require_permission("operator:queue_read")),
    db: AsyncSession = Depends(get_db),
):
    return await list_student_applications(
        db,
        status_filter=status_filter,
        course_id=course_id,
        stream_id=stream_id,
        domicile_type=domicile_type,
        search=search,
        include_deleted=False,
        sort_by=sort_by,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
    )


@router.get("/applications/{app_id}")
async def get_operator_application_detail(
    app_id: str,
    current_user: dict = Depends(require_permission("operator:queue_read")),
    db: AsyncSession = Depends(get_db),
):
    return await fetch_application_detail(db, app_id)


@router.post("/applications/{app_id}/ai-inspect")
async def ai_inspect_operator_application(
    app_id: str,
    current_user: dict = Depends(require_permission("operator:queue_read")),
    db: AsyncSession = Depends(get_db),
):
    res = await inspect_application_with_ai(
        db,
        app_id=app_id,
        actor_id=current_user["sub"],
        actor_role=current_user.get("role", "operator"),
    )
    if res.get("error"):
        raise HTTPException(status_code=404, detail=res["error"])
    return res


@router.post("/applications/{app_id}/decision")
async def decide_application(
    app_id: str,
    body: OperatorDecisionRequest,
    current_user: dict = Depends(require_permission("operator:queue_read")),
    db: AsyncSession = Depends(get_db),
):
    decision = body.decision.upper()
    if decision not in ("APPROVED", "REJECTED"):
        raise HTTPException(status_code=400, detail="Decision must be APPROVED or REJECTED")
    needed_perm = "operator:approve" if decision == "APPROVED" else "operator:reject"
    if not await role_has_permission(db, current_user.get("role", ""), needed_perm):
        raise HTTPException(
            status_code=403,
            detail=f"Role '{current_user.get('role')}' does not have permission '{needed_perm}'.",
        )
    return await apply_application_decision(
        db,
        app_id=app_id,
        decision=decision,
        remarks=body.remarks,
        actor_id=current_user["sub"],
        actor_type="OPERATOR",
    )
