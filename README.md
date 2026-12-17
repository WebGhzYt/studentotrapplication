> **DISCLAIMER:** This repository and portal are built **for learning purposes only**.  
> **Created & Owned by:** **AI Forward Software Engineer - Rohit Jain**

# AI-Native Student OTR & Multi-Stream Course Application Platform

A full-stack implementation of the architecture specified in [SDD.md](SDD.md) and governed by [AGENTS.md](AGENTS.md).

## Key Capabilities
- **Hybrid Auth & RBAC (`student`, `operator`, `admin`):** OAuth 2.0 / OIDC SSO + Argon2id email/password login, JWT access/refresh tokens, and Redis session/JTI tracking.
- **Domicile-Aware OTR & Mandatory Photo Capture:**
  - **Rajasthan Residents:** Jan Aadhaar sync (with Admin `LIVE_API` vs. `MOCK_DATA` toggle and credential management).
  - **Out-of-Rajasthan Applicants:** PAN, Aadhaar, Driving License, or ID Card parsing via Docling/Surya OCR + PydanticAI + LiteLLM (Ollama local SLM / Gemini / OpenAI / Hugging Face) + Guardrails AI prompt-injection/PII safety.
- **6-Tab Student Application Wizard:** `Personal Details`, `Address` (Rajasthan-only districts master enforcement), `Bank`, `Subjects of Respective Course` (Streams `1`, `2`, `ODE-1`..`ODE-4`, `THEORY`/`PRACTICAL`/`BOTH`, Course-Stream Open/Close Window validation, Female ₹0 free vs Male subject-wise Theory/Practical fee calculation), `Documents` (encrypted presigned URL reuse), and `Preview & Submit`.
- **Operator Desk:** Student application queue, evidence & document previews, Approve (mints deterministic Enrollment Number `ENR-...`) or Reject with remarks, and PDF receipt download.
- **Admin Command Center:** Manage LLMs/SLMs/WebLLM, inspect end-to-end AI + Human Flow timelines, monitor per-model/agent latency and Redis user activity, toggle Jan Aadhaar Live/Mock mode, manage Masters & Form Open/Close Windows, and edit route SEO metadata.

## Quick Local Start (Windows)
Run the one-click batch launcher:
```bat
run_lcoal_all.bat
```
- **Frontend UI:** `http://<LOCAL_LAN_IP>:6006` (e.g., `http://192.168.137.242:6006`)
- **Backend API Docs:** `http://<LOCAL_LAN_IP>:6007/docs` (e.g., `http://192.168.137.242:6007/docs`)

### PostgreSQL Setup and Existing SQLite Data
Copy `.env.example` to `.env`, set the PostgreSQL password, and ensure the database server is running. The backend builds its async PostgreSQL connection from `DB_TYPE`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME`; an explicit `DATABASE_URL` overrides those fields. SQLite remains available with `DB_TYPE=sqlite`. Docker Compose exposes its PostgreSQL container on `DB_EXPOSED_PORT` (5433 by default) to avoid colliding with a local PostgreSQL server on port 5432.

To copy the existing local SQLite schema and rows into an empty PostgreSQL database, run from `backend`:
```bat
.venv\Scripts\python.exe scripts\migrate_sqlite_to_postgres.py
```
The script creates the target database if needed and refuses to migrate into a database that already contains tables. It leaves the SQLite database unchanged and resets PostgreSQL identity sequences after copying. This application defines no SQLite views, triggers, or stored procedures; its workflow and seed logic live in Python. Locally stored document/photo blobs are outside the database and remain under `backend/storage_blobs`.

### Demo Accounts (For Learning Purposes Only)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Student (Male)** | `student@demo.org` | `Student@123` |
| **Student (Female - Free Fee)** | `priya.student@demo.org` | `Student@123` |
| **Operator** | `operator@demo.org` | `Operator@123` |
| **Admin** | `admin@demo.org` | `Admin@123` |

---
**For Learning Purposes Only** — **AI Forward Software Engineer - Rohit Jain**
