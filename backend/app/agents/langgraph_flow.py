from __future__ import annotations

import uuid
from typing import Any, TypedDict

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph

from app.core.redis_client import publish_workflow_event


class OTRWorkflowState(TypedDict, total=False):
    thread_id: str
    student_id: str
    domicile_type: str
    step_history: list[str]
    current_step: str
    guardrails_passed: bool
    confidence: float
    extracted_profile: dict[str, Any]
    status: str


def _node_draft_init(state: OTRWorkflowState) -> OTRWorkflowState:
    history = list(state.get("step_history", []))
    history.append("draft_initialized")
    return {"current_step": "draft_initialized", "step_history": history, "status": "IN_PROGRESS"}


def _node_domicile_router(state: OTRWorkflowState) -> str:
    if state.get("domicile_type") == "RAJASTHAN":
        return "jan_aadhaar_sync"
    return "docling_surya_ocr"


def _node_jan_aadhaar(state: OTRWorkflowState) -> OTRWorkflowState:
    history = list(state.get("step_history", []))
    history.append("jan_aadhaar_sync")
    return {"current_step": "jan_aadhaar_sync", "step_history": history, "confidence": 0.99}


def _node_doc_ocr(state: OTRWorkflowState) -> OTRWorkflowState:
    history = list(state.get("step_history", []))
    history.append("docling_surya_ocr")
    return {"current_step": "docling_surya_ocr", "step_history": history}


def _node_guardrails(state: OTRWorkflowState) -> OTRWorkflowState:
    history = list(state.get("step_history", []))
    history.append("guardrails_pii_check")
    return {"current_step": "guardrails_pii_check", "step_history": history, "guardrails_passed": True}


def _node_vector_rag_check(state: OTRWorkflowState) -> OTRWorkflowState:
    history = list(state.get("step_history", []))
    history.append("vector_rag_context_check")
    return {"current_step": "vector_rag_context_check", "step_history": history}


def _node_ready_for_edit(state: OTRWorkflowState) -> OTRWorkflowState:
    history = list(state.get("step_history", []))
    history.append("ready_for_student_review")
    return {"current_step": "ready_for_student_review", "step_history": history, "status": "READY_FOR_EDIT"}


_checkpointer = MemorySaver()


def build_otr_graph():
    builder = StateGraph(OTRWorkflowState)
    builder.add_node("draft_init", _node_draft_init)
    builder.add_node("jan_aadhaar_sync", _node_jan_aadhaar)
    builder.add_node("docling_surya_ocr", _node_doc_ocr)
    builder.add_node("guardrails_check", _node_guardrails)
    builder.add_node("vector_rag_check", _node_vector_rag_check)
    builder.add_node("ready_for_edit", _node_ready_for_edit)

    builder.add_edge(START, "draft_init")
    builder.add_conditional_edges(
        "draft_init",
        _node_domicile_router,
        {
            "jan_aadhaar_sync": "jan_aadhaar_sync",
            "docling_surya_ocr": "docling_surya_ocr",
        },
    )
    builder.add_edge("jan_aadhaar_sync", "guardrails_check")
    builder.add_edge("docling_surya_ocr", "guardrails_check")
    builder.add_edge("guardrails_check", "vector_rag_check")
    builder.add_edge("vector_rag_check", "ready_for_edit")
    builder.add_edge("ready_for_edit", END)

    return builder.compile(checkpointer=_checkpointer)


otr_graph = build_otr_graph()


async def run_otr_langgraph(
    *,
    thread_id: str | None = None,
    student_id: str,
    domicile_type: str,
    extracted_profile: dict[str, Any],
    confidence: float = 0.95,
) -> OTRWorkflowState:
    tid = thread_id or f"otr-{uuid.uuid4().hex[:12]}"
    config = {"configurable": {"thread_id": tid}}
    initial: OTRWorkflowState = {
        "thread_id": tid,
        "student_id": student_id,
        "domicile_type": domicile_type,
        "extracted_profile": extracted_profile,
        "confidence": confidence,
        "step_history": [],
    }
    final_state: OTRWorkflowState = initial
    async for event in otr_graph.astream(initial, config=config, stream_mode="values"):
        final_state = event
        await publish_workflow_event(
            tid,
            {
                "thread_id": tid,
                "step": event.get("current_step", "init"),
                "status": event.get("status", "IN_PROGRESS"),
                "domicile_type": domicile_type,
                "confidence": event.get("confidence", confidence),
            },
        )
    return final_state
