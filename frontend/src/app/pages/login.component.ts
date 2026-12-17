import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { BrandingService } from '../core/branding.service';
import { MastersBootstrap } from '../core/models';
import { PaginationBarComponent } from '../core/pagination-bar.component';
import { ToastService } from '../core/toast.service';
import { VALIDATION_PATTERNS } from '../core/validators';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, PaginationBarComponent],
  host: { class: 'flex-1 min-h-0 flex flex-col' },
  template: `
    <div class="flex-1 min-h-0 flex flex-col gap-2.5 overflow-x-hidden lg:overflow-hidden">
      <!-- Top Pinned Highlights Bar -->
      @if (pinnedNotifications().length > 0) {
        <div class="bg-indigo-950 text-white rounded-xl py-1.5 px-4 shadow-sm flex items-center justify-between gap-3 shrink-0">
          <div class="flex items-center gap-2 text-xs min-w-0">
            <span class="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 font-extrabold text-[10px] uppercase shrink-0">
              Notice
            </span>
            <span class="font-bold truncate">{{ pinnedNotifications()[0].title }}</span>
            <span class="text-indigo-200 hidden xl:inline truncate">— {{ pinnedNotifications()[0].message }}</span>
          </div>
          <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400 text-emerald-200 text-[11px] font-bold shrink-0">
            Rajasthan Girls Fee: &#8377;0 (Free)
          </span>
        </div>
      }

      <!-- Main Landing Grid: Fits 100% inside Desktop Viewport without Scrolling -->
      <div class="flex-1 min-h-0 grid lg:grid-cols-12 gap-3.5 items-stretch">
        <!-- LEFT COLUMN (7 cols, or full 12 cols when authenticated): Tabbed Notifications & Form Schedules Card -->
        <div
          [class]="auth.isAuthenticated() ? 'lg:col-span-12' : 'lg:col-span-7'"
          class="bg-white rounded-2xl shadow-sm border-2 border-slate-200 p-3.5 flex flex-col gap-2.5 min-h-0 overflow-hidden"
        >
          <div class="flex flex-wrap justify-between items-center gap-2 shrink-0 border-b border-slate-100 pb-2">
            <div class="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                (click)="leftTab.set('notices')"
                [class]="leftTab() === 'notices' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'"
                class="px-3 py-1.5 rounded-lg font-bold cursor-pointer transition"
              >
                Notices &amp; Circulars ({{ notifTotal() }})
              </button>
              <button
                type="button"
                (click)="leftTab.set('dates')"
                [class]="leftTab() === 'dates' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'"
                class="px-3 py-1.5 rounded-lg font-bold cursor-pointer transition"
              >
                Live Form Dates ({{ filteredSchedules().length }})
              </button>
            </div>

            @if (leftTab() === 'notices') {
              <div class="flex flex-wrap items-center gap-1.5 text-xs">
                <input
                  [(ngModel)]="notifSearch"
                  (ngModelChange)="notifPage.set(1); loadNotifications()"
                  placeholder="Search notices..."
                  class="w-32 sm:w-40 px-2.5 py-1 border border-slate-300 rounded-lg"
                />
                <select
                  [(ngModel)]="notifCategory"
                  (ngModelChange)="notifPage.set(1); loadNotifications()"
                  class="px-2 py-1 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  <option value="">All</option>
                  <option value="URGENT">Urgent</option>
                  <option value="ADMISSION">Admission</option>
                  <option value="FEE_POLICY">Fee Free</option>
                  <option value="EXAM">Exam</option>
                  <option value="GENERAL">General</option>
                </select>
                @if (auth.isAuthenticated()) {
                  <button
                    type="button"
                    (click)="auth.navigateByRole(auth.role() || 'student')"
                    class="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer transition"
                  >
                    Back to My Portal &rarr;
                  </button>
                }
              </div>
            } @else {
              <div class="flex items-center gap-1.5 text-xs">
                <select
                  [ngModel]="scheduleStatusFilter()"
                  (ngModelChange)="scheduleStatusFilter.set($event)"
                  class="px-2.5 py-1 border border-slate-300 rounded-lg text-xs bg-white font-semibold"
                >
                  <option value="">All Windows</option>
                  <option value="open">Open Today</option>
                  <option value="closed">Closed / Upcoming</option>
                </select>
                @if (auth.isAuthenticated()) {
                  <button
                    type="button"
                    (click)="auth.navigateByRole(auth.role() || 'student')"
                    class="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer transition"
                  >
                    Back to My Portal &rarr;
                  </button>
                }
              </div>
            }
          </div>

          @if (leftTab() === 'notices') {
            <div class="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
              @for (n of notifications(); track n.id) {
                <div
                  class="p-3 rounded-xl border transition"
                  [class]="n.is_pinned ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50 border-slate-200'"
                >
                  <div class="flex items-center justify-between gap-2 mb-0.5">
                    <div class="flex flex-wrap items-center gap-1.5">
                      @if (n.is_pinned) {
                        <span class="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[9px] font-bold uppercase">Pinned</span>
                      }
                      @if (n.badge_text) {
                        <span
                          class="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase"
                          [class]="n.category === 'FEE_POLICY' ? 'bg-emerald-100 text-emerald-800' : n.category === 'URGENT' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'"
                        >
                          {{ n.badge_text }}
                        </span>
                      }
                      <span class="text-[10px] font-bold text-slate-500 uppercase">{{ n.category }}</span>
                    </div>
                    <span class="text-[10px] text-slate-400 shrink-0">{{ n.published_at | date:'mediumDate' }}</span>
                  </div>
                  <h3 class="text-xs sm:text-sm font-extrabold text-slate-900">{{ n.title }}</h3>
                  <p class="text-[11px] sm:text-xs text-slate-700 mt-0.5 leading-snug line-clamp-2">{{ n.message }}</p>
                </div>
              } @empty {
                <div class="p-6 text-center text-xs text-slate-400 border-2 border-dashed rounded-xl">
                  No notifications match your search.
                </div>
              }
            </div>

            <div class="shrink-0 pt-1 border-t border-slate-100">
              <app-pagination-bar
                [total]="notifTotal()"
                [page]="notifPage()"
                [pageSize]="notifPageSize()"
                [totalPages]="notifTotalPages()"
                (pageChange)="notifPage.set($event); loadNotifications()"
                (pageSizeChange)="notifPageSize.set($event); notifPage.set(1); loadNotifications()"
              />
            </div>
          } @else {
            <div class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-100 text-slate-700 uppercase sticky top-0">
                  <tr>
                    <th class="p-2">Class / Course</th>
                    <th class="p-2">Stream</th>
                    <th class="p-2">Start &rarr; End (Date &amp; Time)</th>
                    <th class="p-2">Status</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200">
                  @for (sch of filteredSchedules(); track sch.id) {
                    <tr>
                      <td class="p-2 font-bold text-slate-900">{{ courseName(sch.course_id) }}</td>
                      <td class="p-2 font-mono">{{ streamCode(sch.stream_id) }}</td>
                      <td class="p-2 text-[11px] text-slate-600">
                        {{ sch.open_date | date:'dd MMM, hh:mm a' }} &rarr; {{ sch.close_date | date:'dd MMM, hh:mm a' }}
                      </td>
                      <td class="p-2">
                        <span
                          class="px-2 py-0.5 rounded-full font-extrabold text-[10px]"
                          [class]="sch.is_currently_open ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'"
                        >
                          {{ sch.is_currently_open ? 'OPEN' : 'CLOSED' }}
                        </span>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>

        <!-- RIGHT COLUMN (5 cols, hidden when already signed in): Compact Login Panel + 2x2 Demo Quick-Fill Grid -->
        @if (!auth.isAuthenticated()) {
        <div class="lg:col-span-5 flex flex-col gap-2.5 min-h-0">
          <!-- Login / Register Card -->
          <div class="bg-white rounded-2xl shadow-sm border-2 border-indigo-100 p-4 space-y-2.5 shrink-0">
            <div class="flex justify-between items-center gap-2">
              <div>
                <h2 class="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">
                  {{ isRegisterMode() ? 'New Student Registration' : 'Login Panel (लॉगिन करें)' }}
                </h2>
                <p class="text-[11px] text-slate-500">
                  {{ isRegisterMode() ? 'Create your student account in 10 seconds' : 'Enter email & password or use SSO' }}
                </p>
              </div>
              <button
                type="button"
                (click)="isRegisterMode.set(!isRegisterMode()); errorMsg.set('')"
                class="px-2.5 py-1 rounded-lg bg-indigo-50 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 cursor-pointer shrink-0"
              >
                {{ isRegisterMode() ? 'Back to Login' : 'New Student? Register' }}
              </button>
            </div>

            @if (!auth.isAuthenticated()) {
              <button
                type="button"
                (click)="continueWithAiApplication()"
                class="w-full py-2 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-900 font-extrabold text-xs hover:bg-emerald-100 cursor-pointer"
              >
                {{ brandingSvc.branding().apply_ai_button_label || 'Apply with AI' }} · Login or register to continue
              </button>
            }

            <form (ngSubmit)="submitForm()" class="space-y-2">
              @if (isRegisterMode()) {
                <div>
                  <label class="block text-[11px] font-bold text-slate-800 mb-0.5">Full Name (पूरा नाम) *</label>
                  <input
                    [(ngModel)]="fullName"
                    name="fullName"
                    required
                    minlength="2"
                    maxlength="120"
                    placeholder="e.g., Aarav Sharma"
                    class="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-indigo-600"
                  />
                  @if (fullName.trim() && !VALIDATION_PATTERNS.personName.test(fullName.trim())) {
                    <p class="mt-0.5 text-[10px] font-semibold text-rose-600">Enter 2-120 valid letters.</p>
                  }
                </div>
              }

              <div class="grid sm:grid-cols-2 gap-2">
                <div>
                  <label class="block text-[11px] font-bold text-slate-800 mb-0.5">Email Address *</label>
                  <input
                    [(ngModel)]="email"
                    name="email"
                    type="email"
                    required
                    placeholder="Enter email"
                    class="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-indigo-600"
                  />
                  @if (email.trim() && !VALIDATION_PATTERNS.email.test(email.trim())) {
                    <p class="mt-0.5 text-[10px] font-semibold text-rose-600">Invalid email format.</p>
                  }
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-800 mb-0.5">Password *</label>
                  <input
                    [(ngModel)]="password"
                    name="password"
                    type="password"
                    required
                    placeholder="Enter password"
                    class="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs focus:outline-none focus:border-indigo-600"
                  />
                </div>
              </div>
              @if (isRegisterMode()) {
                <p class="text-[10px]" [class]="password && !VALIDATION_PATTERNS.strongPassword.test(password) ? 'text-rose-600 font-semibold' : 'text-slate-500'">
                  8+ chars with Uppercase, Lowercase &amp; Number (e.g., Student@123).
                </p>
              }

              <button
                type="submit"
                [disabled]="loading()"
                class="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm transition cursor-pointer disabled:opacity-60 shadow-sm"
              >
                {{ loading() ? 'Please wait...' : (isRegisterMode() ? 'Create My Account' : 'Sign In (लॉगिन करें)') }}
              </button>
            </form>

            <div class="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                (click)="loginWithSso('google', 'student')"
                class="py-1.5 px-2.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-[11px] font-bold text-slate-800 cursor-pointer"
              >
                Google SSO (Student)
              </button>
              <button
                type="button"
                (click)="loginWithSso('oidc_institutional', 'operator')"
                class="py-1.5 px-2.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-[11px] font-bold text-slate-800 cursor-pointer"
              >
                Staff SSO (Operator)
              </button>
            </div>
          </div>

          <!-- Admin-Managed Multi-Role Demo Accounts (Compact 2x2 Grid) OR 4-Step Guide -->
          <div class="bg-slate-900 text-white rounded-2xl p-3.5 shadow-sm flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
            @if (showDemoAccounts() && demoAccounts().length > 0) {
              <div class="flex items-center justify-between gap-2">
                <div>
                  <span class="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[9px] font-bold">
                    DEMO QUICK-FILL ACCOUNTS
                  </span>
                  <h3 class="text-xs sm:text-sm font-bold mt-1">Click Role to Auto-Fill Login</h3>
                </div>
              </div>

              <div class="grid grid-cols-2 gap-1.5 overflow-y-auto min-h-0">
                @for (acc of demoAccounts(); track acc.id) {
                  <button
                    type="button"
                    (click)="fillDemo(acc.email, acc.password)"
                    class="text-left p-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 transition cursor-pointer"
                  >
                    <div
                      class="font-bold text-[11px] leading-tight line-clamp-1"
                      [class]="acc.badge_color === 'emerald' ? 'text-emerald-300' : acc.badge_color === 'amber' ? 'text-amber-300' : acc.badge_color === 'rose' ? 'text-rose-300' : 'text-indigo-300'"
                    >
                      {{ acc.label }}
                    </div>
                    <div class="text-slate-400 font-mono text-[10px] mt-0.5 truncate">{{ acc.email }}</div>
                  </button>
                }
              </div>
            } @else {
              <div>
                <span class="px-2 py-0.5 rounded-full bg-emerald-400 text-slate-950 text-[9px] font-bold">
                  EASY 4-STEP STUDENT GUIDE
                </span>
                <h3 class="text-xs sm:text-sm font-bold mt-1">How to Fill Your 10th / 12th Form</h3>
              </div>
              <ol class="grid grid-cols-2 gap-1.5 text-[11px] text-slate-200">
                <li class="p-2 rounded-lg bg-slate-800 border border-slate-700"><strong class="text-amber-300">1.</strong> Login / Register</li>
                <li class="p-2 rounded-lg bg-slate-800 border border-slate-700"><strong class="text-amber-300">2.</strong> Upload Photo &amp; ID</li>
                <li class="p-2 rounded-lg bg-slate-800 border border-slate-700"><strong class="text-amber-300">3.</strong> Subjects (RJ Girls &#8377;0)</li>
                <li class="p-2 rounded-lg bg-slate-800 border border-slate-700"><strong class="text-amber-300">4.</strong> Submit &amp; PDF</li>
              </ol>
            }

            <p class="text-[10px] text-slate-400 pt-1 border-t border-slate-800 shrink-0">
              Owner: <strong class="text-white">AI Forward Software Engineer - Rohit Jain</strong>
            </p>
          </div>
        </div>
        }
      </div>
    </div>
  `,
})
export class LoginComponent implements OnInit {
  auth = inject(AuthService);
  private api = inject(ApiService);
  brandingSvc = inject(BrandingService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly VALIDATION_PATTERNS = VALIDATION_PATTERNS;

  constructor() {
    effect(() => {
      const err = this.errorMsg();
      if (err) {
        untracked(() => this.toast.error(err, 'Login Error'));
        queueMicrotask(() => this.errorMsg.set(''));
      }
    });
    effect(() => {
      const ok = this.successMsg();
      if (ok) {
        untracked(() => this.toast.success(ok, 'Account Ready'));
        queueMicrotask(() => this.successMsg.set(''));
      }
    });
  }

  email = '';
  password = '';
  fullName = '';
  isRegisterMode = signal(false);
  loading = signal(false);
  errorMsg = signal('');
  successMsg = signal('');

  showDemoAccounts = signal(true);
  demoAccounts = signal<any[]>([]);

  notifications = signal<any[]>([]);
  notifSearch = '';
  notifCategory = '';
  notifPage = signal(1);
  notifPageSize = signal(3);
  notifTotal = signal(0);
  notifTotalPages = signal(1);

  leftTab = signal<'notices' | 'dates'>('notices');
  masters = signal<MastersBootstrap | null>(null);
  scheduleStatusFilter = signal('');
  private returnUrl = '';

  pinnedNotifications = computed(() => this.notifications().filter((n) => n.is_pinned));

  filteredSchedules = computed(() => {
    const all = this.masters()?.schedules ?? [];
    const f = this.scheduleStatusFilter();
    if (f === 'open') return all.filter((s) => s.is_currently_open);
    if (f === 'closed') return all.filter((s) => !s.is_currently_open);
    return all;
  });

  courseName(id: number): string {
    return this.masters()?.courses.find((c) => c.id === id)?.name || String(id);
  }

  streamCode(id: number): string {
    return this.masters()?.streams.find((s) => s.id === id)?.code || String(id);
  }

  async ngOnInit(): Promise<void> {
    const requestedUrl = this.route.snapshot.queryParamMap.get('returnUrl') || '';
    this.returnUrl = requestedUrl.startsWith('/student') ? requestedUrl : '';
    if (this.auth.isAuthenticated()) {
      this.notifPageSize.set(6);
    }

    await Promise.all([this.loadNotifications(), this.loadDemoAccounts(), this.loadMasters()]);
  }

  continueWithAiApplication(): void {
    this.returnUrl = '/student?view=apply-ai';
    void this.router.navigate(['/login'], { queryParams: { returnUrl: this.returnUrl } });
  }

  async loadNotifications(): Promise<void> {
    try {
      const res = await this.api.getPublicNotifications({
        search: this.notifSearch,
        category: this.notifCategory,
        page: this.notifPage(),
        page_size: this.notifPageSize(),
      });
      this.notifications.set(res.items || []);
      this.notifTotal.set(res.total || 0);
      this.notifTotalPages.set(res.total_pages || 1);
    } catch {
      this.notifications.set([]);
    }
  }

  async loadDemoAccounts(): Promise<void> {
    try {
      const res = await this.api.getPublicDemoAccounts();
      this.showDemoAccounts.set(res.show_demo_accounts);
      this.demoAccounts.set(res.accounts || []);
    } catch {
      this.showDemoAccounts.set(false);
      this.demoAccounts.set([]);
    }
  }

  async loadMasters(): Promise<void> {
    try {
      this.masters.set(await this.api.getMastersBootstrap());
    } catch {
      this.masters.set(null);
    }
  }

  fillDemo(email: string, password: string): void {
    this.isRegisterMode.set(false);
    this.email = email;
    this.password = password;
    this.errorMsg.set('');
  }

  async submitForm(): Promise<void> {
    this.errorMsg.set('');
    this.successMsg.set('');

    const cleanEmail = this.email.trim();
    if (!VALIDATION_PATTERNS.email.test(cleanEmail)) {
      this.errorMsg.set('Please enter a valid email address.');
      return;
    }

    if (this.isRegisterMode()) {
      const cleanName = this.fullName.trim();
      if (!VALIDATION_PATTERNS.personName.test(cleanName)) {
        this.errorMsg.set('Please enter a valid full name (2-120 letters).');
        return;
      }
      if (!VALIDATION_PATTERNS.strongPassword.test(this.password)) {
        this.errorMsg.set('Password must be 8+ characters with an uppercase letter, lowercase letter, and number.');
        return;
      }
    }

    this.loading.set(true);
    try {
      if (this.isRegisterMode()) {
        await this.auth.register(cleanEmail, this.fullName.trim(), this.password);
        this.successMsg.set('Account created! Now enter your email & password to sign in.');
        this.isRegisterMode.set(false);
      } else {
        const user = await this.auth.login(cleanEmail, this.password);
        this.auth.navigateByRole(user.role, this.returnUrl);
      }
    } catch (err: any) {
      const detail = err?.error?.detail;
      if (Array.isArray(detail)) {
        const msgs = detail.map((d: any) => d?.msg || '').filter(Boolean);
        this.errorMsg.set(msgs.length ? msgs.join(' | ') : 'Invalid input details.');
      } else {
        this.errorMsg.set(detail || 'Login failed. Please check email and password.');
      }
    } finally {
      this.loading.set(false);
    }
  }

  async loginWithSso(provider: string, role: string): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set('');
    try {
      const ssoEmail = role === 'operator' ? 'operator.sso@demo.org' : 'student.sso@demo.org';
      const ssoName = role === 'operator' ? 'SSO Operator Reviewer' : 'SSO Student Applicant';
      const user = await this.auth.ssoLogin(provider, ssoEmail, ssoName, role);
      this.auth.navigateByRole(user.role, this.returnUrl);
    } catch (err: any) {
      this.errorMsg.set(err?.error?.detail || 'SSO login failed');
    } finally {
      this.loading.set(false);
    }
  }
}
