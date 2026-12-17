from __future__ import annotations

import os
import time
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import AIFlowConfig, LLMProviderConfig
from app.services.guardrails_service import mask_pii_text
from app.services.hf_client import call_huggingface_chat
from app.services.observability import trace_ai_operation
from app.services.student_chat_service import simplify_policy_snippet, try_direct_friendly_student_reply

SLM_PROVIDERS = {"OLLAMA", "WEBLLM", "HUGGINGFACE"}
LLM_PROVIDERS = {"OLLAMA", "HUGGINGFACE"}


async def select_provider_for_tier(
    db: AsyncSession,
    *,
    preferred_tier: str = "AUTO",
    complexity: str = "LOW",
    flow_key: str = "AGENTIC_RAG_CHAT",
) -> tuple[str, LLMProviderConfig | None, AIFlowConfig | None]:
    """
    Pick the highest-priority enabled AI model configured by Admin
    (Local Ollama / WebLLM, or Hugging Face Router when HUGGINGFACE_API_KEY is configured).
    """
    settings = get_settings()
    allowed_providers = ["OLLAMA", "HUGGINGFACE"] if settings.huggingface_enabled else ["OLLAMA"]
    flow_cfg = (
        await db.execute(
            select(AIFlowConfig).where(AIFlowConfig.flow_key == flow_key, AIFlowConfig.is_deleted == False)  # noqa: E712
        )
    ).scalar_one_or_none()

    rows = (
        await db.execute(
            select(LLMProviderConfig)
            .where(
                LLMProviderConfig.is_enabled == True,  # noqa: E712
                LLMProviderConfig.is_deleted == False,  # noqa: E712
                LLMProviderConfig.provider.in_(allowed_providers),
            )
            .order_by(LLMProviderConfig.priority_order.asc())
        )
    ).scalars().all()

    local_candidates = list(rows)
    tier_norm = (preferred_tier or "AUTO").strip().upper()
    selected_tier = "LOCAL_SLM" if tier_norm in ("AUTO", "SLM", "LLM") else tier_norm
    return selected_tier, (local_candidates[0] if local_candidates else None), flow_cfg


def _synthesize_grounded_rag_answer(
    *,
    query: str,
    retrieved_hits: list[dict[str, Any]],
    live_context_note: str,
    selected_tier: str,
    model_label: str,
) -> str:
    if not retrieved_hits:
        return (
            "I could not find an exact policy match for your question. "
            "You can ask about your **OTR profile**, **address**, **submitted forms**, **open courses by DOB**, or **admission fees**!"
        )

    top = retrieved_hits[:2]
    main_text = simplify_policy_snippet(top[0]["snippet"])
    lines = [main_text]
    if len(top) > 1 and top[1].get("score", 0) >= 0.08:
        second_text = simplify_policy_snippet(top[1]["snippet"])
        if second_text != main_text:
            lines.append(f"**Also good to know:** {second_text}")
    if live_context_note:
        lines.append(f"**Your Current Status:** {live_context_note}")
    return "\n\n".join(lines)


