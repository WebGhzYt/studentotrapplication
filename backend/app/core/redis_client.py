from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any
from urllib.parse import quote, urlparse

import fakeredis.aioredis
import redis.asyncio as aioredis

from app.core.config import get_settings

logger = logging.getLogger(__name__)

_redis_by_loop: dict[int, aioredis.Redis] = {}
_fake_server: fakeredis.FakeServer | None = None
_is_fake_redis: bool = False
_last_error: str | None = None
_runtime_config: dict[str, Any] = {}


def _default_runtime_config() -> dict[str, Any]:
    """Build baseline Redis runtime settings derived from application configuration."""
    settings = get_settings()
    parsed = urlparse(settings.REDIS_URL or "redis://127.0.0.1:6379/0")
    try:
        db_idx = int((parsed.path or "/0").lstrip("/") or "0")
    except ValueError:
        db_idx = 0
    return {
        "mode": "AUTO_FALLBACK",
        "host": parsed.hostname or "127.0.0.1",
        "port": int(parsed.port or 6379),
        "db_index": max(0, min(15, db_idx)),
        "username": parsed.username or "",
        "password": parsed.password or "",
        "use_tls": parsed.scheme == "rediss",
        "key_prefix": "otr:",
        "default_ttl_seconds": 3600,
        "session_ttl_seconds": 604800,
        "connect_timeout_ms": 1500,
        "socket_timeout_ms": 2000,
        "max_connections": 20,
        "is_enabled": True,
    }


def get_runtime_config() -> dict[str, Any]:
    """Return active Redis runtime settings with defaults merged."""
    cfg = _default_runtime_config()
    cfg.update(_runtime_config)
    return cfg


def build_redis_url(cfg: dict[str, Any], mask_secret: bool = False) -> str:
    """Format a redis:// or rediss:// connection URI from structured config fields."""
    scheme = "rediss" if cfg.get("use_tls") else "redis"
    host = (cfg.get("host") or "127.0.0.1").strip()
    port = int(cfg.get("port") or 6379)
    db_index = int(cfg.get("db_index") or 0)
    username = (cfg.get("username") or "").strip()
    password = cfg.get("password") or ""

    auth_part = ""
    if password or username:
        user_enc = quote(username, safe="") if username else ""
        pass_enc = "****" if (password and mask_secret) else (quote(password, safe="") if password else "")
        if username and password:
            auth_part = f"{user_enc}:{pass_enc}@"
        elif password:
            auth_part = f":{pass_enc}@"
        else:
            auth_part = f"{user_enc}@"

    return f"{scheme}://{auth_part}{host}:{port}/{db_index}"


def configure_redis_runtime(config_values: dict[str, Any]) -> dict[str, Any]:
    """Update in-memory Redis runtime config from database or Admin update."""
    global _runtime_config
    merged = _default_runtime_config()
    for key, val in config_values.items():
        if val is not None:
            merged[key] = val
    _runtime_config = merged
    return merged


async def reload_redis_connections() -> aioredis.Redis:
    """Close cached per-loop Redis clients so new settings take effect immediately."""
    clients = list(_redis_by_loop.values())
    _redis_by_loop.clear()
    for client in clients:
        try:
            await client.aclose()
        except Exception:
            pass
    return await get_redis()


