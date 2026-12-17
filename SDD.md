> **DISCLAIMER:** This Software Design Document (SDD) and system architecture are created **for learning purposes only**.  
> **Owner & Author:** **AI Forward Software Engineer - Rohit Jain**

---

# Software Design Document (SDD): AI-Native Student OTR & Multi-Stream Application Platform

| Document Metadata | Value |
| :--- | :--- |
| **System Name** | AI-Native Student One-Time Registration (OTR) & Course Application Portal |
| **Document Status** | Implementation-Ready Architecture Specification (v1.0) |
| **Owner / Architect** | **AI Forward Software Engineer - Rohit Jain** |
| **Target Stack** | Angular v22 + Tailwind CSS v4 + FastAPI v0.168 + LangGraph v1.3 + PostgreSQL 19 (`pgvector`) + Redis v8.12 |
| **Supported Roles** | `student`, `operator`, `admin` |
| **Compliance Notice** | **For Learning Purposes Only** — Zero-leak secrets, PII-masked telemetry, encrypted presigned storage |

---

## Table of Contents
1. [System Overview, Stack Matrix & Architecture Diagram](#1-system-overview-stack-matrix--architecture-diagram)
2. [OTR, KYC, 6-Tab Application & Multi-Role Data Flow](#2-otr-kyc-6-tab-application--multi-role-data-flow)
3. [Database Schema, Master Data & Vector Design](#3-database-schema-master-data--vector-design)
4. [LangGraph State Machine & Admin Flow Inspector Specification](#4-langgraph-state-machine--admin-flow-inspector-specification)
5. [FastAPI, Angular API Integration, FastMCP & Async Queue Contracts](#5-fastapi-angular-api-integration-fastmcp--async-queue-contracts)
6. [AI Governance, Observability, Testing & Deployment Plan](#6-ai-governance-observability-testing--deployment-plan)

---

## 1. System Overview, Stack Matrix & Architecture Diagram

### 1.1 Architectural Summary
The **Student OTR & Course Application Platform** is an AI-forward, event-driven portal built with a strict separation between the **Angular v22** client (Signals-first state, Tailwind CSS v4, WebLLM/ONNX WebGPU pre-validation) and a **Python 3.15 / FastAPI** backend orchestrating **LangGraph** stateful workflows, **PydanticAI** schema-enforced extraction, **FastMCP** tool servers, **Docling + Surya OCR** pipelines, and **LiteLLM** multi-provider model routing (Gemini, OpenAI, Hugging Face, and local Ollama).

Every student completes a **One-Time Registration (OTR)** anchored by mandatory live photo capture and domicile-aware identity verification:
- **Rajasthan Applicants:** Sync profile attributes via the **Jan Aadhaar API** (with an Admin-controlled **Live API vs. Mock Data** switch and credential vault).
- **Out-of-Rajasthan Applicants:** Upload valid identity documents (PAN, Aadhaar, Driving License, Institutional ID) parsed via **Docling + Surya OCR + PydanticAI**.

Once verified, OTR data and reusable files in the **Documents Tab** auto-populate course applications across streams (`1`, `2`, `ODE-1`, `ODE-2`, `ODE-3`, `ODE-4`), enforcing course/stream open-date windows, Rajasthan-only district masters, and deterministic gender/subject-type fee calculations (Female = free; Male = subject-wise Theory/Practical fee computation). **Operators** review applications and issue deterministic **Enrollment Numbers**, while **Admins** govern LLMs/SLMs/WebLLMs, inspect every AI/human step in a unified Flow Inspector, monitor latency/user activity, manage master tables, and control SEO metadata.

### 1.2 Latest Stable Technology Stack Matrix

| Layer | Technology | Target Latest Stable Version | Purpose & Architectural Role |
| :--- | :--- | :--- | :--- |
| **Frontend UI** | Angular | `v22.3.x` | Standalone components, Signal Forms, zoneless/OnPush default change detection |
| **Frontend State** | Angular Signals | Built-in (`v22.3.x`) | Reactive Signal stores for 6-tab OTR wizard, live fee calculation, SSE streams |
| **Frontend Styling** | Tailwind CSS | `v4.3.x` | Oxide CSS-first `@theme` design system, responsive Student/Operator/Admin portals |
| **Client-Side AI** | WebLLM + ONNX Runtime Web | `@mlc-ai/web-llm v0.2.86` / `onnxruntime-web v1.31.1` | WebGPU browser pre-validation: photo face/blur check, offline form hints, PII pre-scrub |
| **Backend Runtime** | Python | `3.15.3` (or `3.14.11` LTS) | Async-first runtime (`asyncio`, `uv` package management) |
| **Backend API** | FastAPI | `v0.168.x` | REST endpoints, OpenAPI 3.1 contracts, JWT/OIDC guards, RBAC middleware |
| **Real-Time Streaming** | FastAPI SSE / WebSockets | Built-in (`StreamingResponse` / WS) | Live LangGraph node progress, OCR extraction status, and Admin telemetry streams |
| **Agent Tooling** | FastMCP | `v4.2.9` | Model Context Protocol server exposing Jan Aadhaar, Fee Engine, Master Lookup, and Doc tools |
| **Agent Validation** | PydanticAI | `v2.71.0` | Strongly typed JSON output contracts for OCR fields, KYC matching, and verification verdicts |
| **Agent Orchestration** | LangGraph | `v1.3.0` | Stateful DAG/cycle orchestration with human-in-the-loop (`interrupt`) for Operator approval |
| **State Persistence** | LangGraph Postgres Checkpointer | `langgraph-checkpoint-postgres` | Durable thread state persistence for resuming interrupted OTR and draft applications |
| **LLM Gateway** | LiteLLM | `v1.113.4` | Unified routing, Admin-managed provider registry, fallback chains, rate/cost budgets |
| **Cloud & Hub LLMs** | Gemini, OpenAI, Hugging Face | Managed via LiteLLM | Multi-model reasoning, multimodal fallback, and Admin-selectable inference backends |
| **Local SLM** | Ollama | `v0.40.22` | Air-gapped/on-prem local inference for PII-sensitive OCR post-correction & summarization |
| **Document Parsing** | Docling | `v2.158.0` | Layout-aware PDF, marksheet, and table extraction |
| **OCR Engine** | Surya OCR | `v0.24.1` | Multilingual Indian ID OCR (PAN, Aadhaar, Driving License, Jan Aadhaar receipts) |
| **Relational DB** | PostgreSQL | `19.0` | System of record for OTR profiles, applications, masters, schedules, and audit trails |
| **Vector Store & Index** | `pgvector` + HNSW | `pgvector v0.8.7` | Semantic document deduplication and RAG over uploaded PDFs/IDs with HNSW index |
| **DB Migrations** | Alembic | `1.20.1` | Versioned DDL migrations and seed pipelines |
| **Cache & Broker** | Redis | `8.12.0` | JWT session/refresh store, JTI revocation, rate limiting, idempotency keys, SSE pub/sub |
| **Async Task Queue** | ARQ | `0.28.0` | Async Redis worker for non-blocking OCR, embedding generation, and PDF receipt rendering |
| **AI Observability** | Langfuse / LangSmith | Langfuse `v4.92+` (SDK `v5`) / LangSmith | Prompt tracing, token cost, per-agent/model latency tracking, evaluation datasets |
| **System Telemetry** | OpenTelemetry | `opentelemetry-api v1.46.1` | Distributed end-to-end trace propagation across Angular → FastAPI → LangGraph → PostgreSQL |
| **AI Safety** | Guardrails AI | `0.11.0` | Input prompt-injection defense and output PII masking (Aadhaar/PAN/Bank redaction) |
| **Object Storage** | Cloudflare R2 / AWS S3 / Firebase Storage | S3-compatible / GCS SDK | KMS-encrypted presigned-URL storage for live photos, IDs, and marksheets |
| **Auth & Secrets** | OAuth 2.0 / OIDC + JWT + Doppler | RS256/EdDSA + Argon2id + Doppler | Hybrid SSO + password login, RBAC (`student`, `operator`, `admin`), zero-leak secret injection |
| **Container & Testing** | Docker Compose, Playwright, Pytest, DeepEval | `Playwright v1.66.0`, `Pytest v9.2.0`, `DeepEval v4.3.7` | Local parity stack, responsive/E2E browser tests, unit/integration, and LLM faithfulness evals |
| **Hosting & VCS** | Git, Vercel, Firebase | Git + Vercel (Angular SSR) + Firebase/Cloud Run | Clean CI/CD pipeline with zero committed secrets |

### 1.3 High-Level System Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Angular v22 Client (Signals + Tailwind CSS v4)"]
        UI_Banner["Global Top & Bottom Banner: Learning Purpose Only - Rohit Jain"]
        Portal_Student["Student Portal: 6-Tab OTR & Application Wizard"]
        Portal_Operator["Operator Portal: Review Queue & Enrollment Generator"]
        Portal_Admin["Admin Command Center: LLM/SLM, Flow Inspector, Masters, SEO"]
        Client_AI["Client AI: WebLLM v0.2.86 + ONNX WebGPU (Photo/Blur/Form Hints)"]
        UI_Banner --> Portal_Student
        Portal_Student --> Client_AI
    end

    subgraph Edge["Auth & API Gateway"]
        Auth_Gw["OAuth 2.0 / OIDC SSO + Email/Password + JWT RS256"]
        API["FastAPI v0.168 (REST + SSE + RBAC Middleware)"]
        Guard["Guardrails AI v0.11 (Injection Defense & PII Masking)"]
    end

    subgraph Orchestration["AI Orchestration & Tooling"]
        LG["LangGraph v1.3 Orchestrator"]
        CP["Postgres Checkpointer (Thread Resume)"]
        PAI["PydanticAI v2.71 (Strict Typed Schemas)"]
        MCP["FastMCP v4.2.9 Tool Server"]
        LG <--> CP
        LG --> PAI
        LG <--> MCP
    end

    subgraph Workers["Async Processing & Document AI"]
        Redis["Redis v8.12 (JWT Revocation, Rate Limit, Cache, PubSub)"]
        ARQ["ARQ v0.28 Async Workers"]
        OCR["Docling v2.158 + Surya OCR v0.24"]
        JanAPI["Jan Aadhaar Adapter (Admin Toggle: Live API / Mock)"]
        Redis <--> ARQ
        ARQ --> OCR
        MCP --> JanAPI
    end

    subgraph Models["LiteLLM v1.113 Unified Gateway (Admin Managed)"]
        Lite["LiteLLM Router + Fallback + Cost Tracker"]
        CloudLLM["Cloud LLMs: Gemini / OpenAI / Hugging Face"]
        LocalSLM["Local SLM: Ollama v0.40"]
        Lite --> CloudLLM
        Lite --> LocalSLM
    end

    subgraph Data_Obs["Persistence, Storage & Observability"]
        PG["PostgreSQL 19 + pgvector v0.8.7 (HNSW Index)"]
        Obj["Encrypted Object Storage (R2 / S3 / Firebase Storage)"]
        Obs["Langfuse v4 / LangSmith + OpenTelemetry v1.46"]
    end

    Portal_Student <--> Auth_Gw
    Portal_Operator <--> Auth_Gw
    Portal_Admin <--> Auth_Gw
    Auth_Gw --> API
    API <--> Guard
    Guard <--> LG
    API <--> Redis
    API --> ARQ
    API <--> PG
    PAI --> Lite
    LG --> Obs
    API --> Obs
    ARQ --> PG
    ARQ --> Obj
    Portal_Student -. "Presigned PUT/GET" .-> Obj
```

> **Section Ownership:** *AI Forward Software Engineer - Rohit Jain* — Architecture designed for zero-trust boundaries, modular AI routing, and seamless multi-role governance.

---

## 2. OTR, KYC, 6-Tab Application & Multi-Role Data Flow

### 2.1 Authentication, Hybrid Login & RBAC Flow
1. **Login Options:** Users authenticate via either:
   - **SSO (OAuth 2.0 / OIDC):** Redirects to configured IdP (Google/Institutional OIDC) with PKCE (`code_challenge`), returning an authorization code exchanged server-side by FastAPI.
   - **Credential Login:** Email/Username + Password verified against `Argon2id` password hashes stored in PostgreSQL.
2. **JWT + Redis Session Issuance:**
   - FastAPI mints a short-lived **Access JWT** (`15 min`, signed `RS256`, containing `sub`, `role`, `jti`, `otr_id`) and an opaque **Refresh Token** (`7 days`, `HttpOnly`, `Secure`, `SameSite=Strict`).
   - Redis stores `session:refresh:{jti}` with user metadata and tracks active sessions (`active_sessions:{role}:{user_id}`) for **Admin Live Activity Monitoring** and instant forced logout/revocation.
3. **RBAC Roles:**
   - `student`: Create/update own OTR, upload documents, submit applications, view fee breakdown & enrollment receipts.
   - `operator`: View assigned/pending student applications, inspect AI/OCR evidence & documents, approve/reject with remarks, generate Enrollment Number.
   - `admin`: Full access to LLM/SLM/WebLLM registry, Jan Aadhaar Live/Mock toggle & credentials, Master Data & Form Date Windows, AI/Human Flow Inspector, Latency/User Telemetry, and SEO configuration.

### 2.2 Domicile-Based OTR & KYC Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Student
    participant Angular as Angular v22 + WebGPU
    participant FastAPI as FastAPI + Guardrails
    participant LangGraph as LangGraph + Checkpointer
    participant JanAadhaar as Jan Aadhaar Adapter
    participant ARQ_OCR as ARQ + Docling/Surya
    participant LiteLLM as LiteLLM (Gemini/Ollama)
    participant S3 as Encrypted Storage
    participant PG as PostgreSQL 19 + pgvector

    Student->>Angular: Login (SSO or Password) -> Select Domicile
    Angular->>Angular: Capture Live Photo + ONNX WebGPU Face/Blur Check
    Angular->>FastAPI: POST /api/v1/storage/presign (photo)
    FastAPI-->>Angular: Presigned PUT URL (KMS Encrypted)
    Angular->>S3: Upload Live Photo directly
    
    alt Domicile == Rajasthan
        Student->>Angular: Enter Jan Aadhaar ID + Upload Jan Aadhaar PDF/Image
        Angular->>FastAPI: POST /api/v1/otr/sync-jan-aadhaar
        FastAPI->>LangGraph: Start/Resume Thread (jan_aadhaar_sync)
        LangGraph->>JanAadhaar: Check Admin Mode (LIVE_API vs MOCK_DATA)
        JanAadhaar-->>LangGraph: Verified Citizen Record (Name, DOB, Gender, District, Bank)
        LangGraph-->>FastAPI: SSE Event (auto_filled_from_jan_aadhaar)
    else Domicile == Out of Rajasthan
        Student->>Angular: Select Doc Type (PAN / Aadhaar / DL / ID Card) & Upload
        Angular->>S3: Upload ID via Presigned PUT URL
        Angular->>FastAPI: POST /api/v1/otr/parse-document
        FastAPI->>ARQ_OCR: Enqueue OCR + Embedding Job
        ARQ_OCR->>S3: Fetch Encrypted File
        ARQ_OCR->>ARQ_OCR: Docling Layout + Surya OCR Extraction
        ARQ_OCR->>LiteLLM: PydanticAI Schema Extraction (with Guardrails PII Check)
        LiteLLM-->>ARQ_OCR: Typed StudentIdentitySchema JSON
        ARQ_OCR->>PG: Store Extracted JSON + HNSW Vector Embedding
        ARQ_OCR-->>FastAPI: Redis PubSub -> SSE Event (ocr_completed)
    end
    FastAPI-->>Angular: Pre-filled Editable OTR Fields (Tabs 1-3 + Tab 5)
    Student->>Angular: Review/Edit Pre-filled Fields -> Save Master OTR Profile
```

### 2.3 Six-Tab Application Wizard & Deterministic Fee Engine
Once OTR is saved, the student launches an application for a specific **Course** and **Stream** (`1`, `2`, `ODE-1`, `ODE-2`, `ODE-3`, `ODE-4`). FastAPI checks the **Course-Stream Open Window Master** (`open_date <= NOW() <= close_date`) before permitting draft creation.

| Tab # | Tab Name | Key Fields & Domain Rules | Reuse & AI Assistance |
| :---: | :--- | :--- | :--- |
| **1** | **Personal Details** | Full Name, Father/Mother Name, DOB, **Gender** (Master), Category, Domicile (`Rajasthan` / `Out of Rajasthan`), Live Photo | Pre-filled from OTR; editable within policy limits |
| **2** | **Address** | Line 1/2, Pincode, **State** (Master), **District** | **Rajasthan-Only District Enforcement:** If State == Rajasthan (or Rajasthan domicile), District dropdown is strictly populated from `master_districts` (Rajasthan districts only). |
| **3** | **Bank** | Account Holder Name, Bank Name, Branch, IFSC, Account Number | Pre-filled from Jan Aadhaar/OTR; encrypted at rest (`AES-256-GCM`) & masked (`XXXX1234`) in logs/UI |
| **4** | **Subjects of Respective Course** | Course dropdown, Stream (`1`, `2`, `ODE-1..4`), Multi-select Subjects (`THEORY`, `PRACTICAL`, `BOTH`) | **Live Fee Calculator** updates instantly via Angular Signals on subject/gender changes |
| **5** | **Documents** | Master OTR Docs (Photo, Jan Aadhaar / PAN / DL / Aadhaar) + Course Marksheets | **Zero-Reupload Reuse:** Existing verified docs from `otr_documents` are auto-linked via presigned GET preview |
| **6** | **Preview & Submit** | Consolidated read-only summary, itemized fee sheet, declaration checkbox, Submit | Server-side authoritative fee re-verification + triggers LangGraph `operator_review` interrupt |

#### Deterministic Fee Calculation Formula
Let `gender` be the applicant's selected master gender, `course` be the selected master course (`theory_subject_fee`, `practical_subject_fee`, `base_fee`), and `S` be the list of selected subjects where each subject `s` has `subject_type` in `{THEORY, PRACTICAL, BOTH}`:

```python
def calculate_application_fee(gender_code: str, course: CourseMaster, subjects: list[SubjectMaster]) -> FeeBreakdown:
    # Rule 1: Female students are 100% exempt (Free)
    if gender_code.upper() == "FEMALE":
        return FeeBreakdown(
            is_exempt=True,
            exemption_reason="FEMALE_CANDIDATE_FREE_POLICY",
            theory_fee_total=Decimal("0.00"),
            practical_fee_total=Decimal("0.00"),
            base_fee=Decimal("0.00"),
            grand_total=Decimal("0.00"),
        )

    # Rule 2: Male (and non-exempt) subject-wise Practical & Theory calculation
    theory_total = Decimal("0.00")
    practical_total = Decimal("0.00")
    for subj in subjects:
        if subj.subject_type in ("THEORY", "BOTH"):
            theory_total += course.theory_subject_fee
        if subj.subject_type in ("PRACTICAL", "BOTH"):
            practical_total += course.practical_subject_fee

    grand_total = course.base_fee + theory_total + practical_total
    return FeeBreakdown(
        is_exempt=False,
        exemption_reason=None,
        theory_fee_total=theory_total,
        practical_fee_total=practical_total,
        base_fee=course.base_fee,
        grand_total=grand_total,
    )
```

### 2.4 Operator Approval & Enrollment Issuance Flow
1. **Operator Queue:** Operator views paginated student applications filtered by `status = UNDER_REVIEW`, `course_id`, `stream_code`, and `domicile_type`.
2. **Evidence Inspection:** Operator reviews Tab 1–5 data, AI OCR confidence scores, Jan Aadhaar verification badge, Guardrails flags, and presigned Document previews.
3. **Decision Action:**
   - **Approve:** Resumes the paused LangGraph thread with `decision = "APPROVED"`, atomically acquires a PostgreSQL sequence lock (`enrollment_seq`), generates a unique **Enrollment Number** (format: `ENR-{YY}-{STREAM}-{COURSE_CODE}-{SEQ:06d}`), persists `enrollment_no`, and enqueues an ARQ job to render the official Enrollment Certificate PDF.
   - **Reject:** Resumes LangGraph with `decision = "REJECTED"` + mandatory `rejection_reason`, notifies the student via email/portal notification, and allows re-submission if the course-stream window remains open.

> **Section Ownership:** *AI Forward Software Engineer - Rohit Jain* — Guarantees deterministic financial/enrollment business logic backed by AI-accelerated KYC.

---

## 3. Database Schema, Master Data & Vector Design

### 3.1 Entity-Relationship Overview

```mermaid
erDiagram
    users ||--o| student_profiles : "owns OTR"
    student_profiles ||--o{ otr_documents : "stores reusable docs"
    student_profiles ||--o{ applications : "submits"
    otr_documents ||--o{ document_embeddings : "vectorized into"
    master_courses ||--o{ master_subjects : "contains"
    master_courses ||--o{ form_schedules : "opens per stream"
    master_streams ||--o{ form_schedules : "defines window"
    applications ||--o{ application_subjects : "selects"
    master_subjects ||--o{ application_subjects : "referenced by"
    applications ||--o{ workflow_audit_events : "logs AI & Human steps"
    master_states ||--o{ master_districts : "contains (RJ enforced)"
```

### 3.2 Core PostgreSQL 19 + `pgvector` v0.8.7 DDL Specification

```sql
-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- 1. Identity & RBAC Users
CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           VARCHAR(255) NOT NULL UNIQUE,
    password_hash   TEXT,                                   -- Nullable for SSO-only accounts (Argon2id)
    sso_provider    VARCHAR(50),                            -- 'google', 'oidc_institutional', NULL
    sso_subject_id  VARCHAR(255),
    role            VARCHAR(20) NOT NULL CHECK (role IN ('student', 'operator', 'admin')),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_users_sso UNIQUE (sso_provider, sso_subject_id)
);

-- 2. Master Tables (Admin Managed)
CREATE TABLE master_genders (
    id              SMALLSERIAL PRIMARY KEY,
    code            VARCHAR(20) NOT NULL UNIQUE,            -- 'MALE', 'FEMALE', 'OTHER'
    label           VARCHAR(50) NOT NULL,
    is_fee_exempt   BOOLEAN NOT NULL DEFAULT FALSE          -- TRUE for FEMALE
);

CREATE TABLE master_states (
    id              SMALLSERIAL PRIMARY KEY,
    code            VARCHAR(10) NOT NULL UNIQUE,            -- e.g., 'RJ', 'MH', 'DL'
    name            VARCHAR(100) NOT NULL UNIQUE,
    is_home_state   BOOLEAN NOT NULL DEFAULT FALSE          -- TRUE for Rajasthan
);

CREATE TABLE master_districts (
    id              SERIAL PRIMARY KEY,
    state_id        SMALLINT NOT NULL REFERENCES master_states(id) ON DELETE RESTRICT,
    code            VARCHAR(20) NOT NULL,
    name            VARCHAR(100) NOT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT uq_district_state_name UNIQUE (state_id, name)
);

CREATE TABLE master_streams (
    id              SMALLSERIAL PRIMARY KEY,
    code            VARCHAR(16) NOT NULL UNIQUE,            -- '1', '2', 'ODE-1', 'ODE-2', 'ODE-3', 'ODE-4'
    label           VARCHAR(80) NOT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE master_courses (
    id                      SERIAL PRIMARY KEY,
    code                    VARCHAR(30) NOT NULL UNIQUE,
    name                    VARCHAR(150) NOT NULL,
    base_fee                NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    theory_subject_fee      NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    practical_subject_fee   NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE master_subjects (
    id              SERIAL PRIMARY KEY,
    course_id       INTEGER NOT NULL REFERENCES master_courses(id) ON DELETE CASCADE,
    code            VARCHAR(30) NOT NULL,
    name            VARCHAR(150) NOT NULL,
    subject_type    VARCHAR(16) NOT NULL CHECK (subject_type IN ('THEORY', 'PRACTICAL', 'BOTH')),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT uq_course_subject_code UNIQUE (course_id, code)
);

CREATE TABLE form_schedules (
    id              SERIAL PRIMARY KEY,
    course_id       INTEGER NOT NULL REFERENCES master_courses(id) ON DELETE CASCADE,
    stream_id       SMALLINT NOT NULL REFERENCES master_streams(id) ON DELETE RESTRICT,
    academic_year   VARCHAR(9) NOT NULL,                    -- e.g., '2026-2027'
    open_date       TIMESTAMPTZ NOT NULL,
    close_date      TIMESTAMPTZ NOT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT chk_schedule_dates CHECK (close_date > open_date),
    CONSTRAINT uq_schedule_course_stream_year UNIQUE (course_id, stream_id, academic_year)
);

-- 3. Student Master OTR Profile
CREATE TABLE student_profiles (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                 UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    otr_number              VARCHAR(32) NOT NULL UNIQUE,    -- e.g., 'OTR2026000001'
    domicile_type           VARCHAR(20) NOT NULL CHECK (domicile_type IN ('RAJASTHAN', 'OUT_OF_RAJASTHAN')),
    jan_aadhaar_id          VARCHAR(20),
    jan_aadhaar_sync_mode   VARCHAR(16),                    -- 'LIVE_API' | 'MOCK_DATA' | NULL
    id_doc_type             VARCHAR(30),                    -- 'JAN_AADHAAR', 'PAN', 'AADHAAR', 'DL', 'ID_CARD'
    id_doc_number_hash      VARCHAR(64),                    -- SHA-256 salted hash for duplicate prevention
    id_doc_number_enc       BYTEA,                          -- AES-256-GCM encrypted identifier
    full_name               VARCHAR(150) NOT NULL,
    father_name             VARCHAR(150),
    mother_name             VARCHAR(150),
    dob                     DATE NOT NULL,
    gender_id               SMALLINT NOT NULL REFERENCES master_genders(id),
    photo_storage_key       TEXT NOT NULL,                  -- Encrypted object storage key
    address_line1           VARCHAR(255) NOT NULL,
    address_line2           VARCHAR(255),
    state_id                SMALLINT NOT NULL REFERENCES master_states(id),
    district_id             INTEGER REFERENCES master_districts(id),
    district_name_other     VARCHAR(100),                   -- Non-Rajasthan free/lookup text if applicable
    pincode                 VARCHAR(10) NOT NULL,
    bank_account_holder     VARCHAR(150),
    bank_name               VARCHAR(120),
    bank_ifsc               VARCHAR(15),
    bank_account_enc        BYTEA,                          -- Encrypted bank account number
    bank_account_last4      CHAR(4),
    is_kyc_verified         BOOLEAN NOT NULL DEFAULT FALSE,
    langgraph_thread_id     VARCHAR(100),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_otr_identity_dedup UNIQUE (domicile_type, id_doc_type, id_doc_number_hash)
);

-- 4. Reusable OTR Documents Repository (Documents Tab)
CREATE TABLE otr_documents (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id          UUID NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
    doc_category        VARCHAR(40) NOT NULL,               -- 'LIVE_PHOTO', 'JAN_AADHAAR', 'PAN', 'DL', 'AADHAAR', 'MARKSHEET'
    file_name           VARCHAR(255) NOT NULL,
    mime_type           VARCHAR(100) NOT NULL,
    file_size_bytes     BIGINT NOT NULL,
    sha256_checksum     CHAR(64) NOT NULL,
    storage_key         TEXT NOT NULL UNIQUE,
    ocr_extracted_json  JSONB,                              -- Validated PydanticAI structured output
    ocr_confidence      NUMERIC(4,3),
    verification_status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                        CHECK (verification_status IN ('PENDING', 'AI_VERIFIED', 'HUMAN_VERIFIED', 'REJECTED')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_student_doc_checksum UNIQUE (student_id, doc_category, sha256_checksum)
);

-- 5. Vector Store with HNSW Index (pgvector v0.8.7)
CREATE TABLE document_embeddings (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id     UUID NOT NULL REFERENCES otr_documents(id) ON DELETE CASCADE,
    student_id      UUID NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
    chunk_index     INTEGER NOT NULL DEFAULT 0,
    chunk_text_mask TEXT NOT NULL,                          -- PII-masked text via Guardrails AI
    embedding       VECTOR(768) NOT NULL,                   -- Normalized embedding vector
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_doc_chunk UNIQUE (document_id, chunk_index)
);

CREATE INDEX idx_document_embeddings_hnsw
    ON document_embeddings
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 128);

-- 6. Course & Stream Applications
CREATE TABLE applications (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_no      VARCHAR(32) NOT NULL UNIQUE,
    student_id          UUID NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
    course_id           INTEGER NOT NULL REFERENCES master_courses(id),
    stream_id           SMALLINT NOT NULL REFERENCES master_streams(id),
    academic_year       VARCHAR(9) NOT NULL,
    status              VARCHAR(24) NOT NULL DEFAULT 'DRAFT'
                        CHECK (status IN ('DRAFT', 'AI_VALIDATED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED')),
    is_fee_exempt       BOOLEAN NOT NULL DEFAULT FALSE,
    theory_fee_total    NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    practical_fee_total NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    base_fee            NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    total_fee           NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    enrollment_no       VARCHAR(40) UNIQUE,                 -- Issued strictly on Operator approval
    reviewed_by         UUID REFERENCES users(id),
    review_remarks      TEXT,
    reviewed_at         TIMESTAMPTZ,
    langgraph_thread_id VARCHAR(100),
    submitted_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Composite Duplicate-Prevention Constraint: 1 active application per Student + Course + Stream + Year
    CONSTRAINT uq_student_course_stream_year UNIQUE (student_id, course_id, stream_id, academic_year)
);

CREATE TABLE application_subjects (
    id              BIGSERIAL PRIMARY KEY,
    application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    subject_id      INTEGER NOT NULL REFERENCES master_subjects(id),
    applied_type    VARCHAR(16) NOT NULL CHECK (applied_type IN ('THEORY', 'PRACTICAL', 'BOTH')),
    fee_charged     NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    CONSTRAINT uq_app_subject UNIQUE (application_id, subject_id)
);

-- 7. Admin Governance: LLM/SLM/WebLLM Configs, Jan Aadhaar Config, SEO, and Flow Audit Timeline
CREATE TABLE llm_provider_configs (
    id              SERIAL PRIMARY KEY,
    provider        VARCHAR(30) NOT NULL CHECK (provider IN ('GEMINI', 'OPENAI', 'HUGGINGFACE', 'OLLAMA', 'WEBLLM')),
    model_alias     VARCHAR(100) NOT NULL UNIQUE,           -- e.g., 'ocr-extractor-primary', 'client-precheck'
    model_id        VARCHAR(150) NOT NULL,                  -- e.g., 'gemini/gemini-2.5-pro', 'ollama/qwen3:8b'
    is_enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    priority_order  SMALLINT NOT NULL DEFAULT 1,
    max_tokens      INTEGER NOT NULL DEFAULT 2048,
    temperature     NUMERIC(3,2) NOT NULL DEFAULT 0.00,
    endpoint_url    TEXT,
    secret_ref_key  VARCHAR(120),                           -- Reference key in Doppler / Secret Manager
    updated_by      UUID REFERENCES users(id),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE jan_aadhaar_configs (
    id              SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    mode            VARCHAR(16) NOT NULL DEFAULT 'MOCK_DATA' CHECK (mode IN ('LIVE_API', 'MOCK_DATA')),
    api_base_url    TEXT NOT NULL,
    client_id_enc   BYTEA,
    api_key_enc     BYTEA,
    timeout_ms      INTEGER NOT NULL DEFAULT 5000,
    updated_by      UUID REFERENCES users(id),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE seo_configs (
    id              SERIAL PRIMARY KEY,
    route_path      VARCHAR(120) NOT NULL UNIQUE,           -- '/', '/apply', '/otr'
    meta_title      VARCHAR(160) NOT NULL,
    meta_desc       VARCHAR(320) NOT NULL,
    keywords        TEXT,
    og_image_url    TEXT,
    robots_index    BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by      UUID REFERENCES users(id),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Unified AI + Human Flow Audit Timeline (Powers Admin Flow Inspector)
CREATE TABLE workflow_audit_events (
    id              BIGSERIAL PRIMARY KEY,
    correlation_id  UUID NOT NULL,
    entity_type     VARCHAR(24) NOT NULL CHECK (entity_type IN ('OTR', 'APPLICATION', 'ADMIN_CONFIG')),
    entity_id       UUID NOT NULL,
    actor_type      VARCHAR(20) NOT NULL CHECK (actor_type IN ('AI_AGENT', 'OCR_ENGINE', 'GUARDRAILS', 'STUDENT', 'OPERATOR', 'ADMIN', 'SYSTEM')),
    actor_id        UUID,
    step_name       VARCHAR(80) NOT NULL,                   -- e.g., 'surya_ocr', 'pydantic_extract', 'operator_approve'
    model_used      VARCHAR(100),
    latency_ms      INTEGER,
    token_usage     JSONB,                                  -- {"prompt_tokens": 310, "completion_tokens": 95}
    status          VARCHAR(20) NOT NULL,                   -- 'SUCCESS', 'BLOCKED', 'INTERRUPTED', 'FAILED'
    trace_id        VARCHAR(64),                            -- OpenTelemetry / Langfuse Trace ID
    payload_masked  JSONB,                                  -- PII-masked snapshot
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_entity_timeline ON workflow_audit_events (entity_type, entity_id, created_at ASC);
CREATE INDEX idx_audit_model_perf ON workflow_audit_events (model_used, created_at DESC);
```

### 3.3 Alembic Migration Strategy & Duplicate Prevention
- **Alembic `v1.20.1` Discipline:** Every schema change uses forward-only, reviewable revisions (`alembic revision --autogenerate`) with explicit `CREATE INDEX CONCURRENTLY` blocks executed outside transactions for zero-downtime HNSW/B-Tree updates.
- **Seed Migrations:** Initial migration seeds `master_genders` (`FEMALE` with `is_fee_exempt = TRUE`), `master_streams` (`1`, `2`, `ODE-1`, `ODE-2`, `ODE-3`, `ODE-4`), Indian `master_states`, and the complete list of **Rajasthan `master_districts`** (linked strictly to `state_id` where `code = 'RJ'`).
- **Duplicate Prevention Constraints:**
  1. `uq_otr_identity_dedup`: Blocks duplicate OTR profiles for the same `(domicile_type, id_doc_type, id_doc_number_hash)`.
  2. `uq_student_doc_checksum`: Prevents redundant storage & re-vectorization of identical files in the Documents Tab.
  3. `uq_student_course_stream_year`: Guarantees one active application per student per `(course_id, stream_id, academic_year)`.

> **Section Ownership:** *AI Forward Software Engineer - Rohit Jain* — Normalized relational integrity fused with HNSW semantic vector indexing and strict auditability.

---

## 4. LangGraph State Machine & Admin Flow Inspector Specification

### 4.1 OTR & Application LangGraph State Machine (`v1.3.0`)

```mermaid
stateDiagram-v2
    [*] --> DraftInitialized : Student starts OTR / Application
    DraftInitialized --> DomicileRouter : Evaluate domicile_type

    DomicileRouter --> JanAadhaarSync : Rajasthan Selected
    DomicileRouter --> DoclingSuryaOCR : Out of Rajasthan Selected

    JanAadhaarSync --> PydanticValidation : API/Mock Record Returned
    DoclingSuryaOCR --> PydanticValidation : Raw OCR & Layout Parsed

    PydanticValidation --> GuardrailsPIICheck : Schema Valid
    PydanticValidation --> ManualCorrectionRequired : Low Confidence (< 0.80)
    ManualCorrectionRequired --> GuardrailsPIICheck : Student Edits Fields

    GuardrailsPIICheck --> FeeAndScheduleCheck : Safe & Masked
    FeeAndScheduleCheck --> ReadyForPreview : Window Open & Fee Computed
    ReadyForPreview --> OperatorReviewInterrupt : Student Submits (LangGraph interrupt)

    state OperatorReviewInterrupt {
        [*] --> WaitingForOperator
        WaitingForOperator --> OperatorApproved : Approve Clicked
        WaitingForOperator --> OperatorRejected : Reject + Remarks
    }

    OperatorApproved --> EnrollmentIssued : Mint ENR Number + ARQ Receipt PDF
    OperatorRejected --> DraftInitialized : Reopen if Schedule Active
    EnrollmentIssued --> [*]
```

### 4.2 State Schema, Guards & Postgres Checkpointer Recovery
- **Typed `ApplicationWorkflowState` (TypedDict / Pydantic v2):**
  - `thread_id: str`, `student_id: str`, `application_id: Optional[str]`, `domicile_type: Literal["RAJASTHAN", "OUT_OF_RAJASTHAN"]`
  - `current_step: str`, `ocr_confidence: float`, `extracted_fields: dict`, `guardrails_passed: bool`
  - `fee_breakdown: dict`, `operator_decision: Optional[Literal["APPROVED", "REJECTED"]]`, `enrollment_no: Optional[str]`
- **Guards:**
  1. `ScheduleWindowGuard`: Rejects transition to `OperatorReviewInterrupt` if `NOW() NOT BETWEEN open_date AND close_date`.
  2. `RajasthanDistrictGuard`: Enforces `district_id IN (SELECT id FROM master_districts WHERE state_id = RJ_ID)` when `state == 'RJ'`.
  3. `ConfidenceGuard`: Routes OCR payloads with `ocr_confidence < 0.80` to `ManualCorrectionRequired` and flags fields in Angular UI with amber highlights.
- **Postgres Checkpointer Recovery:**
  - `AsyncPostgresSaver` persists serialized checkpoints after every node execution keyed by `thread_id`.
  - If a student drops off mid-OTR or refreshes the browser, `GET /api/v1/workflows/{thread_id}/state` rehydrates the exact tab, pre-filled fields, and SSE stream cursor without re-running expensive OCR or Jan Aadhaar calls.
- **SSE Event Emissions:** Each LangGraph `astream_events(version="v2")` hook pushes JSON frames over Redis Pub/Sub to FastAPI SSE:
  `event: workflow_step` → `{"step": "surya_ocr", "status": "completed", "latency_ms": 642, "model": "surya-0.24.1", "progress": 60}`.

### 4.3 Admin Flow Inspector (AI + Human Traceability)
Every node in LangGraph emits a structured record to `workflow_audit_events` linked by `correlation_id` and `trace_id`. In the **Admin Flow Inspector UI**, administrators select any OTR or Application ID to view a chronological visual timeline showing:
1. **Client-Side AI Step:** WebLLM/ONNX photo quality & blur score.
2. **OCR / Jan Aadhaar Step:** Mode used (`LIVE_API` vs `MOCK_DATA` or `Docling + Surya`), execution time (ms), confidence score.
3. **LLM Extraction Step:** LiteLLM routed model (e.g., `gemini-2.5-flash` or fallback `ollama/qwen3:8b`), prompt/completion tokens, cost, and Langfuse trace deep-link.
4. **Guardrails AI Step:** Prompt-injection pass/block status and masked fields log.
5. **Human Checkpoint:** Operator identity, timestamp, remarks, and issued **Enrollment Number**.

> **Section Ownership:** *AI Forward Software Engineer - Rohit Jain* — Durable human-in-the-loop state machine with full-spectrum AI-to-human observability.

---

## 5. FastAPI, Angular API Integration, FastMCP & Async Queue Contracts

### 5.1 Complete REST & SSE Endpoint Contracts (Backend + Angular API Surface)

| Domain / Role | Method & Endpoint | Request / Response Summary | Guard / Cache |
| :--- | :--- | :--- | :--- |
| **Auth** | `POST /api/v1/auth/login` | `{email, password}` → `{access_token, role, user}` + `HttpOnly` refresh cookie | Argon2id + Redis rate limit |
| **Auth** | `POST /api/v1/auth/sso/{provider}/callback` | `{code, code_verifier}` → OIDC exchange → JWT + Redis session | PKCE + OIDC state in Redis |
| **Auth** | `POST /api/v1/auth/refresh` / `logout` | Rotates refresh token or revokes `jti` in Redis | Redis JTI allowlist |
| **Student OTR** | `GET /api/v1/otr/me` | Returns saved OTR profile, tabs 1–3, and reusable docs | RBAC `student` |
| **Student OTR** | `POST /api/v1/otr/sync-jan-aadhaar` | `{jan_aadhaar_id, doc_key}` → Triggers LangGraph Jan Aadhaar node | Admin Live/Mock toggle |
| **Student OTR** | `POST /api/v1/otr/parse-document` | `{doc_id, doc_type}` → Enqueues ARQ Docling/Surya + PydanticAI job | Returns `thread_id` |
| **Student OTR** | `PUT /api/v1/otr/me` | Saves/updates editable pre-filled OTR profile & bank details | Rajasthan district guard |
| **Storage** | `POST /api/v1/storage/presign-upload` | `{category, mime_type, sha256}` → KMS-encrypted presigned PUT URL | Allowed MIME/size check |
| **Storage** | `GET /api/v1/storage/documents/{doc_id}/url` | Returns short-lived (`120s`) presigned GET URL for Documents Tab | Owner or Operator/Admin |
| **Applications** | `POST /api/v1/applications/calculate-fee` | `{course_id, stream_id, gender_id, subject_ids[]}` → Itemized `FeeBreakdown` | Deterministic engine |
| **Applications** | `POST /api/v1/applications` | Creates/submits application; validates schedule window & duplicate constraint | Resumes/starts LangGraph |
| **Streaming** | `GET /api/v1/streams/workflows/{thread_id}` | `text/event-stream` emitting live LangGraph, OCR, and approval events | Redis Pub/Sub bridge |
| **Masters (Public/Student)** | `GET /api/v1/masters/bootstrap` | Courses, Subjects, Streams, Open Schedules, States, Rajasthan Districts, Genders | Redis cached (`TTL 300s`) |
| **Operator** | `GET /api/v1/operator/applications` | Paginated student listing with filters (`status`, `course`, `stream`, `domicile`) | RBAC `operator`, `admin` |
| **Operator** | `POST /api/v1/operator/applications/{id}/decision` | `{decision: "APPROVED" \| "REJECTED", remarks}` → Issues `enrollment_no` on approval | Resumes LangGraph interrupt |
| **Admin Masters** | `CRUD /api/v1/admin/masters/{resource}` | Manage courses (pr/th fees), subjects (`THEORY/PRACTICAL/BOTH`), streams, dates, RJ districts | RBAC `admin` + Cache bust |
| **Admin AI/LLM** | `GET/PUT /api/v1/admin/ai-models` | Manage Gemini, OpenAI, Hugging Face, Ollama, WebLLM routing, keys, fallbacks | Redis hot-reload |
| **Admin Jan Aadhaar** | `GET/PUT /api/v1/admin/jan-aadhaar` | Toggle `LIVE_API` vs `MOCK_DATA`, update encrypted API credentials, test ping | Encrypted bytea + Audit |
| **Admin Monitoring** | `GET /api/v1/admin/monitoring/metrics` | Per-model/agent p50/p95 latency, error rate, token cost, active Redis user sessions | RBAC `admin` |
| **Admin Flow** | `GET /api/v1/admin/flows/{entity_type}/{entity_id}` | Complete chronological AI + Human + Guardrails + Operator decision timeline | `workflow_audit_events` |
| **Admin SEO** | `GET/PUT /api/v1/admin/seo` + `GET /api/v1/seo/meta` | Manage route meta titles, descriptions, OG tags, robots flags for Angular SSR | Redis cached |

### 5.2 Angular v22 Signal Services & UI-to-API Wiring
All Angular components communicate strictly via typed services using `HttpClient` + `toSignal()` / Signal Stores, with a global `AuthInterceptor` attaching `Authorization: Bearer <jwt>` and handling 401 token rotation:
- `AuthStore` (`signalStore`): Manages `currentUser()`, `role()`, SSO redirect, and idle timeout.
- `OtrWizardStore`: Holds live signals for **Tabs 1–6** (`personal`, `address`, `bank`, `subjects`, `documents`, `preview`), runs WebGPU face/blur validation via `WebAiPrecheckService` before presigned upload, and consumes `EventSource` SSE updates (`workflow_step`) to patch pre-filled fields reactively.
- `FeeCalculatorSignal` (`computed()`): Mirrors the deterministic backend rule in real time whenever `gender()` or `selectedSubjects()` changes so students see instant ₹0 (Female) or itemized Theory/Practical fees (Male) before server submission.
- `OperatorQueueService` & `AdminCommandService`: Typed Angular API wrappers for Operator approval/enrollment issuance and Admin LLM/SLM, Jan Aadhaar Mode, Flow Inspector, Telemetry charts, Master CRUD, and SEO panels.
- **Global Top & Bottom Learning Banner Component (`LearningBannerComponent`):** Rendered in `AppComponent` shell outside `<router-outlet>` so **every route** displays: `"For Learning Purposes Only — AI Forward Software Engineer - Rohit Jain"` at both top and bottom.

### 5.3 FastMCP v4.2.9 Tool Contracts
FastMCP exposes deterministic domain capabilities to LangGraph agents via typed MCP tool definitions:
- `sync_jan_aadhaar_profile(jan_aadhaar_id: str) -> JanAadhaarProfile`: Inspects `jan_aadhaar_configs.mode`; calls Rajasthan Jan Aadhaar REST API or deterministic mock fixture.
- `lookup_rajasthan_district(pincode: str, district_name: str) -> DistrictMatch`: Validates/normalizes against `master_districts` for Rajasthan.
- `compute_subject_fees(course_id: int, gender_code: str, subject_ids: list[int]) -> FeeBreakdown`: Authoritative fee computation tool.
- `check_duplicate_document(student_id: str, embedding: list[float]) -> DuplicateCheckResult`: Runs `pgvector` HNSW cosine similarity query (`<=>`) against `document_embeddings`.

### 5.4 ARQ v0.28 Async Task Queue Contracts
Background workers keep FastAPI event loops non-blocking:
1. `task_process_otr_document(ctx, document_id, thread_id)`: Downloads encrypted object → runs **Docling** + **Surya OCR** → invokes **PydanticAI** (via LiteLLM) → validates via **Guardrails AI** → updates `otr_documents` → generates 768-dim embedding → publishes SSE completion via Redis.
2. `task_generate_enrollment_pdf(ctx, application_id)`: Renders tamper-evident Enrollment Certificate & Fee Receipt PDF → uploads to encrypted object storage → emails student.
3. `task_aggregate_telemetry(ctx)`: Periodically flushes Redis sliding-window request/latency counters into PostgreSQL rollups for the Admin Dashboard.

> **Section Ownership:** *AI Forward Software Engineer - Rohit Jain* — Strictly typed APIs across Angular Signals, FastAPI, FastMCP, and ARQ workers.

---

## 6. AI Governance, Observability, Testing & Deployment Plan

### 6.1 AI Governance, PII Masking & Security Controls
- **Guardrails AI (`v0.11.0`):**
  - *Ingress Guard:* Scans all OCR-extracted text and user inputs for prompt-injection attempts before passing context to cloud LLMs.
  - *Egress & Telemetry Guard:* Automatically detects and masks Aadhaar numbers (`XXXX-XXXX-1234`), PAN (`XXXXX1234X`), and bank account numbers before logging to Langfuse/LangSmith, PostgreSQL audit payloads, or `document_embeddings.chunk_text_mask`.
- **LiteLLM (`v1.113.4`) Routing Boundaries:**
  - Admin-configured priority matrix: e.g., PII-heavy document normalization can be pinned by Admin to local **Ollama (`v0.40.22`)** or **WebLLM (`v0.2.86`)** so raw identity strings never leave the boundary, while non-PII layout structuring uses **Gemini / OpenAI / Hugging Face** with automatic circuit-breaker fallback.
- **Zero-Leak Secret Management:**
  - All API keys (Gemini, OpenAI, Hugging Face, Jan Aadhaar live credentials, JWT private keys, DB/S3 credentials) live in **Doppler / Cloud Secret Manager**—never in `.env` files committed to Git. `.gitignore` strictly blocks `.env*`, `*.pem`, and local keystores.

### 6.2 Observability Stack (Langfuse/LangSmith + OpenTelemetry)
- **OpenTelemetry (`v1.46.1`):** Instruments Angular HTTP calls (`traceparent` header) → FastAPI ASGI → SQLAlchemy/PostgreSQL → Redis → ARQ workers, exporting spans to OTLP collector.
- **Langfuse v4 / LangSmith:** Captures every PydanticAI & LangGraph LLM span, prompt version, token cost, and latency, correlated via `trace_id` inside `workflow_audit_events` for the Admin Flow Inspector.

### 6.3 Testing Strategy (Pytest + DeepEval + Playwright)

| Test Suite | Tooling | Target Verification Coverage |
| :--- | :--- | :--- |
| **Backend Unit & API** | `Pytest v9.2.0` + `httpx` | Fee calculation (Female free vs Male subject-wise Pr/Th), Rajasthan-only district check, stream date guards, JWT/RBAC (`student`, `operator`, `admin`), duplicate constraints |
| **AI Quality & Safety** | `DeepEval v4.3.7` | PydanticAI OCR extraction accuracy (precision/recall on synthetic PAN/DL/Jan Aadhaar), Guardrails AI PII leakage rate (`0%` tolerance), hallucination guard |
| **E2E Browser & WebGPU** | `Playwright v1.66.0` | Full 6-tab Student OTR flow (Rajasthan & Out-of-Rajasthan), live photo capture mock, Operator approval → Enrollment Number issuance, Admin LLM/Mock toggle & Flow Inspector |

### 6.4 Local Docker Compose & CI/CD Deployment (Git, Vercel, Firebase)
- **Local Development (`docker-compose.yml`):** Orchestrates `angular-dev` (port `4200`), `fastapi-api` (`8000`), `arq-worker`, `postgres-pgvector` (`5432`, PostgreSQL 19 + `pgvector`), `redis` (`6379`), `ollama` (`11434`), and `langfuse` (`3000`) with secrets injected via `doppler run -- docker compose up`.
- **CI/CD & Hosting Topology:**
  - **GitHub Actions:** Runs `ruff`, `mypy`, `pytest`, `deepeval` (PR gate), `ng build --configuration production`, and `playwright test` on every PR.
  - **Frontend Hosting (Vercel):** Deploys Angular v22 SSR bundle to Vercel Edge, fetching dynamic SEO metadata from FastAPI `/api/v1/seo/meta` and injecting only public OIDC client IDs.
  - **Backend & Storage (Firebase / Cloud Run + Firebase Storage):** FastAPI, ARQ workers, and FastMCP deploy as containerized services (Cloud Run / Firebase App Hosting backend) backed by managed PostgreSQL (`pgvector`), Redis, and KMS-encrypted **Firebase Storage / Cloudflare R2** buckets.

---

> **DISCLAIMER:** This system and Software Design Document are provided **for learning purposes only**.  
> **Created & Owned by:** **AI Forward Software Engineer - Rohit Jain**
