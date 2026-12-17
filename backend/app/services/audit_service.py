from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import WorkflowAuditEvent
from app.services.guardrails_service import mask_pii_dict
from app.services.observability import get_current_otel_trace_id


async def record_audit_event(
    db: AsyncSession,
    *,
    correlation_id: str | None = None,
    entity_type: str,
    entity_id: str,
    actor_type: str,
    actor_id: str | None = None,
    step_name: str,
    model_used: str | None = None,
    latency_ms: int | None = None,
    token_usage: dict[str, Any] | None = None,
    status: str = "SUCCESS",
    trace_id: str | None = None,
    payload: dict[str, Any] | None = None,
) -> WorkflowAuditEvent:
    masked = mask_pii_dict(payload or {})
    event = WorkflowAuditEvent(
        correlation_id=correlation_id or str(uuid.uuid4()),
        entity_type=entity_type,
        entity_id=entity_id,
        actor_type=actor_type,
        actor_id=actor_id,
        step_name=step_name,
        model_used=model_used,
        latency_ms=latency_ms,
        token_usage=token_usage,
        status=status,
        trace_id=trace_id or get_current_otel_trace_id() or f"otel-{uuid.uuid4().hex[:16]}",
        payload_masked=masked,
    )
    db.add(event)
    await db.flush()
    return event
