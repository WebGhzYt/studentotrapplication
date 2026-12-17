> **DISCLAIMER:** This repository and all agents/configurations are created **for learning purposes only**.  
> **System Creator & Owner:** **AI Forward Software Engineer - Rohit Jain**

# AGENTS.md — Agentic Architecture & Engineering Rules

This file governs all AI coding agents, LangGraph workflow agents, PydanticAI extractors, FastMCP tool servers, and human contributors working on the **AI-Native Student OTR & Multi-Stream Application Platform**.

---

## 1. Mandatory Branding & Compliance Directives
1. **Learning Purpose Banner (Non-Negotiable):** Every UI layout (`AppComponent` top & bottom) and every architecture/code document MUST display the notice: **"For Learning Purposes Only — AI Forward Software Engineer - Rohit Jain"**.
2. **Ownership Attribution:** Preserve **"AI Forward Software Engineer - Rohit Jain"** in document headers, footers, and API metadata (`/health`, OpenAPI title/contact).
3. **Zero-Leak Secrets Policy:** Never hardcode API keys (Gemini, OpenAI, Hugging Face, Jan Aadhaar live credentials, JWT private keys) in source files or Git. Use `.env` (gitignored) locally or Doppler / Cloud Secret Manager in deployment.
4. **PII Protection:** Raw Aadhaar, PAN, and Bank Account numbers MUST pass through `GuardrailsService` (`mask_pii`) before being written to `workflow_audit_events`, Langfuse/LangSmith traces, OpenTelemetry spans, or `document_embeddings`.

---

## 2. Multi-Agent & Tooling Topology

| Agent / Component | File Location | Responsibility | Guardrails / Constraints |
| :--- | :--- | :--- | :--- |
| **LangGraph OTR & Application Orchestrator** | `backend/app/agents/langgraph_flow.py` | Manages stateful lifecycle: `draft_init` → `domicile_router` → `jan_aadhaar_sync` / `doc_ocr_extract` → `pydantic_validate` → `guardrails_check` → `fee_schedule_guard` → `operator_review` (HITL interrupt) → `enrollment_mint`. | Must persist every transition to `workflow_audit_events` and emit SSE frames via Redis Pub/Sub. |
| **PydanticAI Identity Extractor** | `backend/app/services/ocr_pipeline.py` | Converts raw layout/OCR text (Docling + Surya OCR / multimodal) into strict typed JSON (`ExtractedIdentitySchema`). | Must never invent missing fields; returns `confidence` in `[0.0, 1.0]`. Confidence `< 0.80` routes to manual student edit. |
| **FastMCP Domain Server** | `backend/app/mcp/server.py` | Exposes deterministic tools (`sync_jan_aadhaar_profile`, `lookup_rajasthan_district`, `compute_subject_fees`, `check_duplicate_document`). | Read/compute tools only; never bypasses RBAC or fee rules. |
| **Guardrails Safety Agent** | `backend/app/services/guardrails_service.py` | Scans inputs for prompt injection and redacts Aadhaar/PAN/IFSC/Bank Account numbers from logs & vector chunks. | Blocks malicious prompt injections before LLM invocation. |
| **WebGPU / Client Pre-Check Agent** | `frontend/src/app/core/services/web-ai.service.ts` | Browser-side photo brightness/blur/face-box validation & offline field hints prior to presigned upload. | Never authoritative for KYC or fee calculations; server always re-verifies. |

---

## 3. Immutable Domain Invariants (Do Not Violate)

1. **Roles & RBAC (`student`, `operator`, `admin`):**
   - `student`: Manage own OTR, upload docs, preview/reuse docs, calculate fees, submit course applications.
   - `operator`: Inspect student listing, view AI/OCR & Jan Aadhaar evidence, Approve (mints deterministic Enrollment Number `ENR-{YY}-{STREAM}-{COURSE}-{SEQ}`) or Reject (requires remarks).
   - `admin`: Manage LLMs/SLMs/WebLLMs (Gemini, OpenAI, Hugging Face, Ollama, WebLLM), toggle Jan Aadhaar `LIVE_API` vs `MOCK_DATA` & credentials, CRUD Masters (Courses, Subjects, Streams, Open/Close Dates, Rajasthan Districts, Genders), inspect AI+Human Flow timelines, monitor latency/user activity, and manage SEO metadata.
2. **Domicile Branching:**
   - `RAJASTHAN`: Uses Jan Aadhaar ID + upload → `JanAadhaarService` (honors Admin `LIVE_API` vs `MOCK_DATA` setting).
   - `OUT_OF_RAJASTHAN`: Uses valid ID upload (`PAN`, `AADHAAR`, `DL`, `ID_CARD`) → `OCRPipeline` + `PydanticAI`.
   - All pre-filled OTR fields remain editable by the student before final submission.
3. **Address & District Master Rule:**
   - When `Rajasthan` is selected as domicile/state, District MUST be selected strictly from `master_districts` belonging to Rajasthan (`RJ`).
4. **Streams & Course Open Windows:**
   - Supported streams: `1`, `2`, `ODE-1`, `ODE-2`, `ODE-3`, `ODE-4`.
   - Applications cannot be submitted outside `form_schedules` (`open_date <= now <= close_date`).
5. **Deterministic Fee Calculation:**
   - **Rajasthan Female (`domicile_type == RAJASTHAN` and `FEMALE`):** **₹0.00 (100% Free)** across all courses, streams, and subjects.
   - **Out-of-Rajasthan Female (`OUT_OF_RAJASTHAN`) & Male / Non-Exempt:** `course.base_fee + sum(theory_subject_fee if THEORY|BOTH) + sum(practical_subject_fee if PRACTICAL|BOTH)`.
   - Frontend Signals show live estimates; FastAPI `FeeEngine` is the single source of truth on submission.

---

## 4. Repository Layout & Commands

- **Backend:** `backend/` (Python `3.12+`, FastAPI, SQLAlchemy async, Alembic, LangGraph, PydanticAI, FastMCP, LiteLLM, ARQ, Pytest)
- **Frontend:** `frontend/` (Angular v22 standalone + Signals + Tailwind CSS v4)
- **Local One-Click Runner:** `run_lcoal_all.bat` (starts backend on `:6007` and Angular on `:6006`; ports `6008`–`6009` reserved for FastMCP/telemetry)
- **Tests:**
  - Backend: `cd backend && .venv\Scripts\pytest -v`
  - Frontend build: `cd frontend && npm run build`

---
**For Learning Purposes Only** — **AI Forward Software Engineer - Rohit Jain**
