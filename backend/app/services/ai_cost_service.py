from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

USD_TO_INR = 84.5

# Same-level commercial API pricing (USD per 1,000,000 tokens)
# Used to benchmark local Ollama / WebLLM / HuggingFace token usage against major clouds.
PROVIDER_BENCHMARKS: dict[str, dict[str, dict[str, Any]]] = {
    "SLM": {
        "google": {
            "provider": "Google",
            "model": "Gemini 2.5 Flash-Lite",
            "input_per_1m_usd": 0.10,
            "output_per_1m_usd": 0.40,
        },
        "meta": {
            "provider": "Meta",
            "model": "Llama 3.2 3B Instruct (API)",
            "input_per_1m_usd": 0.06,
            "output_per_1m_usd": 0.06,
        },
        "microsoft": {
            "provider": "Microsoft",
            "model": "Azure Phi-4 Mini / GPT-4o-mini",
            "input_per_1m_usd": 0.15,
            "output_per_1m_usd": 0.60,
        },
        "amazon": {
            "provider": "Amazon",
            "model": "Amazon Nova Micro",
            "input_per_1m_usd": 0.035,
            "output_per_1m_usd": 0.14,
        },
    },
    "LLM": {
        "google": {
            "provider": "Google",
            "model": "Gemini 2.5 Flash",
            "input_per_1m_usd": 0.30,
            "output_per_1m_usd": 2.50,
        },
        "meta": {
            "provider": "Meta",
            "model": "Llama 3.3 70B Instruct (API)",
            "input_per_1m_usd": 0.59,
            "output_per_1m_usd": 0.79,
        },
        "microsoft": {
            "provider": "Microsoft",
            "model": "Azure OpenAI GPT-4o",
            "input_per_1m_usd": 2.50,
            "output_per_1m_usd": 10.00,
        },
        "amazon": {
            "provider": "Amazon",
            "model": "Amazon Nova Pro",
            "input_per_1m_usd": 0.80,
            "output_per_1m_usd": 3.20,
        },
    },
    "VISION_OCR": {
        "google": {
            "provider": "Google",
            "model": "Gemini 2.5 Flash Vision",
            "input_per_1m_usd": 0.30,
            "output_per_1m_usd": 2.50,
        },
        "meta": {
            "provider": "Meta",
            "model": "Llama 3.2 11B Vision (API)",
            "input_per_1m_usd": 0.18,
            "output_per_1m_usd": 0.18,
        },
        "microsoft": {
            "provider": "Microsoft",
            "model": "Azure GPT-4o-mini Vision",
            "input_per_1m_usd": 0.15,
            "output_per_1m_usd": 0.60,
        },
        "amazon": {
            "provider": "Amazon",
            "model": "Amazon Nova Lite Vision",
            "input_per_1m_usd": 0.06,
            "output_per_1m_usd": 0.24,
        },
    },
}


def classify_ai_tier(model_used: str | None, step_name: str | None = None) -> str:
    """Classify an AI audit event into SLM, LLM, or VISION_OCR."""
    m = (model_used or "").lower()
    s = (step_name or "").lower()
    if any(k in s for k in ("photo", "ocr", "parse_document")) or any(
        k in m for k in ("vision", "vl", "winrt", "magic-bytes", "binary-image")
    ):
        return "VISION_OCR"
    if any(
        k in m
        for k in (
            "huggingface/",
            "qwen",
            "llama3.1",
            "llama3.3",
            "mistral",
            "llm:",
            "rag-synthesis",
            "gpt-oss",
        )
    ):
        return "LLM"
    return "SLM"


def _token_cost_usd(prompt_tokens: int, completion_tokens: int, in_per_1m: float, out_per_1m: float) -> float:
    return (prompt_tokens * in_per_1m + completion_tokens * out_per_1m) / 1_000_000.0


