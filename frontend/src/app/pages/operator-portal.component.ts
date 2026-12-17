import { Component, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActionIconComponent } from '../core/action-icon.component';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { MastersBootstrap } from '../core/models';
import { PaginationBarComponent } from '../core/pagination-bar.component';
import { SkeletonLoaderComponent } from '../core/skeleton-loader.component';
import { exportRowsToCsv } from '../core/table-utils';
import { ToastService } from '../core/toast.service';

@Component({
  selector: 'app-operator-portal',
  standalone: true,
  imports: [CommonModule, FormsModule, PaginationBarComponent, ActionIconComponent, SkeletonLoaderComponent],
  template: `
    <div class="space-y-6">
      <!-- Top Filter Bar -->
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div class="flex flex-wrap justify-between items-center gap-3">
          <div>
            <span class="text-xs font-bold uppercase tracking-wider text-amber-600">Operator Verification Desk</span>
            <h2 class="text-xl font-bold text-slate-900">Student Application Listing &amp; Enrollment Issuance</h2>
          </div>
          <div class="flex gap-2 text-xs">
            <button
              type="button"
              (click)="resetFilters()"
              class="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold cursor-pointer"
            >
              Reset Filters
            </button>
            <button
              type="button"
              (click)="exportCsv()"
              class="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
            >
              Export CSV
            </button>
          </div>
        </div>

        <div class="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <input
            [(ngModel)]="searchQuery"
            (ngModelChange)="onFilterChange()"
            placeholder="Search name / App No / OTR / ENR..."
            class="px-3 py-2 border border-slate-300 rounded-lg"
          />
          <select [(ngModel)]="statusFilter" (ngModelChange)="onFilterChange()" class="px-3 py-2 border border-slate-300 rounded-lg bg-white">
            <option value="">All Statuses</option>
            <option value="UNDER_REVIEW">Under Review</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="DRAFT">Draft</option>
          </select>
          <select [(ngModel)]="courseFilter" (ngModelChange)="onFilterChange()" class="px-3 py-2 border border-slate-300 rounded-lg bg-white">
            <option value="">All Courses</option>
            @for (c of masters()?.courses ?? []; track c.id) {
              <option [value]="c.id">{{ c.name }} ({{ c.code }})</option>
            }
          </select>
          <select [(ngModel)]="streamFilter" (ngModelChange)="onFilterChange()" class="px-3 py-2 border border-slate-300 rounded-lg bg-white">
            <option value="">All Streams</option>
            @for (st of masters()?.streams ?? []; track st.id) {
              <option [value]="st.id">{{ st.code }} - {{ st.label }}</option>
            }
          </select>
          <select [(ngModel)]="domicileFilter" (ngModelChange)="onFilterChange()" class="px-3 py-2 border border-slate-300 rounded-lg bg-white">
            <option value="">All Domiciles</option>
            <option value="RAJASTHAN">Rajasthan</option>
            <option value="OUT_OF_RAJASTHAN">Out of Rajasthan</option>
          </select>
        </div>
      </div>

      <div class="grid lg:grid-cols-3 gap-6">
        <!-- Student Applications Table -->
        <div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col justify-between">
          <div class="overflow-x-auto">
            @if (loadingApplications()) {
              <app-skeleton-loader variant="table" [rows]="5" />
            } @else {
            <table class="w-full text-left text-xs">
              <thead class="bg-slate-100 text-slate-700 uppercase">
                <tr>
                  <th (click)="toggleSort('full_name')" class="p-2.5 cursor-pointer hover:text-indigo-700 select-none">
                    Student / OTR {{ sortIcon('full_name') }}
                  </th>
                  <th (click)="toggleSort('course_code')" class="p-2.5 cursor-pointer hover:text-indigo-700 select-none">
                    Course / Stream {{ sortIcon('course_code') }}
                  </th>
                  <th (click)="toggleSort('domicile_type')" class="p-2.5 cursor-pointer hover:text-indigo-700 select-none">
                    Domicile {{ sortIcon('domicile_type') }}
                  </th>
                  <th (click)="toggleSort('total_fee')" class="p-2.5 cursor-pointer hover:text-indigo-700 select-none">
                    Fee {{ sortIcon('total_fee') }}
                  </th>
                  <th (click)="toggleSort('status')" class="p-2.5 cursor-pointer hover:text-indigo-700 select-none">
                    Status {{ sortIcon('status') }}
                  </th>
                  <th class="p-2.5">Action</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200">
                @for (item of applications(); track item.id) {
                  <tr class="hover:bg-slate-50">
                    <td class="p-2.5">
                      <div class="font-bold text-slate-900">{{ item.full_name }}</div>
                      <div class="font-mono text-[11px] text-slate-500">{{ item.application_no }} | {{ item.otr_number }}</div>
                      <span class="inline-flex mt-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[9px]">{{ item.submission_mode === 'AI' ? 'APPLY WITH AI' : 'APPLY SELF' }}</span>
                    </td>
                    <td class="p-2.5">{{ item.course_code }} ({{ item.stream_code }})</td>
                    <td class="p-2.5">{{ item.domicile_type }}</td>
                    <td class="p-2.5">&#8377;{{ item.total_fee }}</td>
                    <td class="p-2.5">
                      <span
                        class="px-2 py-0.5 rounded-full font-bold text-[10px]"
                        [class]="item.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : item.status === 'REJECTED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'"
                      >
                        {{ item.status }}
                      </span>
                      @if (item.enrollment_no) {
                        <div class="font-mono text-[10px] text-indigo-700 font-bold mt-0.5">{{ item.enrollment_no }}</div>
                      }
                    </td>
                    <td class="p-2.5">
                      <app-action-icon kind="view" tooltip="View &amp; Inspect Application" (pressed)="inspect(item.id)" />
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="6" class="p-6 text-center text-slate-400">No applications match your filters.</td>
                  </tr>
                }
              </tbody>
            </table>
            }
          </div>

          <app-pagination-bar
            [total]="total()"
            [page]="page()"
            [pageSize]="pageSize()"
            [totalPages]="totalPages()"
            (pageChange)="page.set($event); loadApplications()"
            (pageSizeChange)="pageSize.set($event); page.set(1); loadApplications()"
          />
        </div>

        <!-- Detail Inspector & Approval Panel -->
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          @if (detailLoading()) {
            <app-skeleton-loader variant="card" />
          } @else if (selectedDetail(); as d) {
            <div class="flex items-center gap-3">
              <img [src]="d.profile.photo_url" alt="Student Photo" class="w-16 h-16 rounded-xl object-cover border border-slate-300" />
              <div>
                <h3 class="font-bold text-slate-900">{{ d.profile.full_name }}</h3>
                <div class="text-xs text-slate-500">{{ d.profile.otr_number }} | {{ d.profile.gender }}</div>
                <div class="text-xs font-mono text-indigo-700">{{ d.application.application_no }}</div>
                <div class="text-[11px] font-bold text-slate-600">{{ d.application.submission_mode === 'AI' ? 'Apply with AI' : 'Apply self' }}</div>
              </div>
            </div>

            <div class="text-xs space-y-1.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div><strong>Course/Stream:</strong> {{ d.application.course.name }} ({{ d.application.stream.code }})</div>
              <div><strong>Domicile:</strong> {{ d.profile.domicile_type }} ({{ d.profile.jan_aadhaar_sync_mode || d.profile.id_doc_type }})</div>
              <div><strong>Address:</strong> {{ d.profile.address }}</div>
              <div><strong>Bank:</strong> {{ d.profile.bank_summary }}</div>
              <div><strong>Fee:</strong> &#8377;{{ d.application.total_fee }} {{ d.application.is_fee_exempt ? '(Exempt)' : '' }}
                @if (d.application.late_fee > 0) {
                  <span class="ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">Includes Late Fee &#8377;{{ d.application.late_fee }}</span>
                }
              </div>
            </div>

            <div>
              <div class="text-xs font-bold uppercase text-slate-600 mb-1">Subjects</div>
              <div class="flex flex-wrap gap-1.5">
                @for (s of d.subjects; track s.code) {
                  <span class="px-2 py-1 rounded bg-slate-100 text-[11px] font-medium">
                    {{ s.name }} ({{ s.applied_type }} - &#8377;{{ s.fee_charged }})
                  </span>
                }
              </div>
            </div>

            <div>
              <div class="text-xs font-bold uppercase text-slate-600 mb-1">Documents Tab Previews</div>
              <div class="space-y-1.5">
                @for (doc of d.documents; track doc.id) {
                  <div class="flex items-center justify-between gap-2 text-xs">
                    <span class="truncate text-slate-700"><strong>{{ doc.doc_category }}</strong> — {{ doc.file_name }}</span>
                    <button type="button" (click)="openDocumentPreview(doc)" title="View Document" class="cursor-pointer">
                      <app-action-icon kind="view" tooltip="View Document" />
                    </button>
                  </div>
                }
              </div>
            </div>

            <div class="pt-3 border-t border-slate-200 space-y-3">
              <div class="p-3 rounded-xl bg-indigo-50 border border-indigo-200 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-bold text-indigo-900">AI Verification &amp; Inspection Assistant</span>
                  <button
                    type="button"
                    (click)="runOperatorAiInspect()"
                    [disabled]="ragBusy()"
                    class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    {{ ragBusy() ? 'Inspecting...' : 'Validate / Inspect with AI' }}
                  </button>
                </div>
                @if (operatorRagResult(); as r) {
                  <div class="text-xs text-slate-800 space-y-2 bg-white p-3 rounded-lg border border-indigo-100">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span
                        class="px-2 py-0.5 rounded-full font-extrabold text-[10px]"
                        [class]="r.status === 'PASS' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'"
                      >
                        {{ r.status === 'PASS' ? 'All Checks Passed' : 'Needs Review' }} ({{ r.passed_count }}/{{ r.total_count }})
                      </span>
                      <span class="text-[11px] text-slate-500">{{ r.latency_ms }}ms</span>
                    </div>
                    <div class="flex flex-wrap gap-1">
                      @for (c of r.checks || []; track c.code) {
                        <span
                          class="px-2 py-0.5 rounded text-[10px] font-semibold border"
                          [class]="c.passed ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'"
                        >
                          {{ c.passed ? '✓' : '✕' }} {{ c.label }}
                        </span>
                      }
                    </div>
                    <pre class="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-slate-700">{{ r.ai_summary }}</pre>
                    @if (r.suggested_remarks) {
                      <div class="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2">
                        <span class="text-[11px] text-slate-600 truncate"><strong>Suggested:</strong> {{ r.suggested_remarks }}</span>
                        <button
                          type="button"
                          (click)="remarks = r.suggested_remarks"
                          class="px-2 py-1 rounded bg-slate-900 text-white text-[10px] font-bold shrink-0 cursor-pointer"
                        >
                          Use Remarks
                        </button>
                      </div>
                    }
                  </div>
                }
              </div>

              <textarea
                [(ngModel)]="remarks"
                rows="2"
                placeholder="Verification remarks (required for rejection)..."
                class="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
              ></textarea>
              <div class="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  (click)="submitDecision('APPROVED')"
                  [disabled]="!auth.hasPermission('operator:approve')"
                  class="py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
                >
                  Approve &amp; Issue Enrollment
                </button>
                <button
                  type="button"
                  (click)="submitDecision('REJECTED')"
                  [disabled]="!auth.hasPermission('operator:reject')"
                  class="py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
                >
                  Reject Application
                </button>
              </div>
            </div>
          } @else {
            <div class="text-xs text-slate-400 text-center py-12">
              Select any student application from the list to inspect KYC evidence, Documents, and approve or reject.
            </div>
          }
        </div>
      </div>
    </div>
    @if (documentPreview(); as preview) {
      <div class="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 p-4" (click)="closeDocumentPreview()">
        <section
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="'Document preview: ' + preview.doc.file_name"
          class="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl"
          (click)="$event.stopPropagation()"
        >
          <header class="flex items-center justify-between gap-3 bg-slate-900 px-4 py-3 text-white">
            <div class="min-w-0">
              <div class="text-[10px] font-bold uppercase tracking-wider text-amber-300">{{ preview.doc.doc_category }}</div>
              <h3 class="truncate text-sm font-bold">{{ preview.doc.file_name }}</h3>
            </div>
            <button type="button" (click)="closeDocumentPreview()" class="rounded-lg bg-slate-700 px-3 py-1.5 text-xs font-bold cursor-pointer">
              Close
            </button>
          </header>
          <div class="relative min-h-0 flex-1 bg-slate-100">
            @if (documentPreviewLoading()) {
              <div class="absolute inset-4 z-10 rounded-xl bg-white p-4">
                <app-skeleton-loader variant="card" />
              </div>
            }
            @if (documentPreviewError()) {
              <div class="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-rose-800">
                <p>{{ documentPreviewError() }}</p>
                <a [href]="preview.doc.presigned_url" download class="rounded-lg bg-indigo-600 px-4 py-2 font-bold text-white">Download document</a>
              </div>
            } @else if (preview.doc.mime_type?.startsWith('image/')) {
              <img
                [src]="preview.doc.presigned_url"
                [alt]="preview.doc.file_name"
                (load)="documentPreviewLoading.set(false)"
                (error)="onDocumentPreviewError()"
                class="h-full w-full object-contain p-4"
              />
            } @else if (preview.doc.mime_type === 'application/pdf') {
              <iframe
                [src]="preview.safeUrl"
                [title]="preview.doc.file_name"
                (load)="documentPreviewLoading.set(false)"
                class="h-full w-full border-0"
              ></iframe>
            } @else {
              <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-sm text-slate-700">
                <p>Inline preview is unavailable for this file type.</p>
                <a [href]="preview.doc.presigned_url" download class="rounded-lg bg-indigo-600 px-4 py-2 font-bold text-white">Download document</a>
              </div>
            }
          </div>
        </section>
      </div>
    }
  `,
})
export class OperatorPortalComponent implements OnInit {
  private api = inject(ApiService);
  private sanitizer = inject(DomSanitizer);
  protected auth = inject(AuthService);
  private toast = inject(ToastService);

