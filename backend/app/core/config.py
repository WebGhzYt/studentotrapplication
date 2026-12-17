import os
from functools import lru_cache
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse
from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


def _normalize_async_database_url(raw_url: str) -> tuple[str, bool]:
    """Normalize postgres/postgresql URLs to postgresql+asyncpg and extract SSL flag cleanly."""
    clean = (raw_url or "").strip()
    if not clean:
        return "", False
    if clean.startswith("postgres://"):
        clean = "postgresql+asyncpg://" + clean[len("postgres://") :]
    elif clean.startswith("postgresql://"):
        clean = "postgresql+asyncpg://" + clean[len("postgresql://") :]

    ssl_required = "neon.tech" in clean.lower()
    if clean.startswith("postgresql+asyncpg://"):
        parsed = urlparse(clean)
        kept_params: list[tuple[str, str]] = []
        for k, v in parse_qsl(parsed.query, keep_blank_values=True):
            kl = k.lower()
            if kl == "sslmode":
                if v.lower() in ("require", "verify-ca", "verify-full"):
                    ssl_required = True
                continue
            if kl == "channel_binding":
                continue
            kept_params.append((k, v))
        clean = urlunparse(parsed._replace(query=urlencode(kept_params)))
    return clean, ssl_required


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "Student OTR & Multi-Stream Application Portal"
    APP_OWNER: str = "AI Forward Software Engineer - Rohit Jain"
    LEARNING_DISCLAIMER: str = "This application is for learning purposes only."
    API_V1_PREFIX: str = "/api/v1"
    RUNNING_YEAR: int = 2027
    ACADEMIC_YEAR: str = "2027-2028"

    DB_TYPE: str = "sqlite"
    DB_HOST: str = "localhost"
    DB_PORT: int = 5432
    DB_USER: str = "postgres"
    DB_PASSWORD: SecretStr = SecretStr("")
    DB_NAME: str = "student_otr_portal_ai"
    DATABASE_URL: str = ""
    POSTGRES_URL: str = ""
    POSTGRES_URL_NON_POOLING: str = ""
    NEON_DATABASE_URL: str = ""
    DB_SSL_REQUIRED: bool = False
    REDIS_URL: str = "redis://127.0.0.1:6379/0"

    JWT_SECRET_KEY: str = "dev-local-jwt-secret-change-in-production-doppler"
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_EXPIRES_MINUTES: int = 45
    JWT_REFRESH_EXPIRES_DAYS: int = 7
    OIDC_MOCK_ENABLED: bool = True

    OLLAMA_BASE_URL: str = "http://127.0.0.1:11434"
    DEFAULT_OLLAMA_MODEL: str = "gemma4:e2b"
    ALLOW_HUGGINGFACE_CLOUD: bool = False
    HUGGINGFACE_API_BASE_URL: str = "https://router.huggingface.co/v1"
    DEFAULT_HUGGINGFACE_MODEL: str = "Qwen/Qwen2.5-7B-Instruct"
    DEFAULT_HUGGINGFACE_VISION_MODEL: str = "Qwen/Qwen2.5-VL-7B-Instruct"
    GEMINI_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    HUGGINGFACE_API_KEY: str = ""

    # Observability (100% Free / Open-Source / Optional Free Cloud Keys)
    OTEL_SERVICE_NAME: str = "student-otr-backend"
    OTEL_EXPORTER_OTLP_ENDPOINT: str = ""
    LANGSMITH_API_KEY: str = ""
    LANGSMITH_PROJECT: str = "student-otr-portal"
    LANGFUSE_PUBLIC_KEY: str = ""
    LANGFUSE_SECRET_KEY: str = ""
    LANGFUSE_HOST: str = "https://cloud.langfuse.com"

    STORAGE_MODE: str = "local_presigned"
    LOCAL_STORAGE_DIR: str = "./storage_blobs"
    PRESIGN_SECRET: str = "local-presign-hmac-secret-dev"
    ENCRYPTION_KEY: str = "local-aes-dev-key-32bytes-padding!!"

    CORS_ORIGINS: list[str] = [
        "http://192.168.137.242:6006",
        "http://localhost:6006",
        "http://127.0.0.1:6006",
    ]

    @model_validator(mode="after")
    def configure_database_url(self) -> "Settings":
        if os.getenv("VERCEL", "").strip().lower() in ("1", "true") and self.LOCAL_STORAGE_DIR == "./storage_blobs":
            self.LOCAL_STORAGE_DIR = "/tmp/storage_blobs"

        raw_override = (
            self.DATABASE_URL
            or self.POSTGRES_URL
            or self.POSTGRES_URL_NON_POOLING
            or self.NEON_DATABASE_URL
        ).strip()
        if raw_override:
            norm_url, ssl_req = _normalize_async_database_url(raw_override)
            self.DATABASE_URL = norm_url
            self.DB_SSL_REQUIRED = self.DB_SSL_REQUIRED or ssl_req
            return self

        db_type = self.DB_TYPE.strip().lower()
        if db_type in {"postgres", "postgresql"}:
            self.DATABASE_URL = URL.create(
                "postgresql+asyncpg",
                username=self.DB_USER,
                password=self.DB_PASSWORD.get_secret_value(),
                host=self.DB_HOST,
                port=self.DB_PORT,
                database=self.DB_NAME,
            ).render_as_string(hide_password=False)
        elif db_type == "sqlite":
            prefix = "sqlite+aiosqlite:////tmp/" if self.is_vercel else "sqlite+aiosqlite:///./"
            self.DATABASE_URL = f"{prefix}student_otr_local.db"
        else:
            raise ValueError("DB_TYPE must be 'sqlite' or 'postgres'")
        return self

    @property
    def is_vercel(self) -> bool:
        return os.getenv("VERCEL", "").strip().lower() in ("1", "true")

    @property
    def huggingface_enabled(self) -> bool:
        return self.ALLOW_HUGGINGFACE_CLOUD or bool((self.HUGGINGFACE_API_KEY or "").strip())

    @property
    def storage_path(self) -> Path:
        path = Path(self.LOCAL_STORAGE_DIR)
        path.mkdir(parents=True, exist_ok=True)
        return path


@lru_cache
def get_settings() -> Settings:
    return Settings()
