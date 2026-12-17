from __future__ import annotations

import importlib.util
import os
import time
from collections import deque
from contextlib import contextmanager
from typing import Any, Iterator

try:
    from opentelemetry import trace
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor, SimpleSpanProcessor, SpanExporter, SpanExportResult

    _OTEL_PACKAGES_AVAILABLE = True
except ImportError:
    trace = None  # type: ignore[assignment]
    FastAPIInstrumentor = None  # type: ignore[assignment]
    Resource = None  # type: ignore[assignment]
    ReadableSpan = Any  # type: ignore[assignment,misc]
    TracerProvider = None  # type: ignore[assignment]
    BatchSpanProcessor = None  # type: ignore[assignment]
    SimpleSpanProcessor = None  # type: ignore[assignment]
    SpanExporter = object  # type: ignore[assignment,misc]
    SpanExportResult = None  # type: ignore[assignment]
    _OTEL_PACKAGES_AVAILABLE = False

from app.core.config import get_settings
from app.services.guardrails_service import mask_pii_dict, mask_pii_text

_RECENT_OTEL_SPANS: deque[dict[str, Any]] = deque(maxlen=80)
_OTEL_INITIALIZED = False
_LANGFUSE_CLIENT: Any = None
_LANGFUSE_INIT_ATTEMPTED = False


class RingBufferSpanExporter(SpanExporter):
    """In-process OpenTelemetry span exporter so Admin UI can inspect live OTel spans with zero external infra."""

    def export(self, spans: list[ReadableSpan]) -> SpanExportResult:  # type: ignore[override]
        for s in spans:
            ctx = s.get_span_context()
            dur_ms = 0.0
            if s.start_time and s.end_time:
                dur_ms = round((s.end_time - s.start_time) / 1_000_000, 2)
            _RECENT_OTEL_SPANS.appendleft(
                {
                    "name": s.name,
                    "trace_id": format(ctx.trace_id, "032x") if ctx else "",
                    "span_id": format(ctx.span_id, "016x") if ctx else "",
                    "duration_ms": dur_ms,
                    "status": s.status.status_code.name if s.status else "UNSET",
                    "attributes": {k: str(v)[:120] for k, v in (s.attributes or {}).items()},
                }
            )
        return SpanExportResult.SUCCESS

    def shutdown(self) -> None:
        return None


def init_observability() -> None:
    """Initialize OpenTelemetry SDK, LangSmith env bridge, and optional Langfuse client."""
    global _OTEL_INITIALIZED, _LANGFUSE_CLIENT, _LANGFUSE_INIT_ATTEMPTED
    settings = get_settings()

    if not _OTEL_INITIALIZED and _OTEL_PACKAGES_AVAILABLE:
        resource = Resource.create(
            {
                "service.name": settings.OTEL_SERVICE_NAME,
                "service.owner": settings.APP_OWNER,
                "deployment.mode": "local_free",
            }
        )
        provider = TracerProvider(resource=resource)
        provider.add_span_processor(SimpleSpanProcessor(RingBufferSpanExporter()))

        if settings.OTEL_EXPORTER_OTLP_ENDPOINT.strip():
            try:
                from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

                otlp = OTLPSpanExporter(endpoint=settings.OTEL_EXPORTER_OTLP_ENDPOINT.strip())
                provider.add_span_processor(BatchSpanProcessor(otlp))
            except Exception:
                pass

        trace.set_tracer_provider(provider)
        _OTEL_INITIALIZED = True

    if settings.LANGSMITH_API_KEY.strip():
        os.environ.setdefault("LANGSMITH_TRACING", "true")
        os.environ.setdefault("LANGCHAIN_TRACING_V2", "true")
        os.environ.setdefault("LANGSMITH_API_KEY", settings.LANGSMITH_API_KEY.strip())
        os.environ.setdefault("LANGSMITH_PROJECT", settings.LANGSMITH_PROJECT)

    if not _LANGFUSE_INIT_ATTEMPTED:
        _LANGFUSE_INIT_ATTEMPTED = True
        if settings.LANGFUSE_PUBLIC_KEY.strip() and settings.LANGFUSE_SECRET_KEY.strip():
            try:
                from langfuse import Langfuse

                _LANGFUSE_CLIENT = Langfuse(
                    public_key=settings.LANGFUSE_PUBLIC_KEY.strip(),
                    secret_key=settings.LANGFUSE_SECRET_KEY.strip(),
                    host=settings.LANGFUSE_HOST.strip() or "https://cloud.langfuse.com",
                )
            except Exception:
                _LANGFUSE_CLIENT = None


def instrument_fastapi_app(app: Any) -> None:
    init_observability()
    if _OTEL_PACKAGES_AVAILABLE and not getattr(app.state, "_otel_instrumented", False):
        FastAPIInstrumentor.instrument_app(app)
        app.state._otel_instrumented = True


