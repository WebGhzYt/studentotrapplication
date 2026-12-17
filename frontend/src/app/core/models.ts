export type UserRole = 'student' | 'operator' | 'admin' | string;

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  otr_number?: string | null;
  permissions?: string[];
  login_method?: string;
}

export interface MastersBootstrap {
  apply_ai_button_label?: string;
  academic_year?: string;
  genders: { id: number; code: string; label: string; is_fee_exempt: boolean }[];
  states: { id: number; code: string; name: string; is_home_state: boolean }[];
  rajasthan_districts: { id: number; state_id: number; code: string; name: string }[];
  streams: { id: number; code: string; label: string }[];
  courses: {
    id: number;
    code: string;
    name: string;
    base_fee: number;
    theory_subject_fee: number;
    practical_subject_fee: number;
  }[];
  subjects: {
    id: number;
    course_id: number;
    code: string;
    name: string;
    subject_type: 'THEORY' | 'PRACTICAL' | 'BOTH';
  }[];
  schedules: {
    id: number;
    course_id: number;
    stream_id: number;
    academic_year: string;
    open_date: string;
    normal_close_date?: string | null;
    late_fee_start_date?: string | null;
    close_date: string;
    late_fee_type?: 'FIXED' | 'PER_DAY' | string;
    late_fee_amount?: number;
    apply_late_fee_to_exempt?: boolean;
    fee_window_status?: string;
    current_late_fee?: number;
    is_currently_open: boolean;
  }[];
  validation_rules?: {
    rule_code: string;
    category: string;
    title: string;
    description: string;
    rule_config: Record<string, any>;
  }[];
  ai_flows?: {
    flow_key: string;
    display_name: string;
    engine_type: string;
    model_id: string;
    is_enabled: boolean;
  }[];
  course_document_requirements?: CourseDocumentRequirement[];
  webllm_models: { alias: string; model_id: string; max_tokens: number }[];
}

export interface CourseDocumentRequirement {
  id: number;
  course_id: number | null;
  course_code: string;
  course_name: string;
  doc_category: string;
  doc_label: string;
  eligibility_rule_text: string;
  accepted_qualifications: string[];
  is_mandatory: boolean;
  allowed_formats: string;
  max_size_mb: number;
  is_active?: boolean;
  is_deleted?: boolean;
}

export interface FeeBreakdown {
  is_exempt: boolean;
  exemption_reason: string | null;
  base_fee: number;
  theory_fee_total: number;
  practical_fee_total: number;
  late_fee?: number;
  fee_window_status?: string;
  grand_total: number;
  items: {
    subject_id: number;
    code: string;
    name: string;
    subject_type: string;
    fee_charged: number;
  }[];
}
