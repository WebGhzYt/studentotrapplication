from __future__ import annotations

from collections.abc import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.core.config import get_settings

settings = get_settings()

connect_args: dict = {}
engine_kwargs: dict = {"echo": False, "future": True}
if settings.DATABASE_URL.startswith("sqlite"):
    connect_args = {"check_same_thread": False}
else:
    engine_kwargs["pool_pre_ping"] = True
    if settings.DB_SSL_REQUIRED:
        connect_args = {"ssl": "require"}

engine = create_async_engine(
    settings.DATABASE_URL,
    connect_args=connect_args,
    **engine_kwargs,
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()


SOFT_DELETE_TABLES = [
    "users",
    "master_genders",
    "master_districts",
    "master_streams",
    "master_courses",
    "master_subjects",
    "form_schedules",
    "student_profiles",
    "applications",
    "llm_provider_configs",
    "seo_configs",
    "demo_account_entries",
    "workflow_audit_events",
    "portal_notifications",
    "role_definitions",
    "vector_knowledge_chunks",
    "ai_flow_configs",
    "validation_rule_configs",
    "course_document_requirements",
]


async def init_db_schema() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        is_sqlite = settings.DATABASE_URL.startswith("sqlite")
        for tbl in SOFT_DELETE_TABLES:
            if is_sqlite:
                res = await conn.execute(text(f"PRAGMA table_info({tbl})"))
                cols = {row[1] for row in res.fetchall()}
                if "is_deleted" not in cols:
                    await conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN is_deleted BOOLEAN NOT NULL DEFAULT 0"))
                if "deleted_at" not in cols:
                    await conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN deleted_at DATETIME"))
            else:
                await conn.execute(
                    text(
                        f"ALTER TABLE {tbl} ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE"
                    )
                )
                await conn.execute(
                    text(f"ALTER TABLE {tbl} ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ")
                )

        # Ensure AI photo policy columns exist on portal_branding_configs for existing DBs
        if is_sqlite:
            res = await conn.execute(text("PRAGMA table_info(portal_branding_configs)"))
            bcols = {row[1] for row in res.fetchall()}
            if "ai_photo_check_enabled" not in bcols:
                await conn.execute(text("ALTER TABLE portal_branding_configs ADD COLUMN ai_photo_check_enabled BOOLEAN NOT NULL DEFAULT 1"))
            if "ai_photo_strict_block" not in bcols:
                await conn.execute(text("ALTER TABLE portal_branding_configs ADD COLUMN ai_photo_strict_block BOOLEAN NOT NULL DEFAULT 0"))
            if "ai_photo_provider" not in bcols:
                await conn.execute(text("ALTER TABLE portal_branding_configs ADD COLUMN ai_photo_provider VARCHAR(30) NOT NULL DEFAULT 'AUTO'"))
        else:
            await conn.execute(text("ALTER TABLE portal_branding_configs ADD COLUMN IF NOT EXISTS ai_photo_check_enabled BOOLEAN NOT NULL DEFAULT TRUE"))
            await conn.execute(text("ALTER TABLE portal_branding_configs ADD COLUMN IF NOT EXISTS ai_photo_strict_block BOOLEAN NOT NULL DEFAULT FALSE"))
            await conn.execute(text("ALTER TABLE portal_branding_configs ADD COLUMN IF NOT EXISTS ai_photo_provider VARCHAR(30) NOT NULL DEFAULT 'AUTO'"))

        # Ensure late-fee columns exist on form_schedules and applications
        if is_sqlite:
            res = await conn.execute(text("PRAGMA table_info(form_schedules)"))
            scols = {row[1] for row in res.fetchall()}
            if "normal_close_date" not in scols:
                await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN normal_close_date DATETIME"))
            if "late_fee_start_date" not in scols:
                await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN late_fee_start_date DATETIME"))
            if "late_fee_type" not in scols:
                await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN late_fee_type VARCHAR(16) NOT NULL DEFAULT 'FIXED'"))
            if "late_fee_amount" not in scols:
                await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN late_fee_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00"))
            if "apply_late_fee_to_exempt" not in scols:
                await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN apply_late_fee_to_exempt BOOLEAN NOT NULL DEFAULT 0"))

            res = await conn.execute(text("PRAGMA table_info(applications)"))
            acols = {row[1] for row in res.fetchall()}
            if "late_fee" not in acols:
                await conn.execute(text("ALTER TABLE applications ADD COLUMN late_fee NUMERIC(10, 2) NOT NULL DEFAULT 0.00"))
            if "fee_window_status" not in acols:
                await conn.execute(text("ALTER TABLE applications ADD COLUMN fee_window_status VARCHAR(24) NOT NULL DEFAULT 'NORMAL_WINDOW'"))
            if "submitted_profile_snapshot" not in acols:
                await conn.execute(text("ALTER TABLE applications ADD COLUMN submitted_profile_snapshot JSON"))
        else:
            await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN IF NOT EXISTS normal_close_date TIMESTAMPTZ"))
            await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN IF NOT EXISTS late_fee_start_date TIMESTAMPTZ"))
            await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN IF NOT EXISTS late_fee_type VARCHAR(16) NOT NULL DEFAULT 'FIXED'"))
            await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN IF NOT EXISTS late_fee_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00"))
            await conn.execute(text("ALTER TABLE form_schedules ADD COLUMN IF NOT EXISTS apply_late_fee_to_exempt BOOLEAN NOT NULL DEFAULT FALSE"))
            await conn.execute(text("ALTER TABLE applications ADD COLUMN IF NOT EXISTS late_fee NUMERIC(10, 2) NOT NULL DEFAULT 0.00"))
            await conn.execute(text("ALTER TABLE applications ADD COLUMN IF NOT EXISTS fee_window_status VARCHAR(24) NOT NULL DEFAULT 'NORMAL_WINDOW'"))
            await conn.execute(text("ALTER TABLE applications ADD COLUMN IF NOT EXISTS submitted_profile_snapshot JSON"))

        # Add portal behavior and application channel fields for existing installations.
        if is_sqlite:
            res = await conn.execute(text("PRAGMA table_info(portal_branding_configs)"))
            bcols = {row[1] for row in res.fetchall()}
            if "apply_ai_button_label" not in bcols:
                await conn.execute(
                    text("ALTER TABLE portal_branding_configs ADD COLUMN apply_ai_button_label VARCHAR(80) NOT NULL DEFAULT 'Apply with AI'")
                )
            res = await conn.execute(text("PRAGMA table_info(applications)"))
            acols = {row[1] for row in res.fetchall()}
            if "submission_mode" not in acols:
                await conn.execute(
                    text("ALTER TABLE applications ADD COLUMN submission_mode VARCHAR(8) NOT NULL DEFAULT 'SELF'")
                )
        else:
            await conn.execute(
                text("ALTER TABLE portal_branding_configs ADD COLUMN IF NOT EXISTS apply_ai_button_label VARCHAR(80) NOT NULL DEFAULT 'Apply with AI'")
            )
            await conn.execute(
                text("ALTER TABLE applications ADD COLUMN IF NOT EXISTS submission_mode VARCHAR(8) NOT NULL DEFAULT 'SELF'")
            )