async def get_redis() -> aioredis.Redis:
    """Return an async Redis client per event loop, honoring Admin config and FakeRedis fallback."""
    global _fake_server, _is_fake_redis, _last_error
    loop_id = id(asyncio.get_running_loop())
    if loop_id in _redis_by_loop:
        return _redis_by_loop[loop_id]

    cfg = get_runtime_config()
    mode = str(cfg.get("mode") or "AUTO_FALLBACK").upper()
    is_enabled = bool(cfg.get("is_enabled", True))
    masked_url = build_redis_url(cfg, mask_secret=True)

    if not is_enabled or mode == "FAKE_REDIS":
        if _fake_server is None:
            _fake_server = fakeredis.FakeServer()
        client = fakeredis.aioredis.FakeRedis(server=_fake_server, encoding="utf-8", decode_responses=True)
        _redis_by_loop[loop_id] = client
        _is_fake_redis = True
        _last_error = None if mode == "FAKE_REDIS" else "Redis cache disabled; using in-process FakeRedis."
        return client

    live_url = build_redis_url(cfg, mask_secret=False)
    connect_timeout = max(0.2, int(cfg.get("connect_timeout_ms") or 1500) / 1000.0)
    socket_timeout = max(0.2, int(cfg.get("socket_timeout_ms") or 2000) / 1000.0)
    max_conns = max(1, int(cfg.get("max_connections") or 20))

    try:
        client = aioredis.from_url(
            live_url,
            encoding="utf-8",
            decode_responses=True,
            socket_connect_timeout=connect_timeout,
            socket_timeout=socket_timeout,
            max_connections=max_conns,
        )
        await client.ping()
        _redis_by_loop[loop_id] = client
        _is_fake_redis = False
        _last_error = None
        logger.info("Connected to Redis at %s", masked_url)
    except Exception as exc:
        _last_error = str(exc)
        import os

        if mode == "LIVE_REDIS" and os.environ.get("TESTING") != "1":
            logger.error("LIVE_REDIS mode active but Redis is unreachable at %s: %s", masked_url, exc)
            raise RuntimeError(f"Real Redis server required in LIVE_REDIS mode ({masked_url}): {exc}") from exc
        if _fake_server is None:
            _fake_server = fakeredis.FakeServer()
        client = fakeredis.aioredis.FakeRedis(server=_fake_server, encoding="utf-8", decode_responses=True)
        _redis_by_loop[loop_id] = client
        _is_fake_redis = True
        logger.warning("Redis unreachable at %s (%s); using in-process FakeRedis fallback.", masked_url, exc)

    return _redis_by_loop[loop_id]


def is_using_fake_redis() -> bool:
    return _is_fake_redis


async def test_redis_connection(override_cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """Probe connectivity to a Redis host/port without mutating active session pools."""
    cfg = get_runtime_config()
    if override_cfg:
        cfg.update({k: v for k, v in override_cfg.items() if v is not None})

    mode = str(cfg.get("mode") or "AUTO_FALLBACK").upper()
    masked_url = build_redis_url(cfg, mask_secret=True)

    if mode == "FAKE_REDIS":
        r = await get_redis()
        dbsize = await r.dbsize()
        return {
            "reachable": True,
            "mode": "FAKE_REDIS",
            "masked_url": "fakeredis://in-process/0",
            "latency_ms": 0,
            "redis_version": "fakeredis-in-memory",
            "used_memory_human": "in-process",
            "dbsize": dbsize,
            "error": None,
        }

    live_url = build_redis_url(cfg, mask_secret=False)
    connect_timeout = max(0.2, int(cfg.get("connect_timeout_ms") or 1500) / 1000.0)
    socket_timeout = max(0.2, int(cfg.get("socket_timeout_ms") or 2000) / 1000.0)
    t0 = time.perf_counter()
    probe = aioredis.from_url(
        live_url,
        encoding="utf-8",
        decode_responses=True,
        socket_connect_timeout=connect_timeout,
        socket_timeout=socket_timeout,
    )
    try:
        await probe.ping()
        latency_ms = int((time.perf_counter() - t0) * 1000)
        info_srv = await probe.info("server")
        info_mem = await probe.info("memory")
        dbsize = await probe.dbsize()
        return {
            "reachable": True,
            "mode": "LIVE_REDIS",
            "masked_url": masked_url,
            "latency_ms": latency_ms,
            "redis_version": info_srv.get("redis_version", "unknown"),
            "used_memory_human": info_mem.get("used_memory_human", "unknown"),
            "dbsize": dbsize,
            "error": None,
        }
    except Exception as exc:
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "reachable": False,
            "mode": mode,
            "masked_url": masked_url,
            "latency_ms": latency_ms,
            "redis_version": None,
            "used_memory_human": None,
            "dbsize": 0,
            "error": str(exc),
        }
    finally:
        try:
            await probe.aclose()
        except Exception:
            pass