def compute_actual_run_cost_usd(model_used: str | None, prompt_tokens: int, completion_tokens: int) -> float:
    """
    Local Ollama / WebLLM / Deterministic rules incur $0.00 external API cost.
    Hugging Face serverless router incurs lightweight metered cost when active.
    """
    m = (model_used or "").lower()
    if "huggingface/" in m:
        return _token_cost_usd(prompt_tokens, completion_tokens, 0.05, 0.15)
    return 0.0


def is_ai_usage_event(ev: Any) -> bool:
    if ev.token_usage is not None:
        return True
    if ev.actor_type in ("AI_AGENT", "AI"):
        return True
    m = (ev.model_used or "").lower()
    return any(
        k in m
        for k in ("ollama", "slm:", "llm:", "huggingface", "winrt", "local:", "webllm", "magic-bytes", "rag")
    )


def estimate_event_tokens(ev: Any) -> tuple[int, int]:
    if isinstance(ev.token_usage, dict):
        pt = int(ev.token_usage.get("prompt_tokens", 0) or 0)
        ct = int(ev.token_usage.get("completion_tokens", 0) or 0)
        if pt > 0 or ct > 0:
            return pt, ct
    tier = classify_ai_tier(ev.model_used, ev.step_name)
    if tier == "VISION_OCR":
        return 140, 55
    if tier == "LLM":
        return 180, 110
    return 95, 45