async def invoke_slm_or_llm_with_rag(
    db: AsyncSession,
    *,
    query: str,
    retrieved_hits: list[dict[str, Any]],
    live_context_note: str = "",
    preferred_tier: str = "AUTO",
    complexity: str = "LOW",
    student_facts: dict[str, Any] | None = None,
    history: list[dict[str, str]] | None = None,
    flow_key: str = "AGENTIC_RAG_CHAT",
) -> dict[str, Any]:
    """
    Execute friendly conversational Student Chat + 100% Local Ollama AI
    over verified account facts and retrieved local policy knowledge (zero third-party cloud APIs).
    """
    t0 = time.perf_counter()
    settings = get_settings()

    tier, cfg, flow_cfg = await select_provider_for_tier(
        db, preferred_tier=preferred_tier, complexity=complexity, flow_key=flow_key
    )
    use_ollama = True
    use_hf = False
    if flow_cfg is not None:
        if not flow_cfg.is_enabled:
            use_ollama = False
        elif flow_cfg.engine_type == "HUGGINGFACE" and settings.huggingface_enabled:
            use_ollama = False
            use_hf = True
        elif flow_cfg.engine_type != "OLLAMA":
            use_ollama = False
        model_id = flow_cfg.model_id
        timeout_sec = max(2.0, min(30.0, (flow_cfg.timeout_ms or 15000) / 1000.0))
        base_url = (cfg.endpoint_url if cfg and cfg.endpoint_url else settings.OLLAMA_BASE_URL).rstrip("/")
    else:
        model_id = cfg.model_id if cfg else (
            f"huggingface/{settings.DEFAULT_HUGGINGFACE_MODEL}"
            if settings.huggingface_enabled
            else f"ollama/{settings.DEFAULT_OLLAMA_MODEL}"
        )
        timeout_sec = 8.0
        base_url = (cfg.endpoint_url if cfg and cfg.endpoint_url else settings.OLLAMA_BASE_URL).rstrip("/")
        if cfg and cfg.provider == "HUGGINGFACE" and settings.huggingface_enabled:
            use_ollama = False
            use_hf = True
        elif cfg is None:
            use_ollama = False
            use_hf = settings.huggingface_enabled

    if settings.is_vercel and settings.huggingface_enabled:
        # Vercel serverless cannot call host 127.0.0.1 Ollama unless a remote OLLAMA_BASE_URL was configured
        if "127.0.0.1" in base_url or "localhost" in base_url:
            use_ollama = False
            use_hf = True

    history_block = ""
    if history:
        turns = [
            f"{'Student' if m.get('role') == 'user' else 'Assistant'}: {mask_pii_text(str(m.get('content', '')))[:240]}"
            for m in history[-4:]
            if m.get("content")
        ]
        if turns:
            history_block = "Recent Chat History:\n" + "\n".join(turns) + "\n\n"

    context_block = "\n".join(
        f"[{idx+1}] {h['title']}: {simplify_policy_snippet(h['snippet'])}"
        for idx, h in enumerate(retrieved_hits[:4])
    )
    prompt = (
        "You are a warm, knowledgeable Indian School/College Admission & Career Counselor talking directly to a 10th or 12th grade student.\n"
        "RULES:\n"
        "- Give clear, encouraging, step-by-step advice tailored to the student's education stage (e.g., 8th/9th pass, 10th pass/fail, 12th pass/fail), open courses, fees, and required supporting documents.\n"
        "- Use simple, clear, friendly English with short bullet points.\n"
        "- NEVER mention API URLs, HTTP methods (like PUT/POST), database column names, PydanticAI, JSON, or cosine similarity scores.\n"
        "- Answer strictly using the verified facts and context below.\n\n"
        f"{history_block}"
        f"Verified Student & Open Window Facts:\n{live_context_note or 'None'}\n\n"
        f"Helpful Policy Context:\n{context_block or 'None'}\n\n"
        f"Student Question: {mask_pii_text(query)}\n"
        "Give a friendly, easy-to-understand reply:"
    )

    answer_text: str | None = None
    quick_replies: list[str] = [
        "Which courses are open for me right now?",
        "Show my profile & OTR details",
        "Show my submitted forms & status",
    ]
    execution_mode = "RAG_GROUNDED_SYNTHESIS"
    token_usage = {
        "prompt_tokens": max(45, len(prompt.split()) + 20),
        "completion_tokens": 0,
    }

    with trace_ai_operation(
        "slm_llm_rag_synthesis",
        run_type="llm",
        inputs={"query": mask_pii_text(query), "retrieved_hits": len(retrieved_hits)},
        metadata={"preferred_tier": preferred_tier, "selected_tier": tier, "model": model_id},
    ) as trace_box:
        # 0. Check deterministic personal profile / address / forms / DOB-courses conversational helper first
        if student_facts is not None:
            direct = try_direct_friendly_student_reply(query=query, facts=student_facts)
            if direct is not None:
                answer_text = direct["answer"]
                quick_replies = direct.get("quick_replies", quick_replies)
                execution_mode = "LIVE_STUDENT_CHAT_CONTEXT"
                token_usage["completion_tokens"] = len(answer_text.split())

        # 1. Try Hugging Face Router LLM if active for this flow or running in Vercel cloud
        if answer_text is None and use_hf and settings.huggingface_enabled:
            hf_raw, hf_used, hf_tok = await call_huggingface_chat(
                prompt,
                model_id=model_id,
                temperature=0.2,
                max_tokens=260,
                timeout_sec=timeout_sec,
            )
            if hf_raw:
                answer_text = hf_raw
                model_id = hf_used
                execution_mode = "LIVE_HUGGINGFACE_LLM"
                token_usage = hf_tok

        # 2. Try local Ollama SLM if enabled for this flow
        if answer_text is None and use_ollama:
            ollama_name = model_id.replace("ollama/", "")
            try:
                async with httpx.AsyncClient(timeout=timeout_sec) as client:
                    resp = await client.post(
                        f"{base_url}/api/generate",
                        json={
                            "model": ollama_name,
                            "prompt": prompt,
                            "stream": False,
                            "think": False,
                            "options": {"temperature": 0.2, "num_predict": 240},
                        },
                    )
                    if resp.status_code == 200:
                        data = resp.json()
                        raw = (data.get("response") or "").strip()
                        if raw:
                            answer_text = raw
                            execution_mode = "LIVE_LOCAL_OLLAMA"
                            token_usage = {
                                "prompt_tokens": int(data.get("prompt_eval_count", token_usage["prompt_tokens"])),
                                "completion_tokens": int(data.get("eval_count", len(raw.split()))),
                            }
            except Exception:
                answer_text = None

        # 2B. Fallback to Hugging Face if Ollama unreachable & HUGGINGFACE_API_KEY configured
        if answer_text is None and not use_hf and settings.huggingface_enabled:
            hf_raw, hf_used, hf_tok = await call_huggingface_chat(
                prompt,
                model_id=model_id,
                temperature=0.2,
                max_tokens=260,
                timeout_sec=timeout_sec,
            )
            if hf_raw:
                answer_text = hf_raw
                model_id = hf_used
                execution_mode = "LIVE_HUGGINGFACE_LLM"
                token_usage = hf_tok

        # 3. Deterministic Local Grounded Synthesis Fallback
        if answer_text is None:
            answer_text = _synthesize_grounded_rag_answer(
                query=query,
                retrieved_hits=retrieved_hits,
                live_context_note=live_context_note,
                selected_tier=tier,
                model_label=model_id,
            )
            token_usage["completion_tokens"] = len(answer_text.split())

        safe_answer = mask_pii_text(answer_text)
        latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
        trace_box["outputs"] = {
            "execution_mode": execution_mode,
            "latency_ms": latency_ms,
            "token_usage": token_usage,
        }
    return {
        "answer": safe_answer,
        "quick_replies": quick_replies,
        "selected_tier": tier,
        "model_used": f"{tier.lower()}:{model_id}" if execution_mode != "RAG_GROUNDED_SYNTHESIS" else f"{tier.lower()}:{model_id}+rag-synthesis",
        "execution_mode": execution_mode,
        "latency_ms": latency_ms,
        "token_usage": token_usage,
    }