async def get_redis_runtime_status() -> dict[str, Any]:
    """Collect active Redis backend status, key count, memory, and configuration summary."""
    cfg = get_runtime_config()
    r = await get_redis()
    t0 = time.perf_counter()
    dbsize = 0
    used_mem = "in-process"
    redis_ver = "fakeredis-in-memory"
    uptime_s = 0
    try:
        await r.ping()
        dbsize = int(await r.dbsize())
        if not _is_fake_redis:
            srv = await r.info("server")
            mem = await r.info("memory")
            redis_ver = srv.get("redis_version", "unknown")
            uptime_s = int(srv.get("uptime_in_seconds", 0))
            used_mem = mem.get("used_memory_human", "unknown")
    except Exception:
        pass
    ping_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "active_backend": "FakeRedis (In-Process Fallback)" if _is_fake_redis else "Redis Live",
        "is_fake_redis": _is_fake_redis,
        "masked_url": build_redis_url(cfg, mask_secret=True),
        "ping_latency_ms": ping_ms,
        "dbsize": dbsize,
        "used_memory_human": used_mem,
        "redis_version": redis_ver,
        "uptime_seconds": uptime_s,
        "last_error": _last_error,
    }


def _mask_key_preview(val: str) -> str:
    """Redact sensitive tokens from key preview output."""
    if not val:
        return ""
    if "access_jti" in val or "refresh_jti" in val or "token" in val.lower():
        return val[:60] + "... [REDACTED]"
    return val[:120] + ("..." if len(val) > 120 else "")


async def inspect_redis_keys(pattern: str = "*", limit: int = 100) -> list[dict[str, Any]]:
    """Inspect active Redis keys with type, TTL, and safe value preview."""
    r = await get_redis()
    clean_pat = (pattern or "*").strip() or "*"
    keys = sorted(await r.keys(clean_pat))[: max(1, min(limit, 250))]
    items: list[dict[str, Any]] = []
    for k in keys:
        try:
            k_type = await r.type(k)
            ttl = await r.ttl(k)
            preview = ""
            if k_type == "string":
                raw = await r.get(k)
                preview = _mask_key_preview(str(raw or ""))
            elif k_type == "list":
                preview = f"list(len={await r.llen(k)})"
            elif k_type == "hash":
                preview = f"hash(fields={await r.hlen(k)})"
            elif k_type == "set":
                preview = f"set(len={await r.scard(k)})"
            else:
                preview = str(k_type)
            items.append({"key": k, "type": k_type, "ttl_seconds": ttl, "preview": preview})
        except Exception:
            items.append({"key": k, "type": "unknown", "ttl_seconds": -1, "preview": ""})
    return items


async def delete_redis_key(key: str) -> int:
    """Delete a single cache key by exact name."""
    r = await get_redis()
    return int(await r.delete(key))


async def flush_redis_keys(pattern: str = "*") -> int:
    """Flush all cache keys matching a glob pattern (or entire DB if '*')."""
    r = await get_redis()
    clean_pat = (pattern or "*").strip() or "*"
    if clean_pat == "*":
        count = int(await r.dbsize())
        await r.flushdb()
        return count
    keys = await r.keys(clean_pat)
    if not keys:
        return 0
    return int(await r.delete(*keys))


async def publish_workflow_event(thread_id: str, payload: dict[str, Any]) -> None:
    """Publish a workflow step event for SSE subscribers and store replay list."""
    r = await get_redis()
    cfg = get_runtime_config()
    ttl = max(60, int(cfg.get("default_ttl_seconds") or 3600))
    channel = f"wf:stream:{thread_id}"
    serialized = json.dumps(payload, default=str)
    await r.rpush(f"wf:history:{thread_id}", serialized)
    await r.expire(f"wf:history:{thread_id}", ttl)
    await r.publish(channel, serialized)


async def close_redis() -> None:
    clients = list(_redis_by_loop.values())
    _redis_by_loop.clear()
    for client in clients:
        try:
            await client.aclose()
        except Exception:
            pass