  constructor() {
    effect(() => {
      const msg = this.toastMsg();
      if (msg) {
        const isErr = /fail|error|invalid|unable|required/i.test(msg);
        untracked(() => (isErr ? this.toast.error(msg, 'Operator Desk') : this.toast.success(msg, 'Operator Desk')));
        queueMicrotask(() => this.toastMsg.set(''));
      }
    });
  }

  masters = signal<MastersBootstrap | null>(null);
  applications = signal<any[]>([]);
  loadingApplications = signal(true);
  detailLoading = signal(false);
  total = signal(0);
  page = signal(1);
  pageSize = signal(10);
  totalPages = signal(1);

  selectedDetail = signal<any | null>(null);
  documentPreview = signal<{ doc: any; safeUrl: SafeResourceUrl } | null>(null);
  documentPreviewLoading = signal(false);
  documentPreviewError = signal('');
  toastMsg = signal('');
  ragBusy = signal(false);
  operatorRagResult = signal<any | null>(null);
  searchQuery = '';
  statusFilter = '';
  courseFilter = '';
  streamFilter = '';
  domicileFilter = '';
  sortBy = 'submitted_at';
  sortDir: 'asc' | 'desc' = 'desc';
  remarks = '';

  async ngOnInit(): Promise<void> {
    this.masters.set(await this.api.getMastersBootstrap());
    await this.loadApplications();
  }

