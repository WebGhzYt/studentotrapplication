"""Copy the complete local SQLite schema and data to an empty PostgreSQL database."""

from __future__ import annotations

import asyncio
import json
import re
import sqlite3
import sys
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import asyncpg
from sqlalchemy import Boolean, Date, DateTime, Integer, JSON, Numeric, func, inspect, insert, select, text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import create_async_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import get_settings  # noqa: E402
from app.db.models import Base  # noqa: E402


SOURCE_DB = Path(__file__).resolve().parents[1] / "student_otr_local.db"


def convert_value(value: Any, column: Any) -> Any:
    if value is None:
        return None

    column_type = column.type
    if isinstance(column_type, JSON):
        return json.loads(value) if isinstance(value, str) else value
    if isinstance(column_type, Boolean):
        return bool(value)
    if isinstance(column_type, DateTime):
        result = datetime.fromisoformat(value) if isinstance(value, str) else value
        if column_type.timezone and result.tzinfo is None:
            return result.replace(tzinfo=timezone.utc)
        if not column_type.timezone and result.tzinfo is not None:
            return result.replace(tzinfo=None)
        return result
    if isinstance(column_type, Date):
        return date.fromisoformat(value) if isinstance(value, str) else value
    if isinstance(column_type, Numeric):
        return Decimal(str(value))
    if isinstance(column_type, Integer):
        return int(value)
    return value


def read_source_rows(source_path: Path) -> dict[str, list[dict[str, Any]]]:
    if not source_path.is_file():
        raise FileNotFoundError(f"SQLite source database does not exist: {source_path}")

    expected_tables = set(Base.metadata.tables)
    with sqlite3.connect(source_path) as source:
        source_tables = {
            row[0]
            for row in source.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            )
        }
        missing_tables = expected_tables - source_tables
        unexpected_tables = source_tables - expected_tables
        if missing_tables or unexpected_tables:
            raise RuntimeError(
                "SQLite tables do not match the application schema "
                f"(missing={sorted(missing_tables)}, unexpected={sorted(unexpected_tables)})."
            )

        result: dict[str, list[dict[str, Any]]] = {}
        for table in Base.metadata.sorted_tables:
            target_columns = {column.name: column for column in table.columns}
            source_columns = {
                row[1] for row in source.execute(f'PRAGMA table_info("{table.name}")')
            }
            unknown_columns = source_columns - target_columns.keys()
            if unknown_columns:
                raise RuntimeError(
                    f"SQLite table {table.name} has unmapped columns: {sorted(unknown_columns)}"
                )

            rows = source.execute(f'SELECT * FROM "{table.name}"').fetchall()
            column_names = [description[0] for description in source.execute(
                f'SELECT * FROM "{table.name}" LIMIT 0'
            ).description]
            result[table.name] = [
                {
                    name: convert_value(value, target_columns[name])
                    for name, value in zip(column_names, row)
                }
                for row in rows
            ]
    return result


async def ensure_database_exists(settings: Any) -> None:
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_-]*", settings.DB_NAME):
        raise ValueError("DB_NAME may contain only letters, numbers, underscores, and hyphens.")

    connection = await asyncpg.connect(
        host=settings.DB_HOST,
        port=settings.DB_PORT,
        user=settings.DB_USER,
        password=settings.DB_PASSWORD.get_secret_value(),
        database="postgres",
    )
    try:
        exists = await connection.fetchval(
            "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)",
            settings.DB_NAME,
        )
        if not exists:
            await connection.execute(f'CREATE DATABASE "{settings.DB_NAME}"')
            print(f"Created PostgreSQL database: {settings.DB_NAME}")
    finally:
        await connection.close()


async def migrate(source_path: Path = SOURCE_DB) -> None:
    settings = get_settings()
    if settings.DB_TYPE.strip().lower() not in {"postgres", "postgresql"}:
        raise RuntimeError("Set DB_TYPE=postgres and configure the PostgreSQL connection before migrating.")

    source_rows = read_source_rows(source_path)
    await ensure_database_exists(settings)

    engine = create_async_engine(settings.DATABASE_URL)
    try:
        async with engine.begin() as connection:
            table_names = await connection.run_sync(
                lambda sync_connection: inspect(sync_connection).get_table_names()
            )
            if table_names:
                raise RuntimeError(
                    "PostgreSQL target already contains tables; no changes were made: "
                    + ", ".join(sorted(table_names))
                )

            await connection.run_sync(Base.metadata.create_all)
            row_counts: dict[str, int] = {}
            for table in Base.metadata.sorted_tables:
                rows = source_rows[table.name]
                if rows:
                    await connection.execute(insert(table), rows)
                row_counts[table.name] = await connection.scalar(
                    select(func.count()).select_from(table)
                )
                if row_counts[table.name] != len(rows):
                    raise RuntimeError(
                        f"Row-count mismatch for {table.name}: "
                        f"source={len(rows)}, target={row_counts[table.name]}."
                    )

            quote = connection.dialect.identifier_preparer.quote
            for table in Base.metadata.sorted_tables:
                for column in table.primary_key.columns:
                    if column.autoincrement is True or (
                        column.autoincrement == "auto" and isinstance(column.type, Integer)
                    ):
                        qualified_table = quote(table.name)
                        quoted_column = quote(column.name)
                        await connection.execute(
                            text(
                                "SELECT setval("
                                "pg_get_serial_sequence(:table_name, :column_name), "
                                f"COALESCE(MAX({qualified_table}.{quoted_column}), 1), "
                                f"MAX({qualified_table}.{quoted_column}) IS NOT NULL"
                                f") FROM {qualified_table}"
                            ),
                            {"table_name": table.name, "column_name": column.name},
                        )
        total_rows = sum(row_counts.values())
        print(f"Migrated and verified {total_rows} rows across {len(row_counts)} tables.")
        print(f"SQLite source left unchanged: {source_path}")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(migrate())
