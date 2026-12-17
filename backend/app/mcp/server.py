from __future__ import annotations

from decimal import Decimal

from fastmcp import FastMCP
from sqlalchemy import select

from app.db.models import MasterCourse, MasterDistrict, MasterGender, MasterState, MasterSubject
from app.db.session import AsyncSessionLocal
from app.services.fee_engine import calculate_application_fee
from app.services.jan_aadhaar import sync_jan_aadhaar_profile as _sync_jan_aadhaar

mcp = FastMCP("StudentOTRDomainServer")


@mcp.tool()
async def sync_jan_aadhaar_tool(jan_aadhaar_id: str) -> dict:
    """Sync Rajasthan resident details from Jan Aadhaar API or Admin-configured Mock Data."""
    async with AsyncSessionLocal() as db:
        return await _sync_jan_aadhaar(db, jan_aadhaar_id=jan_aadhaar_id)


@mcp.tool()
async def lookup_rajasthan_district(district_query: str) -> list[dict]:
    """Search Rajasthan-only master districts by name or code."""
    async with AsyncSessionLocal() as db:
        rj = (await db.execute(select(MasterState).where(MasterState.code == "RJ"))).scalar_one_or_none()
        if not rj:
            return []
        rows = (
            await db.execute(
                select(MasterDistrict).where(
                    MasterDistrict.state_id == rj.id,
                    MasterDistrict.name.ilike(f"%{district_query}%"),
                )
            )
        ).scalars().all()
        return [{"id": d.id, "code": d.code, "name": d.name} for d in rows]


@mcp.tool()
async def compute_subject_fees_tool(
    course_id: int,
    gender_code: str,
    subject_ids: list[int],
    domicile_type: str = "OUT_OF_RAJASTHAN",
) -> dict:
    """Compute authoritative subject-wise fee breakdown (Rajasthan Female=0, Out-of-Rajasthan Female/Male=Pr/Th master rates)."""
    async with AsyncSessionLocal() as db:
        course = (await db.execute(select(MasterCourse).where(MasterCourse.id == course_id))).scalar_one_or_none()
        gender = (await db.execute(select(MasterGender).where(MasterGender.code == gender_code.upper()))).scalar_one_or_none()
        if not course or not gender:
            return {"error": "Invalid course_id or gender_code"}
        subjects = (
            await db.execute(
                select(MasterSubject).where(
                    MasterSubject.course_id == course_id,
                    MasterSubject.id.in_(subject_ids),
                )
            )
        ).scalars().all()
        breakdown = calculate_application_fee(
            gender_code=gender.code,
            is_gender_fee_exempt=gender.is_fee_exempt,
            base_fee=Decimal(course.base_fee),
            theory_subject_fee=Decimal(course.theory_subject_fee),
            practical_subject_fee=Decimal(course.practical_subject_fee),
            subjects=[{"id": s.id, "code": s.code, "name": s.name, "subject_type": s.subject_type} for s in subjects],
            domicile_type=domicile_type,
        )
        return {
            "is_exempt": breakdown.is_exempt,
            "exemption_reason": breakdown.exemption_reason,
            "base_fee": str(breakdown.base_fee),
            "theory_fee_total": str(breakdown.theory_fee_total),
            "practical_fee_total": str(breakdown.practical_fee_total),
            "grand_total": str(breakdown.grand_total),
        }
