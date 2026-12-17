from __future__ import annotations

import hashlib
import math
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import DocumentEmbedding, OTRDocument, VectorKnowledgeChunk
from app.services.guardrails_service import mask_pii_text

VECTOR_DIM = 128

DEFAULT_RAG_CHUNKS: list[dict[str, str]] = [
    {
        "source_type": "POLICY_DOC",
        "source_id": "FEE-POLICY-2026",
        "title": "Rajasthan Female Free Fee vs Out-of-Rajasthan Paid Policy",
        "content": (
            "100% Free Admission Fee (Rs. 0.00) applies ONLY to Rajasthan domicile female students "
            "(domicile_type == RAJASTHAN and gender == FEMALE) across all courses (SEC-10, SRSEC-12, DIP-AI), "
            "all streams (1, 2, ODE-1..ODE-4), and theory/practical subjects. "
            "Out-of-Rajasthan female students (OUT_OF_RAJASTHAN) and Male/Other students must pay "
            "course base_fee plus subject-wise theory_subject_fee and practical_subject_fee."
        ),
    },
    {
        "source_type": "POLICY_DOC",
        "source_id": "OTR-NEW-VS-OLD-2026",
        "title": "New Student OTR Creation vs Old Student Reuse Flow",
        "content": (
            "New students without an OTR number upload a live photo, choose Rajasthan (10-digit Jan Aadhaar auto-fill) "
            "or Out-of-Rajasthan (PAN, Aadhaar, Driving License, or ID Card parsed by Docling/Surya OCR + PydanticAI), "
            "edit any auto-filled fields, and save PUT /api/v1/otr/me to mint a unique OTR ID (OTR2026XXXXXX). "
            "Returning old students with an existing OTR ID automatically load their profile, photo, and saved Documents Tab files "
            "without re-uploading, can edit details anytime while preserving the same OTR ID, and apply directly to new courses or streams."
        ),
    },
    {
        "source_type": "POLICY_DOC",
        "source_id": "STREAMS-SCHEDULES-2026",
        "title": "Admission Streams (1, 2, ODE-1..4) & Enrollment Minting",
        "content": (
            "Supported admission streams are Stream 1, Stream 2, ODE-1, ODE-2, ODE-3, and ODE-4. "
            "Students can only submit applications when the active FormSchedule satisfies open_date <= now <= close_date. "
            "After submission (UNDER_REVIEW), an Operator inspects the OTR profile, KYC documents, and AI audit timeline, "
            "and upon approval mints a deterministic Enrollment Number (ENR-YY-STREAM-COURSE-SEQ) and unlocks PDF Receipt download."
        ),
    },
    {
        "source_type": "FAQ",
        "source_id": "VALIDATION-STANDARDS-2026",
        "title": "Standard Indian Input Validation Rules for OTR Forms",
        "content": (
            "Jan Aadhaar Number must be exactly 10 digits (e.g., 4829102001). "
            "Aadhaar must be 12 digits not starting with 0 or 1. PAN follows ABCDE1234F format. "
            "Indian Mobile must be 10 digits starting with 6, 7, 8, or 9. Pincode must be 6 digits not starting with 0. "
            "IFSC must be 11 characters (4 letters + 0 + 6 alphanumeric, e.g., SBIN0001234) and Bank Account must be 9 to 18 digits. "
            "When Rajasthan state (RJ) is selected, District must be chosen strictly from the Rajasthan Master District list."
        ),
    },
    {
        "source_type": "POLICY_DOC",
        "source_id": "AI-SLM-LLM-RAG-ARCH",
        "title": "SLM, LLM, Vector RAG & RBAC Architecture Overview",
        "content": (
            "The platform routes low-complexity classification and extraction tasks to Local SLMs (Ollama Qwen/Llama or browser WebLLM) "
            "and escalates complex reasoning to Cloud LLMs (Gemini, OpenAI, HuggingFace) via LiteLLM, guarded by Guardrails AI PII masking. "
            "Every action across Student, Operator, and Admin roles is governed by fine-grained RBAC RolePermissions."
        ),
    },
]


def compute_text_embedding(text: str, dim: int = VECTOR_DIM) -> list[float]:
    """
    Deterministic L2-normalized semantic vector embedding combining word unigrams,
    word bigrams, and character trigrams into a 128-dimensional dense vector.
    """
    clean = re.sub(r"[^a-z0-9\s]", " ", (text or "").lower())
    tokens = [t for t in clean.split() if t]
    if not tokens:
        return [0.0] * dim

    vec = [0.0] * dim
    features: list[tuple[str, float]] = []

    for tok in tokens:
        features.append((f"w:{tok}", 1.5))
        if len(tok) >= 3:
            for i in range(len(tok) - 2):
                features.append((f"c:{tok[i:i+3]}", 0.55))
    for i in range(len(tokens) - 1):
        features.append((f"b:{tokens[i]}_{tokens[i+1]}", 1.25))

    for feat, weight in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[idx] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    if not vec_a or not vec_b:
        return 0.0
    n = min(len(vec_a), len(vec_b))
    dot = sum(float(vec_a[i]) * float(vec_b[i]) for i in range(n))
    norm_a = math.sqrt(sum(float(vec_a[i]) ** 2 for i in range(n)))
    norm_b = math.sqrt(sum(float(vec_b[i]) ** 2 for i in range(n)))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return round(dot / (norm_a * norm_b), 4)


