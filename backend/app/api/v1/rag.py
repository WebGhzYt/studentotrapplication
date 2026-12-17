from __future__ import annotations

import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.rag_agent import run_agentic_rag_workflow
from app.core.security import require_permission
from app.db.models import DocumentEmbedding, StudentProfile, VectorKnowledgeChunk
from app.db.session import get_db
from app.services.audit_service import record_audit_event
from app.services.rag_engine import ingest_knowledge_chunk
from app.services.student_chat_service import build_student_live_context, run_apply_with_ai_assist

router = APIRouter(prefix="/rag", tags=["SLM, LLM & Agentic Vector RAG"])


class ChatTurn(BaseModel):
    role: str = Field(default="user")
    content: str = Field(default="")


class RAGAskRequest(BaseModel):
    query: str = Field(min_length=2, max_length=1500)
    model_tier: str = Field(default="AUTO", description="AUTO | SLM | LLM")
    top_k: int = Field(default=4, ge=1, le=10)
    student_id: str | None = None
    dob: str | None = None
    history: list[ChatTurn] = Field(default_factory=list)


class ApplyWithAIRequest(BaseModel):
    query: str = Field(default="__init__", max_length=1500)
    selected_course_id: int | None = None
    selected_stream_id: int | None = None
    selected_subject_ids: list[int] = Field(default_factory=list)
    consent_checked: bool = False
    history: list[ChatTurn] = Field(default_factory=list)


class RAGIngestRequest(BaseModel):
    source_type: str = Field(default="FAQ", description="POLICY_DOC | FAQ | COURSE_MASTER | CIRCULAR")
    source_id: str | None = None
    title: str = Field(min_length=3, max_length=200)
    content: str = Field(min_length=10, max_length=5000)


@router.post("/ask")
async def ask_agentic_rag(
    body: RAGAskRequest,
    current_user: dict = Depends(require_permission("rag:query")),
    db: AsyncSession = Depends(get_db),
):
    tier = (body.model_tier or "AUTO").strip().upper()
    if tier not in ("AUTO", "SLM", "LLM"):
        raise HTTPException(status_code=400, detail="model_tier must be AUTO, SLM, or LLM")

    user_role = current_user.get("role", "student")
    history_list = [{"role": h.role, "content": h.content} for h in (body.history or [])]

    ctx = await build_student_live_context(
        db,
        user_id=current_user["sub"],
        user_role=user_role,
        user_email=current_user.get("email", ""),
        body_dob=body.dob,
        query=body.query,
        history=history_list,
        target_student_id=body.student_id,
    )

    return await run_agentic_rag_workflow(
        db,
        user_id=current_user["sub"],
        user_role=user_role,
        query=body.query,
        preferred_tier=tier,
        top_k=body.top_k,
        student_profile_id=ctx["profile_id"],
        live_context_note=ctx["live_context_note"],
        student_facts=ctx["facts"],
        history=history_list,
    )


@router.post("/apply-assist")
async def apply_with_ai_assistant(
    body: ApplyWithAIRequest,
    current_user: dict = Depends(require_permission("applications:submit")),
    db: AsyncSession = Depends(get_db),
):
    t0 = time.perf_counter()
    history_list = [{"role": h.role, "content": h.content} for h in (body.history or [])]
    result = await run_apply_with_ai_assist(
        db,
        user_id=current_user["sub"],
        user_role=current_user.get("role", "student"),
        user_email=current_user.get("email", ""),
        query=body.query,
        selected_course_id=body.selected_course_id,
        selected_stream_id=body.selected_stream_id,
        selected_subject_ids=body.selected_subject_ids,
        consent_checked=body.consent_checked,
        history=history_list,
    )
    q_clean = (body.query or "").strip()
    if q_clean and q_clean != "__init__":
        reply_txt = str(result.get("reply") or result.get("answer") or "")
        model_used = str(result.get("model_used") or "ollama/llama3.2:1b")
        await record_audit_event(
            db,
            entity_type="APPLICATION",
            entity_id=current_user["sub"],
            actor_type="AI_AGENT",
            actor_id=current_user["sub"],
            step_name="apply_with_ai_assist",
            model_used=model_used,
            latency_ms=max(1, int((time.perf_counter() - t0) * 1000)),
            token_usage={
                "prompt_tokens": max(48, int(len(q_clean.split()) * 1.4) + 32),
                "completion_tokens": max(32, int(len(reply_txt.split()) * 1.4) + 18),
            },
            status="SUCCESS",
            payload={"query_len": len(q_clean)},
        )
        await db.commit()
    return result


