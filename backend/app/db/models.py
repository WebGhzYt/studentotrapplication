from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.session import Base


def gen_uuid() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=gen_uuid)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    sso_provider: Mapped[str | None] = mapped_column(String(50), nullable=True)
    sso_subject_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="student")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (
        UniqueConstraint("sso_provider", "sso_subject_id", name="uq_users_sso"),
    )


class MasterGender(Base):
    __tablename__ = "master_genders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(50), nullable=False)
    is_fee_exempt: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class MasterState(Base):
    __tablename__ = "master_states"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(10), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    is_home_state: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    districts: Mapped[list["MasterDistrict"]] = relationship(back_populates="state")


class MasterDistrict(Base):
    __tablename__ = "master_districts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    state_id: Mapped[int] = mapped_column(ForeignKey("master_states.id", ondelete="RESTRICT"), nullable=False)
    code: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    state: Mapped["MasterState"] = relationship(back_populates="districts")

    __table_args__ = (UniqueConstraint("state_id", "name", name="uq_district_state_name"),)


class MasterStream(Base):
    __tablename__ = "master_streams"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class MasterCourse(Base):
    __tablename__ = "master_courses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(30), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    base_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    theory_subject_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    practical_subject_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    subjects: Mapped[list["MasterSubject"]] = relationship(back_populates="course", cascade="all, delete-orphan")


class MasterSubject(Base):
    __tablename__ = "master_subjects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("master_courses.id", ondelete="CASCADE"), nullable=False)
    code: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    subject_type: Mapped[str] = mapped_column(String(16), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    course: Mapped["MasterCourse"] = relationship(back_populates="subjects")

    __table_args__ = (
        CheckConstraint("subject_type IN ('THEORY', 'PRACTICAL', 'BOTH')", name="chk_subject_type"),
        UniqueConstraint("course_id", "code", name="uq_course_subject_code"),
    )


class FormSchedule(Base):
    __tablename__ = "form_schedules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("master_courses.id", ondelete="CASCADE"), nullable=False)
    stream_id: Mapped[int] = mapped_column(ForeignKey("master_streams.id", ondelete="RESTRICT"), nullable=False)
    academic_year: Mapped[str] = mapped_column(String(16), nullable=False)
    open_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    normal_close_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    late_fee_start_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    close_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    late_fee_type: Mapped[str] = mapped_column(String(16), default="FIXED", nullable=False)
    late_fee_amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    apply_late_fee_to_exempt: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        CheckConstraint("close_date > open_date", name="chk_schedule_dates"),
        CheckConstraint("late_fee_type IN ('FIXED', 'PER_DAY')", name="chk_late_fee_type"),
        UniqueConstraint("course_id", "stream_id", "academic_year", name="uq_schedule_course_stream_year"),
    )


class StudentProfile(Base):
    __tablename__ = "student_profiles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=gen_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    otr_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    domicile_type: Mapped[str] = mapped_column(String(20), nullable=False)
    jan_aadhaar_id: Mapped[str | None] = mapped_column(String(30), nullable=True)
    jan_aadhaar_sync_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    id_doc_type: Mapped[str | None] = mapped_column(String(30), nullable=True)
    id_doc_number_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    id_doc_number_masked: Mapped[str | None] = mapped_column(String(40), nullable=True)

    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    father_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    mother_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    dob: Mapped[date] = mapped_column(Date, nullable=False)
    gender_id: Mapped[int] = mapped_column(ForeignKey("master_genders.id"), nullable=False)
    category: Mapped[str] = mapped_column(String(30), default="GENERAL", nullable=False)
    mobile: Mapped[str | None] = mapped_column(String(20), nullable=True)
    photo_storage_key: Mapped[str] = mapped_column(Text, nullable=False)

    address_line1: Mapped[str] = mapped_column(String(255), nullable=False)
    address_line2: Mapped[str | None] = mapped_column(String(255), nullable=True)
    state_id: Mapped[int] = mapped_column(ForeignKey("master_states.id"), nullable=False)
    district_id: Mapped[int | None] = mapped_column(ForeignKey("master_districts.id"), nullable=True)
    district_name_other: Mapped[str | None] = mapped_column(String(100), nullable=True)
    pincode: Mapped[str] = mapped_column(String(10), nullable=False)

    bank_account_holder: Mapped[str | None] = mapped_column(String(150), nullable=True)
    bank_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    bank_ifsc: Mapped[str | None] = mapped_column(String(20), nullable=True)
    bank_account_masked: Mapped[str | None] = mapped_column(String(30), nullable=True)

    is_kyc_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    langgraph_thread_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    documents: Mapped[list["OTRDocument"]] = relationship(back_populates="student", cascade="all, delete-orphan")
    applications: Mapped[list["Application"]] = relationship(back_populates="student", cascade="all, delete-orphan")

    __table_args__ = (
        CheckConstraint("domicile_type IN ('RAJASTHAN', 'OUT_OF_RAJASTHAN')", name="chk_domicile_type"),
    )