async def seed_rag_knowledge_base(db: AsyncSession) -> None:
    """Idempotently populate core policy & FAQ vector chunks."""
    existing_sources = {
        row for row in (await db.execute(select(VectorKnowledgeChunk.source_id))).scalars().all() if row
    }
    for item in DEFAULT_RAG_CHUNKS:
        if item["source_id"] in existing_sources:
            continue
        masked_text = mask_pii_text(item["content"])
        emb = compute_text_embedding(f"{item['title']} {masked_text}")
        db.add(
            VectorKnowledgeChunk(
                source_type=item["source_type"],
                source_id=item["source_id"],
                title=item["title"],
                chunk_text_masked=masked_text,
                metadata_json={"seeded": True},
                embedding_json=emb,
                vector_dim=len(emb),
            )
        )
    await db.flush()


async def ingest_knowledge_chunk(
    db: AsyncSession,
    *,
    source_type: str,
    title: str,
    content: str,
    source_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> VectorKnowledgeChunk:
    masked_text = mask_pii_text(content.strip())
    emb = compute_text_embedding(f"{title.strip()} {masked_text}")
    chunk = VectorKnowledgeChunk(
        source_type=source_type.strip().upper(),
        source_id=source_id.strip() if source_id else None,
        title=title.strip(),
        chunk_text_masked=masked_text,
        metadata_json=metadata or {},
        embedding_json=emb,
        vector_dim=len(emb),
    )
    db.add(chunk)
    await db.flush()
    return chunk


async def index_otr_document_vector(
    db: AsyncSession,
    *,
    document: OTRDocument,
    student_id: str,
    extra_text: str = "",
) -> DocumentEmbedding:
    raw_summary = f"Document {document.doc_category} file {document.file_name} {extra_text}".strip()
    masked = mask_pii_text(raw_summary)
    emb = compute_text_embedding(masked)
    row = DocumentEmbedding(
        document_id=document.id,
        student_id=student_id,
        chunk_index=0,
        chunk_text_mask=masked,
        embedding_json=emb,
    )
    db.add(row)
    await db.flush()
    return row


async def vector_search(
    db: AsyncSession,
    *,
    query: str,
    top_k: int = 4,
    student_profile_id: str | None = None,
    include_student_docs: bool = True,
) -> dict[str, Any]:
    """Perform cosine-similarity vector retrieval across knowledge chunks & allowed student doc vectors."""
    q_vec = compute_text_embedding(query)
    hits: list[dict[str, Any]] = []

    kb_rows = (
        await db.execute(select(VectorKnowledgeChunk).where(VectorKnowledgeChunk.is_deleted == False))  # noqa: E712
    ).scalars().all()
    for ch in kb_rows:
        score = cosine_similarity(q_vec, ch.embedding_json or [])
        hits.append(
            {
                "chunk_id": ch.id,
                "collection": "knowledge_base",
                "source_type": ch.source_type,
                "source_id": ch.source_id,
                "title": ch.title,
                "snippet": ch.chunk_text_masked,
                "score": score,
                "vector_dim": ch.vector_dim,
            }
        )

    if include_student_docs and student_profile_id:
        doc_stmt = (
            select(DocumentEmbedding, OTRDocument)
            .join(OTRDocument, DocumentEmbedding.document_id == OTRDocument.id)
            .where(DocumentEmbedding.student_id == student_profile_id)
        )
        doc_rows = (await db.execute(doc_stmt)).all()
        for emb_row, doc in doc_rows:
            score = cosine_similarity(q_vec, emb_row.embedding_json or [])
            hits.append(
                {
                    "chunk_id": emb_row.id,
                    "collection": "student_document_vectors",
                    "source_type": doc.doc_category,
                    "source_id": doc.id,
                    "title": f"Student Doc: {doc.file_name}",
                    "snippet": emb_row.chunk_text_mask,
                    "score": score,
                    "vector_dim": len(emb_row.embedding_json or []),
                }
            )

    hits.sort(key=lambda h: h["score"], reverse=True)
    return {
        "query_vector_dim": len(q_vec),
        "total_searched": len(hits),
        "hits": hits[: max(1, min(top_k, 10))],
    }
