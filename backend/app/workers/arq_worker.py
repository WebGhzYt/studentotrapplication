from __future__ import annotations

from arq.connections import RedisSettings

from app.core.config import get_settings
from app.db.session import AsyncSessionLocal
from app.services.ocr_pipeline import run_ocr_and_pydantic_extraction


async def task_process_otr_document(ctx: dict, doc_type: str, file_name: str, hint_text: str = "") -> dict:
    async with AsyncSessionLocal() as db:
        return await run_ocr_and_pydantic_extraction(
            db,
            doc_type=doc_type,
            filename=file_name,
            hint_text=hint_text,
        )


class WorkerSettings:
    functions = [task_process_otr_document]
    redis_settings = RedisSettings.from_dsn(get_settings().REDIS_URL)