@router.get("/vectors")
async def list_vector_chunks(
    search: str | None = Query(default=None),
    source_type: str | None = Query(default=None),
    include_deleted: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    current_user: dict = Depends(require_permission("rag:query")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(VectorKnowledgeChunk)
    if source_type:
        stmt = stmt.where(VectorKnowledgeChunk.source_type == source_type.upper())
    if not include_deleted or current_user.get("role") == "student":
        stmt = stmt.where(VectorKnowledgeChunk.is_deleted == False)  # noqa: E712
    rows = (await db.execute(stmt.order_by(VectorKnowledgeChunk.created_at.desc()))).scalars().all()

    items = []
    for r in rows:
        if search:
            q = search.strip().lower()
            if q not in r.title.lower() and q not in r.chunk_text_masked.lower() and q not in (r.source_id or "").lower():
                continue
        items.append(
            {
                "id": r.id,
                "source_type": r.source_type,
                "source_id": r.source_id,
                "title": r.title,
                "chunk_text_masked": r.chunk_text_masked,
                "vector_dim": r.vector_dim,
                "vector_preview": [round(float(x), 4) for x in (r.embedding_json or [])[:6]],
                "is_deleted": r.is_deleted,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
        )

    doc_vec_count = (await db.execute(select(func.count(DocumentEmbedding.id)))).scalar_one()
    total = len(items)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * page_size
    return {
        "items": items[start : start + page_size],
        "total": total,
        "page": safe_page,
        "page_size": page_size,
        "total_pages": total_pages,
        "student_doc_vectors_count": int(doc_vec_count),
    }


@router.post("/ingest")
async def ingest_rag_vector(
    body: RAGIngestRequest,
    current_user: dict = Depends(require_permission("rag:ingest")),
    db: AsyncSession = Depends(get_db),
):
    chunk = await ingest_knowledge_chunk(
        db,
        source_type=body.source_type,
        source_id=body.source_id,
        title=body.title,
        content=body.content,
        metadata={"ingested_by": current_user["sub"]},
    )
    await record_audit_event(
        db,
        entity_type="RAG_AGENT",
        entity_id=chunk.id,
        actor_type=current_user.get("role", "ADMIN").upper(),
        actor_id=current_user["sub"],
        step_name="rag_vector_ingested",
        status="SUCCESS",
        payload={"title": chunk.title, "source_type": chunk.source_type, "vector_dim": chunk.vector_dim},
    )
    await db.commit()
    return {
        "id": chunk.id,
        "title": chunk.title,
        "source_type": chunk.source_type,
        "vector_dim": chunk.vector_dim,
        "message": "Knowledge chunk embedded & indexed into vector store",
    }


@router.delete("/vectors/{chunk_id}")
async def soft_delete_vector_chunk(
    chunk_id: str,
    admin_user: dict = Depends(require_permission("admin:rag_manage")),
    db: AsyncSession = Depends(get_db),
):
    chunk = (await db.execute(select(VectorKnowledgeChunk).where(VectorKnowledgeChunk.id == chunk_id))).scalar_one_or_none()
    if not chunk:
        raise HTTPException(status_code=404, detail="Vector chunk not found")
    chunk.is_deleted = True
    chunk.deleted_at = datetime.now(timezone.utc)
    await db.commit()
    return {"message": "Vector chunk moved to Trash (soft deleted)", "id": chunk_id}


@router.post("/vectors/{chunk_id}/restore")
async def restore_vector_chunk(
    chunk_id: str,
    admin_user: dict = Depends(require_permission("admin:rag_manage")),
    db: AsyncSession = Depends(get_db),
):
    chunk = (await db.execute(select(VectorKnowledgeChunk).where(VectorKnowledgeChunk.id == chunk_id))).scalar_one_or_none()
    if not chunk:
        raise HTTPException(status_code=404, detail="Vector chunk not found")
    chunk.is_deleted = False
    chunk.deleted_at = None
    await db.commit()
    return {"message": "Vector chunk restored successfully", "id": chunk_id}