def compute_ai_cost_analytics(
    events: list[Any],
    *,
    days: int = 0,
    from_date: str | None = None,
    to_date: str | None = None,
    search: str | None = None,
    tier: str | None = None,
    model_filter: str | None = None,
    sort_by: str = "created_at",
    sort_dir: str = "desc",
    page: int = 1,
    page_size: int = 10,
) -> dict[str, Any]:
    now_utc = datetime.now(timezone.utc)
    min_dt: datetime | None = None
    max_dt: datetime | None = None
    if days and days > 0:
        min_dt = (now_utc - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
    if from_date:
        try:
            min_dt = datetime.fromisoformat(from_date.strip()).replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    if to_date:
        try:
            max_dt = datetime.fromisoformat(to_date.strip()).replace(
                hour=23, minute=59, second=59, microsecond=999999, tzinfo=timezone.utc
            )
        except ValueError:
            pass

    q = (search or "").strip().lower()
    tier_norm = (tier or "").strip().upper()
    if tier_norm == "ALL":
        tier_norm = ""
    model_q = (model_filter or "").strip().lower()

    available_models_set: set[str] = set()
    rows: list[dict[str, Any]] = []

    for ev in events:
        if not is_ai_usage_event(ev):
            continue
        dt = ev.created_at
        if dt is not None and dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        if min_dt and dt and dt < min_dt:
            continue
        if max_dt and dt and dt > max_dt:
            continue

        model_name = (ev.model_used or ev.actor_type or "local-slm").strip()
        available_models_set.add(model_name)
        ai_tier = classify_ai_tier(model_name, ev.step_name)

        if tier_norm and ai_tier != tier_norm:
            continue
        if model_q and model_q not in model_name.lower():
            continue
        if q:
            hay = f"{ev.step_name} {model_name} {ev.entity_id} {ev.entity_type} {ai_tier} {ev.status}".lower()
            if q not in hay:
                continue

        pt, ct = estimate_event_tokens(ev)
        tot = pt + ct
        actual_usd = compute_actual_run_cost_usd(model_name, pt, ct)
        bench_specs = PROVIDER_BENCHMARKS[ai_tier]
        benchmarks: dict[str, dict[str, Any]] = {}
        for pkey, spec in bench_specs.items():
            cost_u = _token_cost_usd(pt, ct, spec["input_per_1m_usd"], spec["output_per_1m_usd"])
            benchmarks[pkey] = {
                "provider": spec["provider"],
                "model": spec["model"],
                "cost_usd": round(cost_u, 6),
                "cost_inr": round(cost_u * USD_TO_INR, 4),
            }

        date_str = dt.strftime("%Y-%m-%d") if dt else now_utc.strftime("%Y-%m-%d")
        rows.append(
            {
                "id": ev.id,
                "created_at": dt.isoformat() if dt else None,
                "date": date_str,
                "step_name": ev.step_name,
                "entity_type": ev.entity_type,
                "entity_id": ev.entity_id,
                "actor_type": ev.actor_type,
                "ai_tier": ai_tier,
                "model_used": model_name,
                "latency_ms": int(ev.latency_ms or 0),
                "status": ev.status,
                "prompt_tokens": pt,
                "completion_tokens": ct,
                "total_tokens": tot,
                "actual_cost_usd": round(actual_usd, 6),
                "actual_cost_inr": round(actual_usd * USD_TO_INR, 4),
                "google_cost_usd": benchmarks["google"]["cost_usd"],
                "meta_cost_usd": benchmarks["meta"]["cost_usd"],
                "microsoft_cost_usd": benchmarks["microsoft"]["cost_usd"],
                "amazon_cost_usd": benchmarks["amazon"]["cost_usd"],
                "benchmarks": benchmarks,
            }
        )

    # Aggregate totals, tier totals, and day-wise buckets across ALL filtered rows
    total_pt = sum(r["prompt_tokens"] for r in rows)
    total_ct = sum(r["completion_tokens"] for r in rows)
    total_tok = total_pt + total_ct
    total_actual_usd = sum(r["actual_cost_usd"] for r in rows)

    provider_totals: dict[str, dict[str, Any]] = {}
    for pkey, display in (("google", "Google"), ("meta", "Meta"), ("microsoft", "Microsoft"), ("amazon", "Amazon")):
        p_usd = sum(r["benchmarks"][pkey]["cost_usd"] for r in rows)
        sav_usd = max(0.0, p_usd - total_actual_usd)
        sav_pct = round((sav_usd / p_usd) * 100.0, 1) if p_usd > 0 else 100.0
        models_used = sorted({r["benchmarks"][pkey]["model"] for r in rows})
        provider_totals[pkey] = {
            "provider": display,
            "equivalent_models": models_used or [PROVIDER_BENCHMARKS["SLM"][pkey]["model"]],
            "total_cost_usd": round(p_usd, 6),
            "total_cost_inr": round(p_usd * USD_TO_INR, 2),
            "savings_usd": round(sav_usd, 6),
            "savings_inr": round(sav_usd * USD_TO_INR, 2),
            "savings_percent": sav_pct,
        }

    avg_cloud_usd = (
        sum(provider_totals[p]["total_cost_usd"] for p in ("google", "meta", "microsoft", "amazon")) / 4.0
    )
    max_cloud_key = max(("google", "meta", "microsoft", "amazon"), key=lambda p: provider_totals[p]["total_cost_usd"])
    net_profit_usd = max(0.0, avg_cloud_usd - total_actual_usd)
    net_profit_pct = round((net_profit_usd / avg_cloud_usd) * 100.0, 1) if avg_cloud_usd > 0 else 100.0
    tok_k = max(total_tok / 1000.0, 1e-9)
    profit_summary = {
        "avg_cloud_cost_usd": round(avg_cloud_usd, 6),
        "avg_cloud_cost_inr": round(avg_cloud_usd * USD_TO_INR, 2),
        "net_profit_usd": round(net_profit_usd, 6),
        "net_profit_inr": round(net_profit_usd * USD_TO_INR, 2),
        "net_profit_percent": net_profit_pct,
        "peak_provider": provider_totals[max_cloud_key]["provider"],
        "peak_savings_usd": provider_totals[max_cloud_key]["savings_usd"],
        "peak_savings_inr": provider_totals[max_cloud_key]["savings_inr"],
        "peak_savings_percent": provider_totals[max_cloud_key]["savings_percent"],
        "avg_tokens_per_request": round(total_tok / max(1, len(rows)), 1) if rows else 0.0,
        "savings_per_1k_tokens_usd": round(net_profit_usd / tok_k, 6) if total_tok > 0 else 0.0,
        "savings_per_1k_tokens_inr": round((net_profit_usd * USD_TO_INR) / tok_k, 4) if total_tok > 0 else 0.0,
        "tokens_per_inr_saved": round(total_tok / max(net_profit_usd * USD_TO_INR, 1e-6), 0) if net_profit_usd > 0 else 0,
    }

    tier_map: dict[str, dict[str, Any]] = {}
    for tkey in ("SLM", "LLM", "VISION_OCR"):
        trows = [r for r in rows if r["ai_tier"] == tkey]
        t_pt = sum(r["prompt_tokens"] for r in trows)
        t_ct = sum(r["completion_tokens"] for r in trows)
        t_act = sum(r["actual_cost_usd"] for r in trows)
        tier_map[tkey] = {
            "tier": tkey,
            "requests": len(trows),
            "prompt_tokens": t_pt,
            "completion_tokens": t_ct,
            "total_tokens": t_pt + t_ct,
            "actual_cost_usd": round(t_act, 6),
            "actual_cost_inr": round(t_act * USD_TO_INR, 2),
            "google_cost_usd": round(sum(r["google_cost_usd"] for r in trows), 6),
            "meta_cost_usd": round(sum(r["meta_cost_usd"] for r in trows), 6),
            "microsoft_cost_usd": round(sum(r["microsoft_cost_usd"] for r in trows), 6),
            "amazon_cost_usd": round(sum(r["amazon_cost_usd"] for r in trows), 6),
        }

    daily_map: dict[str, dict[str, Any]] = {}
    for r in rows:
        d = r["date"]
        b = daily_map.setdefault(
            d,
            {
                "date": d,
                "requests": 0,
                "slm_requests": 0,
                "llm_requests": 0,
                "vision_requests": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "total_tokens": 0,
                "avg_latency_ms": 0,
                "_lat_sum": 0,
                "actual_cost_usd": 0.0,
                "google_cost_usd": 0.0,
                "meta_cost_usd": 0.0,
                "microsoft_cost_usd": 0.0,
                "amazon_cost_usd": 0.0,
            },
        )
        b["requests"] += 1
        if r["ai_tier"] == "SLM":
            b["slm_requests"] += 1
        elif r["ai_tier"] == "LLM":
            b["llm_requests"] += 1
        else:
            b["vision_requests"] += 1
        b["prompt_tokens"] += r["prompt_tokens"]
        b["completion_tokens"] += r["completion_tokens"]
        b["total_tokens"] += r["total_tokens"]
        b["_lat_sum"] += r["latency_ms"]
        b["actual_cost_usd"] += r["actual_cost_usd"]
        b["google_cost_usd"] += r["google_cost_usd"]
        b["meta_cost_usd"] += r["meta_cost_usd"]
        b["microsoft_cost_usd"] += r["microsoft_cost_usd"]
        b["amazon_cost_usd"] += r["amazon_cost_usd"]

    daily_breakdown = []
    for d in sorted(daily_map.keys(), reverse=(sort_dir.lower() != "asc")):
        b = daily_map[d]
        cnt = max(1, b["requests"])
        daily_breakdown.append(
            {
                "date": d,
                "requests": b["requests"],
                "slm_requests": b["slm_requests"],
                "llm_requests": b["llm_requests"],
                "vision_requests": b["vision_requests"],
                "prompt_tokens": b["prompt_tokens"],
                "completion_tokens": b["completion_tokens"],
                "total_tokens": b["total_tokens"],
                "avg_latency_ms": round(b["_lat_sum"] / cnt, 1),
                "actual_cost_usd": round(b["actual_cost_usd"], 6),
                "actual_cost_inr": round(b["actual_cost_usd"] * USD_TO_INR, 2),
                "google_cost_usd": round(b["google_cost_usd"], 6),
                "meta_cost_usd": round(b["meta_cost_usd"], 6),
                "microsoft_cost_usd": round(b["microsoft_cost_usd"], 6),
                "amazon_cost_usd": round(b["amazon_cost_usd"], 6),
            }
        )

    # Sort request rows
    reverse = sort_dir.lower() != "asc"
    sort_keys = {
        "created_at": lambda x: x["created_at"] or "",
        "total_tokens": lambda x: x["total_tokens"],
        "prompt_tokens": lambda x: x["prompt_tokens"],
        "completion_tokens": lambda x: x["completion_tokens"],
        "actual_cost_usd": lambda x: x["actual_cost_usd"],
        "google_cost_usd": lambda x: x["google_cost_usd"],
        "microsoft_cost_usd": lambda x: x["microsoft_cost_usd"],
        "latency_ms": lambda x: x["latency_ms"],
        "model_used": lambda x: x["model_used"].lower(),
        "ai_tier": lambda x: x["ai_tier"],
        "step_name": lambda x: x["step_name"].lower(),
    }
    key_fn = sort_keys.get(sort_by, sort_keys["created_at"])
    rows.sort(key=key_fn, reverse=reverse)

    total = len(rows)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(max(1, page), total_pages)
    start = (safe_page - 1) * page_size
    page_items = rows[start : start + page_size]

    return {
        "usd_to_inr": USD_TO_INR,
        "summary": {
            "total_requests": total,
            "total_prompt_tokens": total_pt,
            "total_completion_tokens": total_ct,
            "total_tokens": total_tok,
            "actual_cost_usd": round(total_actual_usd, 6),
            "actual_cost_inr": round(total_actual_usd * USD_TO_INR, 2),
            "provider_totals": provider_totals,
            "profit_summary": profit_summary,
        },
        "tier_breakdown": list(tier_map.values()),
        "daily_breakdown": daily_breakdown,
        "model_catalog_rates": PROVIDER_BENCHMARKS,
        "available_models": sorted(available_models_set),
        "requests": {
            "items": page_items,
            "total": total,
            "page": safe_page,
            "page_size": page_size,
            "total_pages": total_pages,
        },
    }


def compute_application_flow_cost(events: list[Any]) -> dict[str, Any]:
    """Compute token usage and same-tier Google/Meta/Microsoft/Amazon comparison for a single application's flows."""
    analytics = compute_ai_cost_analytics(events, days=0, page=1, page_size=200, sort_by="created_at", sort_dir="asc")
    s = analytics["summary"]
    ptot = s["provider_totals"]
    prof = s["profit_summary"]
    return {
        "usd_to_inr": USD_TO_INR,
        "total_flows": s["total_requests"],
        "prompt_tokens": s["total_prompt_tokens"],
        "completion_tokens": s["total_completion_tokens"],
        "total_tokens": s["total_tokens"],
        "actual_cost_usd": s["actual_cost_usd"],
        "actual_cost_inr": s["actual_cost_inr"],
        "net_savings_usd": prof["net_profit_usd"],
        "net_savings_inr": prof["net_profit_inr"],
        "net_savings_percent": prof["net_profit_percent"],
        "provider_costs": {
            pkey: {
                "provider": ptot[pkey]["provider"],
                "equivalent_models": ptot[pkey]["equivalent_models"],
                "cost_usd": ptot[pkey]["total_cost_usd"],
                "cost_inr": ptot[pkey]["total_cost_inr"],
                "savings_usd": ptot[pkey]["savings_usd"],
                "savings_inr": ptot[pkey]["savings_inr"],
                "savings_percent": ptot[pkey]["savings_percent"],
            }
            for pkey in ("google", "meta", "microsoft", "amazon")
        },
        "flows": analytics["requests"]["items"],
    }
