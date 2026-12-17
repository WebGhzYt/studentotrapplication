from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Iterable


@dataclass(frozen=True)
class SubjectFeeItem:
    subject_id: int
    code: str
    name: str
    subject_type: str
    fee_charged: Decimal


@dataclass(frozen=True)
class FeeBreakdown:
    is_exempt: bool
    exemption_reason: str | None
    base_fee: Decimal
    theory_fee_total: Decimal
    practical_fee_total: Decimal
    late_fee: Decimal
    fee_window_status: str
    grand_total: Decimal
    items: list[SubjectFeeItem]


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def evaluate_schedule_late_fee(
    *,
    now: datetime | None = None,
    open_date: datetime | None = None,
    normal_close_date: datetime | None = None,
    late_fee_start_date: datetime | None = None,
    close_date: datetime | None = None,
    late_fee_type: str = "FIXED",
    late_fee_amount: Decimal = Decimal("0.00"),
) -> tuple[str, Decimal]:
    """
    Determine fee window status ('NORMAL_WINDOW', 'LATE_FEE_WINDOW', or 'CLOSED')
    and computed late fee amount based on schedule dates.
    """
    curr = _ensure_utc(now or datetime.now(timezone.utc))
    od = _ensure_utc(open_date)
    cd = _ensure_utc(close_date)
    ncd = _ensure_utc(normal_close_date)
    lfs = _ensure_utc(late_fee_start_date) or ncd

    if od and curr and curr < od:
        return "CLOSED", Decimal("0.00")
    if cd and curr and curr > cd:
        return "CLOSED", Decimal("0.00")

    amt = Decimal(late_fee_amount or 0)
    if lfs and curr and curr > lfs and amt > Decimal("0.00"):
        ltype = (late_fee_type or "FIXED").upper()
        if ltype == "PER_DAY":
            elapsed_seconds = (curr - lfs).total_seconds()
            days = max(1, math.ceil(elapsed_seconds / 86400.0))
            return "LATE_FEE_WINDOW", (amt * Decimal(days)).quantize(Decimal("0.01"))
        return "LATE_FEE_WINDOW", amt.quantize(Decimal("0.01"))

    return "NORMAL_WINDOW", Decimal("0.00")


def calculate_application_fee(
    gender_code: str,
    is_gender_fee_exempt: bool,
    base_fee: Decimal,
    theory_subject_fee: Decimal,
    practical_subject_fee: Decimal,
    subjects: Iterable[dict],
    domicile_type: str = "OUT_OF_RAJASTHAN",
    *,
    now: datetime | None = None,
    open_date: datetime | None = None,
    normal_close_date: datetime | None = None,
    late_fee_start_date: datetime | None = None,
    close_date: datetime | None = None,
    late_fee_type: str = "FIXED",
    late_fee_amount: Decimal = Decimal("0.00"),
    apply_late_fee_to_exempt: bool = False,
) -> FeeBreakdown:
    """
    Deterministic Fee Engine with Date & Late Fee support:
    - Rajasthan Female students (domicile_type == RAJASTHAN AND Female/is_fee_exempt): 100% Free (0.00).
      (Unless Admin explicitly sets apply_late_fee_to_exempt=True during a late-fee window.)
    - Out-of-Rajasthan Female, Male, and Other students: Course base_fee + subject-wise Theory & Practical fees + Late Fee.
    """
    window_status, computed_late_fee = evaluate_schedule_late_fee(
        now=now,
        open_date=open_date,
        normal_close_date=normal_close_date,
        late_fee_start_date=late_fee_start_date,
        close_date=close_date,
        late_fee_type=late_fee_type,
        late_fee_amount=late_fee_amount,
    )

    is_female = gender_code.upper() == "FEMALE" or is_gender_fee_exempt
    is_rajasthan = (domicile_type or "").strip().upper() == "RAJASTHAN"
    if is_female and is_rajasthan:
        items = [
            SubjectFeeItem(
                subject_id=int(s["id"]),
                code=str(s["code"]),
                name=str(s["name"]),
                subject_type=str(s["subject_type"]),
                fee_charged=Decimal("0.00"),
            )
            for s in subjects
        ]
        exempt_late = computed_late_fee if (apply_late_fee_to_exempt and window_status == "LATE_FEE_WINDOW") else Decimal("0.00")
        return FeeBreakdown(
            is_exempt=True,
            exemption_reason="RAJASTHAN_FEMALE_FREE_POLICY",
            base_fee=Decimal("0.00"),
            theory_fee_total=Decimal("0.00"),
            practical_fee_total=Decimal("0.00"),
            late_fee=exempt_late.quantize(Decimal("0.01")),
            fee_window_status=window_status,
            grand_total=exempt_late.quantize(Decimal("0.01")),
            items=items,
        )

    theory_total = Decimal("0.00")
    practical_total = Decimal("0.00")
    items: list[SubjectFeeItem] = []

    for s in subjects:
        stype = str(s["subject_type"]).upper()
        subj_fee = Decimal("0.00")
        if stype in ("THEORY", "BOTH"):
            theory_total += theory_subject_fee
            subj_fee += theory_subject_fee
        if stype in ("PRACTICAL", "BOTH"):
            practical_total += practical_subject_fee
            subj_fee += practical_subject_fee
        items.append(
            SubjectFeeItem(
                subject_id=int(s["id"]),
                code=str(s["code"]),
                name=str(s["name"]),
                subject_type=stype,
                fee_charged=subj_fee,
            )
        )

    grand_total = (base_fee + theory_total + practical_total + computed_late_fee).quantize(Decimal("0.01"))
    return FeeBreakdown(
        is_exempt=False,
        exemption_reason=None,
        base_fee=base_fee.quantize(Decimal("0.01")),
        theory_fee_total=theory_total.quantize(Decimal("0.01")),
        practical_fee_total=practical_total.quantize(Decimal("0.01")),
        late_fee=computed_late_fee.quantize(Decimal("0.01")),
        fee_window_status=window_status,
        grand_total=grand_total,
        items=items,
    )
