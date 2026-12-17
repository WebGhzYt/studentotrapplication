from sqlalchemy.engine import make_url

from app.core.config import Settings


def test_postgres_url_escapes_password_and_uses_configured_database() -> None:
    settings = Settings(
        _env_file=None,
        DATABASE_URL="",
        DB_TYPE="postgres",
        DB_HOST="localhost",
        DB_PORT=5432,
        DB_USER="postgres",
        DB_PASSWORD="a@b/c",
        DB_NAME="student_otr_portal_ai",
    )

    url = make_url(settings.DATABASE_URL)
    assert url.drivername == "postgresql+asyncpg"
    assert url.host == "localhost"
    assert url.database == "student_otr_portal_ai"
    assert url.password == "a@b/c"


def test_explicit_database_url_overrides_connection_fields() -> None:
    settings = Settings(
        _env_file=None,
        DATABASE_URL="sqlite+aiosqlite:///./override.db",
        DB_TYPE="postgres",
    )

    assert settings.DATABASE_URL == "sqlite+aiosqlite:///./override.db"


def test_sqlite_remains_the_default_database() -> None:
    settings = Settings(_env_file=None, DATABASE_URL="", DB_TYPE="sqlite")

    assert settings.DATABASE_URL == "sqlite+aiosqlite:///./student_otr_local.db"