class StudentFormDraft(Base):
    __tablename__ = "student_form_drafts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=gen_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    current_tab: Mapped[str] = mapped_column(String(24), default="personal", nullable=False)
    last_saved_tab: Mapped[str | None] = mapped_column(String(24), nullable=True)
    completed_tabs: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    completion_percent: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    form_data: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    selected_course_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    selected_stream_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    selected_subject_ids: Mapped[list[int]] = mapped_column(JSON, default=list, nullable=False)
    pending_documents: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class OTRDocument(Base):
    __tablename__ = "otr_documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=gen_uuid)
    student_id: Mapped[str] = mapped_column(ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False)
    doc_category: Mapped[str] = mapped_column(String(40), nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256_checksum: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_key: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    ocr_extracted_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    ocr_confidence: Mapped[float | None] = mapped_column(Numeric(4, 3), nullable=True)
    verification_status: Mapped[str] = mapped_column(String(20), default="PENDING", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    student: Mapped["StudentProfile"] = relationship(back_populates="documents")

    __table_args__ = (
        CheckConstraint(
            "verification_status IN ('PENDING', 'AI_VERIFIED', 'HUMAN_VERIFIED', 'REJECTED')",
            name="chk_doc_verification_status",
        ),
        UniqueConstraint("student_id", "doc_category", "sha256_checksum", name="uq_student_doc_checksum"),
    )


class DocumentEmbedding(Base):
    __tablename__ = "document_embeddings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=gen_uuid)
    document_id: Mapped[str] = mapped_column(ForeignKey("otr_documents.id", ondelete="CASCADE"), nullable=False)
    student_id: Mapped[str] = mapped_column(ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False)
    chunk_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    chunk_text_mask: Mapped[str] = mapped_column(Text, nullable=False)
    embedding_json: Mapped[list[float]] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Application(Base):
    __tablename__ = "applications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=gen_uuid)
    application_no: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    student_id: Mapped[str] = mapped_column(ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False)
    course_id: Mapped[int] = mapped_column(ForeignKey("master_courses.id"), nullable=False)
    stream_id: Mapped[int] = mapped_column(ForeignKey("master_streams.id"), nullable=False)
    academic_year: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="DRAFT", nullable=False)
    submission_mode: Mapped[str] = mapped_column(String(8), default="SELF", nullable=False)
    is_fee_exempt: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    exemption_reason: Mapped[str | None] = mapped_column(String(100), nullable=True)
    theory_fee_total: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    practical_fee_total: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    base_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    late_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    fee_window_status: Mapped[str] = mapped_column(String(24), default="NORMAL_WINDOW", nullable=False)
    total_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)
    submitted_profile_snapshot: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    enrollment_no: Mapped[str | None] = mapped_column(String(40), unique=True, nullable=True)
    reviewed_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    review_remarks: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    langgraph_thread_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    student: Mapped["StudentProfile"] = relationship(back_populates="applications")
    subjects: Mapped[list["ApplicationSubject"]] = relationship(
        back_populates="application", cascade="all, delete-orphan"
    )

    __table_args__ = (
        CheckConstraint(
            "status IN ('DRAFT', 'AI_VALIDATED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED')",
            name="chk_app_status",
        ),
        UniqueConstraint("student_id", "course_id", "stream_id", "academic_year", name="uq_student_course_stream_year"),
    )


