from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from sqlalchemy import select

from app.api.v1 import admin, applications, auth, masters, operator, otr, rag, storage
from app.core.config import get_settings
from app.core.redis_client import close_redis, configure_redis_runtime, get_redis, is_using_fake_redis
from app.db.models import RedisCacheConfig
from app.db.seed import seed_database
from app.db.session import AsyncSessionLocal, init_db_schema
from app.services.observability import instrument_fastapi_app

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db_schema()
    async with AsyncSessionLocal() as db:
        await seed_database(db)
        redis_cfg = (await db.execute(select(RedisCacheConfig).where(RedisCacheConfig.id == 1))).scalar_one_or_none()
        if redis_cfg is not None:
            configure_redis_runtime(
                {
                    "mode": redis_cfg.mode,
                    "host": redis_cfg.host,
                    "port": redis_cfg.port,
                    "db_index": redis_cfg.db_index,
                    "username": redis_cfg.username or "",
                    "password": redis_cfg.password_value or "",
                    "use_tls": redis_cfg.use_tls,
                    "key_prefix": redis_cfg.key_prefix,
                    "default_ttl_seconds": redis_cfg.default_ttl_seconds,
                    "session_ttl_seconds": redis_cfg.session_ttl_seconds,
                    "connect_timeout_ms": redis_cfg.connect_timeout_ms,
                    "socket_timeout_ms": redis_cfg.socket_timeout_ms,
                    "max_connections": redis_cfg.max_connections,
                    "is_enabled": redis_cfg.is_enabled,
                }
            )
    await get_redis()
    yield
    await close_redis()


app = FastAPI(
    title=f"{settings.APP_NAME} — {settings.APP_OWNER}",
    description=f"{settings.LEARNING_DISCLAIMER} Owner: {settings.APP_OWNER}",
    version="1.0.0",
    lifespan=lifespan,
)
instrument_fastapi_app(app)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_origin_regex=r"^https?://(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.\d+\.\d+\.\d+|localhost|127\.0\.0\.1)(:\d+)?$|^https://[a-zA-Z0-9-]+\.vercel\.app$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix=settings.API_V1_PREFIX)
app.include_router(masters.router, prefix=settings.API_V1_PREFIX)
app.include_router(storage.router, prefix=settings.API_V1_PREFIX)
app.include_router(otr.router, prefix=settings.API_V1_PREFIX)
app.include_router(applications.router, prefix=settings.API_V1_PREFIX)
app.include_router(operator.router, prefix=settings.API_V1_PREFIX)
app.include_router(admin.router, prefix=settings.API_V1_PREFIX)
app.include_router(rag.router, prefix=settings.API_V1_PREFIX)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "service": settings.APP_NAME,
        "owner": settings.APP_OWNER,
        "disclaimer": settings.LEARNING_DISCLAIMER,
        "running_year": settings.RUNNING_YEAR,
        "academic_year": settings.ACADEMIC_YEAR,
        "redis_mode": "FakeRedis Fallback" if is_using_fake_redis() else "Redis Live",
        "database_backend": "postgres" if "postgres" in settings.DATABASE_URL else "sqlite",
        "ai_mode": "huggingface-cloud" if settings.huggingface_enabled else "local-ollama",
        "local_ai_only": not settings.huggingface_enabled,
    }