def get_current_otel_trace_id() -> str | None:
    if not _OTEL_PACKAGES_AVAILABLE or trace is None:
        return None
    span = trace.get_current_span()
    if span is None:
        return None
    ctx = span.get_span_context()
    if ctx and ctx.is_valid and ctx.trace_id:
        return f"otel-{format(ctx.trace_id, '032x')}"
    return None


@contextmanager
def trace_ai_operation(
    name: str,
    *,
    run_type: str = "chain",
    inputs: dict[str, Any] | None = None,
    metadata: dict[str, Any] | None = None,
) -> Iterator[dict[str, Any]]:
    """
    Unified zero-cost tracing span across:
    1. OpenTelemetry (always active locally + OTLP if configured)
    2. LangSmith RunTree (live export when LANGSMITH_API_KEY is set)
    3. Langfuse trace/span (live export when LANGFUSE_PUBLIC_KEY + SECRET_KEY are set)
    """
    init_observability()
    settings = get_settings()
    safe_inputs = mask_pii_dict(inputs or {})
    safe_meta = mask_pii_dict(metadata or {})
    result_box: dict[str, Any] = {"outputs": {}, "model": safe_meta.get("model", "")}
    t0 = time.perf_counter()

    if not _OTEL_PACKAGES_AVAILABLE or trace is None:
        try:
            yield result_box
        finally:
            result_box["latency_ms"] = max(1, int((time.perf_counter() - t0) * 1000))
        return

    tracer = trace.get_tracer("student_otr.ai")

    with tracer.start_as_current_span(f"ai.{name}") as otel_span:
        otel_span.set_attribute("ai.run_type", run_type)
        for k, v in safe_meta.items():
            otel_span.set_attribute(f"ai.{k}", str(v)[:120])
        ctx = otel_span.get_span_context()
        result_box["otel_trace_id"] = format(ctx.trace_id, "032x") if ctx else ""

        ls_run = None
        if settings.LANGSMITH_API_KEY.strip():
            try:
                from langsmith.run_trees import RunTree

                ls_run = RunTree(
                    name=name,
                    run_type=run_type,
                    inputs=safe_inputs,
                    project_name=settings.LANGSMITH_PROJECT,
                    extra={"metadata": safe_meta},
                )
                ls_run.post()
            except Exception:
                ls_run = None

        try:
            yield result_box
            if ls_run is not None:
                try:
                    ls_run.end(outputs=mask_pii_dict(result_box.get("outputs") or {}))
                    ls_run.patch()
                except Exception:
                    pass
            if _LANGFUSE_CLIENT is not None:
                try:
                    _LANGFUSE_CLIENT.create_event(
                        name=f"ai.{name}",
                        input=safe_inputs,
                        output=mask_pii_dict(result_box.get("outputs") or {}),
                        metadata={**safe_meta, "duration_ms": int((time.perf_counter() - t0) * 1000)},
                    )
                except Exception:
                    pass
        except Exception as exc:
            otel_span.record_exception(exc)
            if ls_run is not None:
                try:
                    ls_run.end(error=mask_pii_text(str(exc)))
                    ls_run.patch()
                except Exception:
                    pass
            raise


def get_observability_status() -> dict[str, Any]:
    init_observability()
    settings = get_settings()
    return {
        "opentelemetry": {
            "sdk_installed": importlib.util.find_spec("opentelemetry.sdk") is not None,
            "fastapi_instrumented": True,
            "mode": "OTLP + Local RingBuffer" if settings.OTEL_EXPORTER_OTLP_ENDPOINT else "Local RingBuffer (Free)",
            "service_name": settings.OTEL_SERVICE_NAME,
            "recent_spans_count": len(_RECENT_OTEL_SPANS),
            "recent_spans": list(_RECENT_OTEL_SPANS)[:15],
        },
        "langsmith": {
            "sdk_installed": importlib.util.find_spec("langsmith") is not None,
            "live_cloud_enabled": bool(settings.LANGSMITH_API_KEY.strip()),
            "project": settings.LANGSMITH_PROJECT,
            "mode": "Live LangSmith Cloud" if settings.LANGSMITH_API_KEY.strip() else "SDK Ready (Add free LANGSMITH_API_KEY)",
        },
        "langfuse": {
            "sdk_installed": importlib.util.find_spec("langfuse") is not None,
            "live_enabled": _LANGFUSE_CLIENT is not None,
            "host": settings.LANGFUSE_HOST,
            "mode": "Live Langfuse" if _LANGFUSE_CLIENT is not None else "SDK Ready (Add free Langfuse keys or self-host)",
        },
        "deepeval": {
            "sdk_installed": importlib.util.find_spec("deepeval") is not None,
            "mode": "Installed (Local Ollama / Deterministic Judge)",
        },
    }