  onFilterChange(): void {
    this.page.set(1);
    this.loadApplications();
  }

  resetFilters(): void {
    this.searchQuery = '';
    this.statusFilter = '';
    this.courseFilter = '';
    this.streamFilter = '';
    this.domicileFilter = '';
    this.sortBy = 'submitted_at';
    this.sortDir = 'desc';
    this.page.set(1);
    this.loadApplications();
  }

  toggleSort(col: string): void {
    if (this.sortBy === col) {
      this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortBy = col;
      this.sortDir = 'asc';
    }
    this.loadApplications();
  }

  sortIcon(col: string): string {
    if (this.sortBy !== col) return '↕';
    return this.sortDir === 'asc' ? '↑' : '↓';
  }

  async loadApplications(): Promise<void> {
    this.loadingApplications.set(true);
    try {
      const res = await this.api.getOperatorApplications({
        search: this.searchQuery,
        status_filter: this.statusFilter,
        course_id: this.courseFilter,
        stream_id: this.streamFilter,
        domicile_type: this.domicileFilter,
        sort_by: this.sortBy,
        sort_dir: this.sortDir,
        page: this.page(),
        page_size: this.pageSize(),
      });
      this.applications.set(res.items || []);
      this.total.set(res.total || 0);
      this.page.set(res.page || 1);
      this.totalPages.set(res.total_pages || 1);
    } finally {
      this.loadingApplications.set(false);
    }
  }

