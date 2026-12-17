from functools import lru_cache
from pathlib import Path
from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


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
    REDIS_URL: str = "redis://127.0.0.1:6379/0"

    JWT_SECRET_KEY: str = "dev-local-jwt-secret-change-in-production-doppler"
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_EXPIRES_MINUTES: int = 45
    JWT_REFRESH_EXPIRES_DAYS: int = 7
    OIDC_MOCK_ENABLED: bool = True

    OLLAMA_BASE_URL: str = "http://127.0.0.1:11434"
    DEFAULT_OLLAMA_MODEL: str = "gemma4:e2b"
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
        if self.DATABASE_URL:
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
            self.DATABASE_URL = "sqlite+aiosqlite:///./student_otr_local.db"
        else:
            raise ValueError("DB_TYPE must be 'sqlite' or 'postgres'")
        return self

    @property
    def storage_path(self) -> Path:
        path = Path(self.LOCAL_STORAGE_DIR)
        path.mkdir(parents=True, exist_ok=True)
        return path


@lru_cache
def get_settings() -> Settings:
    return Settings()