class ApplicationSubject(Base):
    __tablename__ = "application_subjects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    application_id: Mapped[str] = mapped_column(ForeignKey("applications.id", ondelete="CASCADE"), nullable=False)
    subject_id: Mapped[int] = mapped_column(ForeignKey("master_subjects.id"), nullable=False)
    applied_type: Mapped[str] = mapped_column(String(16), nullable=False)
    fee_charged: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("0.00"), nullable=False)

    application: Mapped["Application"] = relationship(back_populates="subjects")

    __table_args__ = (UniqueConstraint("application_id", "subject_id", name="uq_app_subject"),)


class LLMProviderConfig(Base):
    __tablename__ = "llm_provider_configs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    provider: Mapped[str] = mapped_column(String(30), nullable=False)
    model_alias: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    model_id: Mapped[str] = mapped_column(String(150), nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    priority_order: Mapped[int] = mapped_column(SmallInteger, default=1, nullable=False)
    max_tokens: Mapped[int] = mapped_column(Integer, default=2048, nullable=False)
    temperature: Mapped[float] = mapped_column(Numeric(3, 2), default=0.0, nullable=False)
    endpoint_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    api_key_masked: Mapped[str | None] = mapped_column(String(60), nullable=True)
    api_key_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (
        CheckConstraint(
            "provider IN ('GEMINI', 'OPENAI', 'HUGGINGFACE', 'OLLAMA', 'WEBLLM')",
            name="chk_llm_provider",
        ),
    )


class JanAadhaarConfig(Base):
    __tablename__ = "jan_aadhaar_configs"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, default=1)
    mode: Mapped[str] = mapped_column(String(16), default="MOCK_DATA", nullable=False)
    api_base_url: Mapped[str] = mapped_column(
        Text, default="https://janaadhaar.rajasthan.gov.in/api/v1/member", nullable=False
    )
    client_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    api_key_masked: Mapped[str | None] = mapped_column(String(60), nullable=True)
    api_key_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    timeout_ms: Mapped[int] = mapped_column(Integer, default=5000, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (CheckConstraint("mode IN ('LIVE_API', 'MOCK_DATA')", name="chk_jan_aadhaar_mode"),)


class RedisCacheConfig(Base):
    __tablename__ = "redis_cache_configs"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, default=1)
    mode: Mapped[str] = mapped_column(String(20), default="AUTO_FALLBACK", nullable=False)
    host: Mapped[str] = mapped_column(String(255), default="127.0.0.1", nullable=False)
    port: Mapped[int] = mapped_column(Integer, default=6379, nullable=False)
    db_index: Mapped[int] = mapped_column(SmallInteger, default=0, nullable=False)
    username: Mapped[str | None] = mapped_column(String(120), nullable=True)
    password_masked: Mapped[str | None] = mapped_column(String(60), nullable=True)
    password_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    use_tls: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    key_prefix: Mapped[str] = mapped_column(String(64), default="otr:", nullable=False)
    default_ttl_seconds: Mapped[int] = mapped_column(Integer, default=3600, nullable=False)
    session_ttl_seconds: Mapped[int] = mapped_column(Integer, default=604800, nullable=False)
    connect_timeout_ms: Mapped[int] = mapped_column(Integer, default=1500, nullable=False)
    socket_timeout_ms: Mapped[int] = mapped_column(Integer, default=2000, nullable=False)
    max_connections: Mapped[int] = mapped_column(Integer, default=20, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (
        CheckConstraint("mode IN ('AUTO_FALLBACK', 'LIVE_REDIS', 'FAKE_REDIS')", name="chk_redis_cache_mode"),
    )


class SEOConfig(Base):
    __tablename__ = "seo_configs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    route_path: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    meta_title: Mapped[str] = mapped_column(String(160), nullable=False)
    meta_desc: Mapped[str] = mapped_column(String(320), nullable=False)
    keywords: Mapped[str | None] = mapped_column(Text, nullable=True)
    og_image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    robots_index: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class PortalBrandingConfig(Base):
    __tablename__ = "portal_branding_configs"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, default=1)
    portal_name: Mapped[str] = mapped_column(
        String(160), default="Student OTR & Course Admission Portal", nullable=False
    )
    portal_subtitle: Mapped[str] = mapped_column(
        String(220), default="Simple 10th & 12th Student Registration Portal | AI Forward Software Engineer - Rohit Jain", nullable=False
    )
    apply_ai_button_label: Mapped[str] = mapped_column(String(80), default="Apply with AI", nullable=False)
    logo_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    favicon_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    portal_mode: Mapped[str] = mapped_column(String(16), default="DEMO", nullable=False)
    show_demo_accounts: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    ai_photo_check_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    ai_photo_strict_block: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    ai_photo_provider: Mapped[str] = mapped_column(String(30), default="AUTO", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (CheckConstraint("portal_mode IN ('DEMO', 'REAL')", name="chk_portal_mode"),)


class DemoAccountEntry(Base):
    __tablename__ = "demo_account_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(String(220), nullable=True)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    password_plain: Mapped[str] = mapped_column(String(120), nullable=False)
    badge_color: Mapped[str] = mapped_column(String(24), default="indigo", nullable=False)
    sort_order: Mapped[int] = mapped_column(SmallInteger, default=1, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class CourseDocumentRequirement(Base):
    __tablename__ = "course_document_requirements"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    course_id: Mapped[int | None] = mapped_column(
        ForeignKey("master_courses.id", ondelete="CASCADE"), nullable=True, index=True
    )
    doc_category: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    doc_label: Mapped[str] = mapped_column(String(160), nullable=False)
    eligibility_rule_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    accepted_qualifications: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    is_mandatory: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    allowed_formats: Mapped[str] = mapped_column(String(80), default="PDF, JPG, PNG, WEBP", nullable=False)
    max_size_mb: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class WorkflowAuditEvent(Base):
    __tablename__ = "workflow_audit_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    correlation_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    entity_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    actor_type: Mapped[str] = mapped_column(String(24), nullable=False)
    actor_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    step_name: Mapped[str] = mapped_column(String(80), nullable=False)
    model_used: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    latency_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    token_usage: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    payload_masked: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class PortalNotification(Base):
    __tablename__ = "portal_notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[str] = mapped_column(String(30), default="ADMISSION", nullable=False)
    badge_text: Mapped[str | None] = mapped_column(String(30), nullable=True)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (
        CheckConstraint(
            "category IN ('ADMISSION', 'EXAM', 'FEE_POLICY', 'URGENT', 'GENERAL')",
            name="chk_notification_category",
        ),
    )


class RoleDefinition(Base):
    __tablename__ = "role_definitions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(30), unique=True, nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class PermissionDefinition(Base):
    __tablename__ = "permission_definitions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(80), unique=True, nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(140), nullable=False)
    module: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    action_type: Mapped[str] = mapped_column(String(24), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)


class RolePermission(Base):
    __tablename__ = "role_permissions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    role_code: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    permission_code: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    is_allowed: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (UniqueConstraint("role_code", "permission_code", name="uq_role_permission"),)


class VectorKnowledgeChunk(Base):
    __tablename__ = "vector_knowledge_chunks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=gen_uuid)
    source_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    source_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    chunk_text_masked: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    embedding_json: Mapped[list[float]] = mapped_column(JSON, nullable=False)
    vector_dim: Mapped[int] = mapped_column(Integer, default=128, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class AIFlowConfig(Base):
    __tablename__ = "ai_flow_configs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    flow_key: Mapped[str] = mapped_column(String(50), unique=True, nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    engine_type: Mapped[str] = mapped_column(String(30), default="OLLAMA", nullable=False)
    model_id: Mapped[str] = mapped_column(String(150), nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    temperature: Mapped[float] = mapped_column(Numeric(3, 2), default=0.0, nullable=False)
    max_tokens: Mapped[int] = mapped_column(Integer, default=1024, nullable=False)
    timeout_ms: Mapped[int] = mapped_column(Integer, default=25000, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (
        CheckConstraint(
            "engine_type IN ('OLLAMA', 'WEBLLM', 'WEBGPU_ONNX', 'LOCAL_RULES_ONLY')",
            name="chk_ai_flow_engine_type",
        ),
    )


class ValidationRuleConfig(Base):
    __tablename__ = "validation_rule_configs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    rule_code: Mapped[str] = mapped_column(String(60), unique=True, nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    rule_config: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