  exportCsv(): void {
    exportRowsToCsv('operator_applications.csv', this.applications(), [
      'application_no',
      'otr_number',
      'full_name',
      'domicile_type',
      'course_code',
      'stream_code',
      'total_fee',
      'status',
      'enrollment_no',
    ]);
  }

  async inspect(appId: string): Promise<void> {
    this.detailLoading.set(true);
    try {
      this.selectedDetail.set(await this.api.getOperatorApplicationDetail(appId));
      this.operatorRagResult.set(null);
      this.remarks = '';
    } finally {
      this.detailLoading.set(false);
    }
  }

  openDocumentPreview(doc: any): void {
    if (!doc?.presigned_url) {
      this.toastMsg.set('A preview URL is not available for this document.');
      return;
    }
    this.documentPreviewError.set('');
    this.documentPreviewLoading.set(true);
    this.documentPreview.set({
      doc,
      safeUrl: this.sanitizer.bypassSecurityTrustResourceUrl(doc.presigned_url),
    });
  }

  closeDocumentPreview(): void {
    this.documentPreview.set(null);
    this.documentPreviewLoading.set(false);
    this.documentPreviewError.set('');
  }

  onDocumentPreviewError(): void {
    this.documentPreviewLoading.set(false);
    this.documentPreviewError.set('The document preview could not be loaded.');
  }

  async runOperatorAiInspect(): Promise<void> {
    const detail = this.selectedDetail();
    if (!detail) return;
    this.ragBusy.set(true);
    try {
      const res = await this.api.aiInspectOperatorApplication(detail.application.id);
      this.operatorRagResult.set(res);
    } catch (err: any) {
      this.toastMsg.set(err?.error?.detail || 'AI inspection failed');
    } finally {
      this.ragBusy.set(false);
    }
  }

  async submitDecision(decision: 'APPROVED' | 'REJECTED'): Promise<void> {
    const detail = this.selectedDetail();
    if (!detail) return;
    try {
      const res = await this.api.decideOperatorApplication(detail.application.id, decision, this.remarks);
      this.toastMsg.set(
        decision === 'APPROVED'
          ? `Approved! Enrollment Number issued: ${res.enrollment_no}`
          : `Application ${res.application_no} rejected.`
      );
      await this.loadApplications();
      await this.inspect(detail.application.id);
    } catch (err: any) {
      this.toastMsg.set(err?.error?.detail || 'Decision failed');
    }
  }
}
