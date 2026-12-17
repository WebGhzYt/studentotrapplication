import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { resolveApiUrl } from './api-config';
import { FeeBreakdown, MastersBootstrap } from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  getMastersBootstrap(): Promise<MastersBootstrap> {
    return firstValueFrom(this.http.get<MastersBootstrap>('/api/v1/masters/bootstrap'));
  }

  getSeoForRoute(routePath: string): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/masters/seo', { params: { route_path: routePath } }));
  }

  // Storage
  presignUpload(category: string, filename: string, mimeType: string, fileSizeBytes?: number): Promise<any> {
    return firstValueFrom(
      this.http.post('/api/v1/storage/presign-upload', {
        category,
        filename,
        mime_type: mimeType,
        file_size_bytes: fileSizeBytes ?? null,
      })
    );
  }

  async uploadToPresignedUrl(uploadUrl: string, blob: Blob): Promise<{ storage_key: string; size_bytes: number; sha256_checksum: string }> {
    const resp = await fetch(resolveApiUrl(uploadUrl), {
      method: 'PUT',
      body: blob,
    });
    if (!resp.ok) {
      throw new Error(`Upload failed (${resp.status})`);
    }
    return resp.json();
  }

  // Student OTR & KYC
  getMyOtr(): Promise<{ profile: any; documents: any[]; otr_locked?: boolean; locked_application_no?: string | null; locked_status?: string | null }> {
    return firstValueFrom(
      this.http.get<{ profile: any; documents: any[]; otr_locked?: boolean; locked_application_no?: string | null; locked_status?: string | null }>('/api/v1/otr/me')
    );
  }

  syncJanAadhaar(janAadhaarId: string, genderHint?: string): Promise<any> {
    return firstValueFrom(
      this.http.post('/api/v1/otr/sync-jan-aadhaar', {
        jan_aadhaar_id: janAadhaarId,
        gender_hint: genderHint || null,
      })
    );
  }

  getJanAadhaarSamples(): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/otr/jan-aadhaar/samples'));
  }

  sendJanAadhaarOtp(janAadhaarId: string, memberId?: number | null): Promise<any> {
    return firstValueFrom(
      this.http.post('/api/v1/otr/jan-aadhaar/send-otp', {
        jan_aadhaar_id: janAadhaarId,
        member_id: memberId || null,
      })
    );
  }

  verifyJanAadhaarOtp(
    janAadhaarId: string,
    otp: string,
    memberId?: number | null,
    genderHint?: string
  ): Promise<any> {
    return firstValueFrom(
      this.http.post('/api/v1/otr/jan-aadhaar/verify-otp', {
        jan_aadhaar_id: janAadhaarId,
        otp,
        member_id: memberId || null,
        gender_hint: genderHint || null,
      })
    );
  }

  inspectStudentPhoto(blob: Blob, filename: string): Promise<any> {
    const fd = new FormData();
    fd.append('file', blob, filename);
    return firstValueFrom(this.http.post('/api/v1/otr/inspect-photo', fd));
  }

  parseOutOfStateDoc(docType: string, fileName: string, storageKey?: string, hintText = ''): Promise<any> {
    return firstValueFrom(
      this.http.post('/api/v1/otr/parse-document', {
        doc_type: docType,
        file_name: fileName,
        storage_key: storageKey || null,
        hint_text: hintText,
      })
    );
  }

  registerOtrDocument(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/otr/documents', payload));
  }

  deleteOtrDocument(id: string): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/otr/documents/${id}`));
  }

  deletePendingOtrDocument(storageKey: string): Promise<any> {
    return firstValueFrom(
      this.http.delete('/api/v1/otr/documents/pending', { params: { storage_key: storageKey } })
    );
  }

  saveMyOtr(payload: any): Promise<any> {
    return firstValueFrom(this.http.put('/api/v1/otr/me', payload));
  }

  validatePreviewWithAi(payload: {
    form_data: any;
    course_id: number | null;
    stream_id: number | null;
    subject_ids: number[];
    doc_count: number;
  }): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/otr/validate-with-ai', payload));
  }

  async validatePreviewWithAiStream(
    payload: {
      form_data: any;
      course_id: number | null;
      stream_id: number | null;
      subject_ids: number[];
      doc_count: number;
    },
    token: string | null,
    onProgress: (progress: { stage: string; message: string }) => void
  ): Promise<any> {
    const response = await fetch(resolveApiUrl('/api/v1/otr/validate-with-ai/stream'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token || ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errorBody: { detail?: string } = await response.json().catch(() => ({}));
      if (response.status === 404 && (!errorBody.detail || errorBody.detail === 'Not Found')) {
        onProgress({ stage: 'validation', message: 'Using the available validation endpoint.' });
        return this.validatePreviewWithAi(payload);
      }
      throw new Error(errorBody.detail || `AI validation failed (${response.status}).`);
    }
    if (!response.body) {
      throw new Error('AI validation progress stream is unavailable.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let result: any = null;
    const handleEvent = (block: string): void => {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('\n');
      if (!data) return;

      const event = JSON.parse(data);
      if (event.type === 'progress') {
        onProgress({ stage: event.stage, message: event.message });
      } else if (event.type === 'result') {
        result = event.result;
      } else if (event.type === 'error') {
        throw new Error(event.detail || 'AI validation could not complete.');
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() || '';
        for (const block of blocks) handleEvent(block);
        if (done) break;
      }
      if (buffer.trim()) handleEvent(buffer);
    } finally {
      reader.releaseLock();
    }

    if (!result) {
      throw new Error('AI validation stream ended before returning a result.');
    }
    return result;
  }

  getMyDraft(): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/otr/draft'));
  }

  saveMyDraft(payload: any): Promise<any> {
    return firstValueFrom(this.http.put('/api/v1/otr/draft', payload));
  }

  clearMyDraft(): Promise<any> {
    return firstValueFrom(this.http.delete('/api/v1/otr/draft'));
  }

  // Applications & Fee Engine
  calculateFee(
    courseId: number,
    genderId: number,
    subjectIds: number[],
    domicileType: string = 'OUT_OF_RAJASTHAN',
    streamId: number | null = null
  ): Promise<FeeBreakdown> {
    return firstValueFrom(
      this.http.post<FeeBreakdown>('/api/v1/applications/calculate-fee', {
        course_id: courseId,
        gender_id: genderId,
        subject_ids: subjectIds,
        domicile_type: domicileType,
        stream_id: streamId,
      })
    );
  }

  submitApplication(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/applications', payload));
  }

  getApplicationCaptcha(): Promise<{ captcha_id: string; question: string }> {
    return firstValueFrom(
      this.http.post<{ captcha_id: string; question: string }>('/api/v1/applications/captcha', {})
    );
  }

  getMyApplications(): Promise<any[]> {
    return firstValueFrom(this.http.get<any[]>('/api/v1/applications/me'));
  }

  // Operator
  getOperatorApplications(params: Record<string, string | number> = {}): Promise<any> {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== '' && v !== null && v !== undefined) {
        clean[k] = String(v);
      }
    }
    return firstValueFrom(this.http.get<any>('/api/v1/operator/applications', { params: clean }));
  }

  getOperatorApplicationDetail(appId: string): Promise<any> {
    return firstValueFrom(this.http.get(`/api/v1/operator/applications/${appId}`));
  }

  decideOperatorApplication(appId: string, decision: 'APPROVED' | 'REJECTED', remarks: string): Promise<any> {
    return firstValueFrom(
      this.http.post(`/api/v1/operator/applications/${appId}/decision`, { decision, remarks })
    );
  }

  aiInspectOperatorApplication(appId: string): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/operator/applications/${appId}/ai-inspect`, {}));
  }

  // Admin
  getAiModels(): Promise<any[]> {
    return firstValueFrom(this.http.get<any[]>('/api/v1/admin/ai-models'));
  }

  saveAiModel(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/ai-models', payload));
  }

  updateAiModel(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/ai-models/${id}`, payload));
  }

  deleteAiModel(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/ai-models/${id}`));
  }

  restoreAiModel(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/ai-models/${id}/restore`, {}));
  }

  pingAiModel(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/ai-models/${id}/ping`, {}));
  }

  getAdminOllamaModels(): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/admin/ollama/models'));
  }

  getAdminAiFlows(): Promise<any[]> {
    return firstValueFrom(this.http.get<any[]>('/api/v1/admin/ai-flows'));
  }

  updateAdminAiFlow(flowKey: string, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/ai-flows/${encodeURIComponent(flowKey)}`, payload));
  }

  aiInspectAdminApplication(appId: string): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/applications/${appId}/ai-inspect`, {}));
  }

  decideAdminApplication(appId: string, decision: 'APPROVED' | 'REJECTED', remarks: string): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/applications/${appId}/decision`, { decision, remarks }));
  }

  registerStudentByAdmin(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/students/register', payload));
  }

  getAdminRules(includeDeleted = true): Promise<any[]> {
    return firstValueFrom(this.http.get<any[]>(`/api/v1/admin/rules?include_deleted=${includeDeleted}`));
  }

  previewAdminRulePrompt(ruleCode: string, prompt: string): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/rules/prompt-preview', { rule_code: ruleCode, prompt }));
  }

  createAdminRule(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/rules', payload));
  }

  updateAdminRule(ruleId: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/rules/${ruleId}`, payload));
  }

  deleteAdminRule(ruleId: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/rules/${ruleId}`));
  }

  restoreAdminRule(ruleId: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/rules/${ruleId}/restore`, {}));
  }

  getJanAadhaarConfig(): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/admin/jan-aadhaar'));
  }

  updateJanAadhaarConfig(payload: any): Promise<any> {
    return firstValueFrom(this.http.put('/api/v1/admin/jan-aadhaar', payload));
  }

  resetJanAadhaarConfig(): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/jan-aadhaar/reset', {}));
  }

  testJanAadhaar(janId: string): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/jan-aadhaar/test', {}, { params: { jan_aadhaar_id: janId } }));
  }

  testAdminJanAadhaarSendOtp(janId: string, memberId?: number | null): Promise<any> {
    const params: Record<string, string> = { jan_aadhaar_id: janId };
    if (memberId) params['member_id'] = String(memberId);
    return firstValueFrom(this.http.post('/api/v1/admin/jan-aadhaar/test-send-otp', {}, { params }));
  }

  testAdminJanAadhaarVerifyOtp(janId: string, otp: string, memberId?: number | null): Promise<any> {
    const params: Record<string, string> = { jan_aadhaar_id: janId, otp };
    if (memberId) params['member_id'] = String(memberId);
    return firstValueFrom(this.http.post('/api/v1/admin/jan-aadhaar/test-verify-otp', {}, { params }));
  }

  getRedisConfig(): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/admin/redis'));
  }

  updateRedisConfig(payload: any): Promise<any> {
    return firstValueFrom(this.http.put('/api/v1/admin/redis', payload));
  }

  testRedisConfig(payload?: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/redis/test', payload || {}));
  }

  resetRedisConfig(): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/redis/reset', {}));
  }

  getRedisKeys(pattern = '*', limit = 100): Promise<any> {
    return firstValueFrom(
      this.http.get('/api/v1/admin/redis/keys', { params: { pattern, limit: String(limit) } })
    );
  }

  deleteRedisKey(key: string): Promise<any> {
    return firstValueFrom(this.http.delete('/api/v1/admin/redis/keys', { params: { key } }));
  }

  flushRedisKeys(pattern = '*'): Promise<any> {
    return firstValueFrom(this.http.delete('/api/v1/admin/redis/keys', { params: { pattern } }));
  }

  getMonitoringMetrics(includeDeleted = false): Promise<any> {
    return firstValueFrom(
      this.http.get('/api/v1/admin/monitoring/metrics', { params: { include_deleted: String(includeDeleted) } })
    );
  }

  getAdminAiCosts(params: Record<string, string | number | boolean> = {}): Promise<any> {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== '' && v !== null && v !== undefined) {
        clean[k] = String(v);
      }
    }
    return firstValueFrom(this.http.get('/api/v1/admin/monitoring/ai-costs', { params: clean }));
  }

  deleteAuditEvent(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/audit-events/${id}`));
  }

  restoreAuditEvent(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/audit-events/${id}/restore`, {}));
  }

  getFlowEntities(includeDeleted = true): Promise<any> {
    return firstValueFrom(
      this.http.get('/api/v1/admin/flows/entities', { params: { include_deleted: String(includeDeleted) } })
    );
  }

  inspectFlow(entityType: string, entityId: string, includeDeleted = true): Promise<any> {
    return firstValueFrom(
      this.http.get(`/api/v1/admin/flows/${entityType}/${entityId}`, { params: { include_deleted: String(includeDeleted) } })
    );
  }

  addFlowNote(entityType: string, entityId: string, note: string): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/flows/${entityType}/${entityId}/note`, { note }));
  }

  getAdminApplications(params: Record<string, string | number | boolean> = {}): Promise<any> {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== '' && v !== null && v !== undefined) clean[k] = String(v);
    }
    return firstValueFrom(this.http.get<any>('/api/v1/admin/applications', { params: clean }));
  }

  getAdminApplicationDetail(appId: string): Promise<any> {
    return firstValueFrom(this.http.get<any>(`/api/v1/admin/applications/${appId}`));
  }

  decideApplicationAdmin(appId: string, decision: 'APPROVED' | 'REJECTED', remarks = ''): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/applications/${appId}/decision`, { decision, remarks }));
  }

  editAndResubmitAdminApplication(appId: string, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/applications/${appId}/edit-and-resubmit`, payload));
  }

  deleteApplicationAdmin(appId: string): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/applications/${appId}`));
  }

  restoreApplicationAdmin(appId: string): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/applications/${appId}/restore`, {}));
  }

  getAllStudentOtrs(params: Record<string, string | number | boolean> = {}): Promise<any> {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== '' && v !== null && v !== undefined) clean[k] = String(v);
    }
    return firstValueFrom(this.http.get<any>('/api/v1/admin/students/otr', { params: clean }));
  }

  updateStudentOtrAdmin(profileId: string, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/students/otr/${profileId}`, payload));
  }

  deleteStudentOtrAdmin(profileId: string): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/students/otr/${profileId}`));
  }

  restoreStudentOtrAdmin(profileId: string): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/students/otr/${profileId}/restore`, {}));
  }

  getAllMastersAdmin(includeDeleted = true): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/admin/masters/all', { params: { include_deleted: String(includeDeleted) } }));
  }

  createCourse(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/masters/courses', payload));
  }

  updateCourse(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/masters/courses/${id}`, payload));
  }

  deleteCourse(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/masters/courses/${id}`));
  }

  restoreCourse(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/masters/courses/${id}/restore`, {}));
  }

  createSubject(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/masters/subjects', payload));
  }

  updateSubject(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/masters/subjects/${id}`, payload));
  }

  deleteSubject(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/masters/subjects/${id}`));
  }

  restoreSubject(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/masters/subjects/${id}/restore`, {}));
  }

  createStream(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/masters/streams', payload));
  }

  updateStream(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/masters/streams/${id}`, payload));
  }

  deleteStream(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/masters/streams/${id}`));
  }

  restoreStream(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/masters/streams/${id}/restore`, {}));
  }

  getAdminDocRequirements(includeDeleted = true): Promise<any> {
    return firstValueFrom(
      this.http.get('/api/v1/admin/masters/document-requirements', { params: { include_deleted: String(includeDeleted) } })
    );
  }

  createAdminDocRequirement(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/masters/document-requirements', payload));
  }

  updateAdminDocRequirement(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/masters/document-requirements/${id}`, payload));
  }

  deleteAdminDocRequirement(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/masters/document-requirements/${id}`));
  }

  restoreAdminDocRequirement(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/masters/document-requirements/${id}/restore`, {}));
  }

  createGender(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/masters/genders', payload));
  }

  updateGender(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/masters/genders/${id}`, payload));
  }

  deleteGender(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/masters/genders/${id}`));
  }

  restoreGender(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/masters/genders/${id}/restore`, {}));
  }

  upsertSchedule(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/masters/schedules', payload));
  }

  updateSchedule(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/masters/schedules/${id}`, payload));
  }

  deleteSchedule(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/masters/schedules/${id}`));
  }

  restoreSchedule(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/masters/schedules/${id}/restore`, {}));
  }

  addRajasthanDistrict(code: string, name: string): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/masters/rajasthan-districts', { code, name }));
  }

  updateRajasthanDistrict(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/masters/rajasthan-districts/${id}`, payload));
  }

  deleteRajasthanDistrict(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/masters/rajasthan-districts/${id}`));
  }

  restoreRajasthanDistrict(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/masters/rajasthan-districts/${id}/restore`, {}));
  }

  getSeoList(): Promise<any[]> {
    return firstValueFrom(this.http.get<any[]>('/api/v1/admin/seo'));
  }

  saveSeo(payload: any): Promise<any> {
    return firstValueFrom(this.http.put('/api/v1/admin/seo', payload));
  }

  deleteSeo(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/seo/${id}`));
  }

  restoreSeo(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/seo/${id}/restore`, {}));
  }

  // Public Demo Accounts
  getPublicDemoAccounts(): Promise<{ portal_mode: string; show_demo_accounts: boolean; accounts: any[] }> {
    return firstValueFrom(
      this.http.get<{ portal_mode: string; show_demo_accounts: boolean; accounts: any[] }>('/api/v1/auth/demo-accounts')
    );
  }

  // Admin Branding (Logo, Favicon & Demo/Real Mode)
  getAdminBranding(): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/admin/branding'));
  }

  updateAdminBranding(payload: any): Promise<any> {
    return firstValueFrom(this.http.put('/api/v1/admin/branding', payload));
  }

  resetAdminBranding(): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/branding/reset', {}));
  }

  getAiPhotoPolicy(): Promise<any> {
    return firstValueFrom(this.http.get('/api/v1/admin/ai-photo-policy'));
  }

  updateAiPhotoPolicy(payload: { ai_photo_check_enabled: boolean; ai_photo_strict_block: boolean; ai_photo_provider: string }): Promise<any> {
    return firstValueFrom(this.http.put('/api/v1/admin/ai-photo-policy', payload));
  }

  // Admin Demo Accounts CRUD
  getAdminDemoAccounts(): Promise<any[]> {
    return firstValueFrom(this.http.get<any[]>('/api/v1/admin/demo-accounts'));
  }

  createAdminDemoAccount(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/demo-accounts', payload));
  }

  updateAdminDemoAccount(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/demo-accounts/${id}`, payload));
  }

  deleteAdminDemoAccount(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/demo-accounts/${id}`));
  }

  restoreAdminDemoAccount(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/demo-accounts/${id}/restore`, {}));
  }

  // Admin Real Users CRUD + Soft Delete
  getAdminUsers(params: Record<string, string | number | boolean> = {}): Promise<any> {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== '' && v !== null && v !== undefined) clean[k] = String(v);
    }
    return firstValueFrom(this.http.get<any>('/api/v1/admin/users', { params: clean }));
  }

  createAdminUser(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/users', payload));
  }

  updateAdminUser(userId: string, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/users/${userId}`, payload));
  }

  deleteAdminUser(userId: string): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/users/${userId}`));
  }

  restoreAdminUser(userId: string): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/users/${userId}/restore`, {}));
  }

  // Public & Admin Notifications
  getPublicNotifications(params: Record<string, string | number> = {}): Promise<any> {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== '' && v !== null && v !== undefined) clean[k] = String(v);
    }
    return firstValueFrom(this.http.get<any>('/api/v1/masters/notifications', { params: clean }));
  }

  getAdminNotifications(): Promise<any[]> {
    return firstValueFrom(this.http.get<any[]>('/api/v1/admin/notifications'));
  }

  createAdminNotification(payload: any): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/notifications', payload));
  }

  updateAdminNotification(id: number, payload: any): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/notifications/${id}`, payload));
  }

  deleteAdminNotification(id: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/notifications/${id}`));
  }

  restoreAdminNotification(id: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/notifications/${id}/restore`, {}));
  }

  // RBAC: Roles & Action-Level Permissions
  getRbacMatrix(includeDeleted = true): Promise<any> {
    return firstValueFrom(this.http.get<any>(`/api/v1/admin/rbac/matrix?include_deleted=${includeDeleted}`));
  }

  createRbacRole(payload: { code?: string; label: string; description?: string; is_active?: boolean }): Promise<any> {
    return firstValueFrom(this.http.post('/api/v1/admin/rbac/roles', payload));
  }

  updateRbacRole(roleId: number, payload: { label: string; description?: string; is_active?: boolean }): Promise<any> {
    return firstValueFrom(this.http.put(`/api/v1/admin/rbac/roles/${roleId}`, payload));
  }

  deleteRbacRole(roleId: number): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/admin/rbac/roles/${roleId}`));
  }

  restoreRbacRole(roleId: number): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/admin/rbac/roles/${roleId}/restore`, {}));
  }

  updateRolePermissions(roleCode: string, grantedPermissions: string[]): Promise<any> {
    return firstValueFrom(
      this.http.put(`/api/v1/admin/rbac/roles/${encodeURIComponent(roleCode)}/permissions`, {
        granted_permissions: grantedPermissions,
      })
    );
  }

  // SLM, LLM, Agentic RAG & Vectors
  askRag(payload: {
    query: string;
    model_tier?: 'AUTO' | 'SLM' | 'LLM';
    top_k?: number;
    student_id?: string;
    dob?: string;
    history?: { role: string; content: string }[];
  }): Promise<any> {
    return firstValueFrom(this.http.post<any>('/api/v1/rag/ask', payload));
  }

  applyWithAiAssist(payload: {
    query: string;
    selected_course_id?: number | null;
    selected_stream_id?: number | null;
    selected_subject_ids?: number[];
    consent_checked?: boolean;
    history?: { role: string; content: string }[];
  }): Promise<any> {
    return firstValueFrom(this.http.post<any>('/api/v1/rag/apply-assist', payload));
  }

  getRagVectors(params: Record<string, string | number | boolean> = {}): Promise<any> {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== '' && v !== null && v !== undefined) clean[k] = String(v);
    }
    return firstValueFrom(this.http.get<any>('/api/v1/rag/vectors', { params: clean }));
  }

  ingestRagVector(payload: { source_type: string; source_id?: string; title: string; content: string }): Promise<any> {
    return firstValueFrom(this.http.post<any>('/api/v1/rag/ingest', payload));
  }

  deleteRagVector(chunkId: string): Promise<any> {
    return firstValueFrom(this.http.delete(`/api/v1/rag/vectors/${chunkId}`));
  }

  restoreRagVector(chunkId: string): Promise<any> {
    return firstValueFrom(this.http.post(`/api/v1/rag/vectors/${chunkId}/restore`, {}));
  }
}
