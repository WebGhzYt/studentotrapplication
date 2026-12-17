import { Component, OnInit, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AuthService } from './core/auth.service';
import { BrandingService } from './core/branding.service';
import { ToastService } from './core/toast.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <div
      class="min-h-dvh flex flex-col bg-slate-50 text-slate-900 overflow-x-hidden"
      [class.lg:h-dvh]="isLoginRoute()"
      [class.lg:overflow-hidden]="isLoginRoute()"
    >
      <!-- MANDATORY TOP LEARNING DISCLAIMER BANNER -->
      <div class="bg-amber-400 text-slate-950 text-[11px] sm:text-xs font-bold text-center py-1 px-4 border-b border-amber-500 tracking-wide shrink-0">
        THIS PORTAL IS FOR LEARNING PURPOSES ONLY — AI Forward Software Engineer - Rohit Jain
      </div>

      <!-- TOP HEADER WITH ADMIN-MANAGED LOGO & MOBILE MENU TOGGLE -->
      <header class="bg-slate-900 text-white shadow-md shrink-0">
        <div class="max-w-[1520px] mx-auto px-4 py-2 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-3">
            @if (auth.isAuthenticated()) {
              <button
                type="button"
                (click)="sidebarOpen.set(!sidebarOpen())"
                title="Toggle Left Menu"
                aria-label="Toggle Left Menu"
                class="p-2 rounded-lg bg-red-600/20 border border-red-500 text-red-400 hover:bg-red-600 hover:text-white transition cursor-pointer"
              >
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>
            }
            <a [routerLink]="auth.isAuthenticated() ? '/notices' : '/login'" class="flex items-center gap-3">
              <img
                [src]="brandingSvc.branding().logo_url || 'portal-logo.svg'"
                alt="Portal Logo"
                class="h-10 w-10 rounded-xl bg-white p-1 object-contain border border-slate-700"
              />
              <div>
                <h1 class="text-sm sm:text-base font-bold leading-tight">
                  {{ brandingSvc.branding().portal_name }}
                </h1>
                <p class="text-[11px] text-slate-300">
                  {{ brandingSvc.branding().portal_subtitle }}
                </p>
              </div>
            </a>
          </div>

          <div class="flex items-center gap-2 text-xs sm:text-sm">
            <span class="px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-400/60 text-amber-200 font-bold text-[11px]">
              Running Year: {{ brandingSvc.branding().running_year || 2027 }} ({{ brandingSvc.branding().academic_year || '2027-2028' }})
            </span>
            @if (auth.isAuthenticated()) {
              <span class="px-2.5 py-1 rounded-full bg-indigo-500/20 border border-indigo-400 text-indigo-200 font-semibold uppercase text-[11px]">
                {{ auth.user()?.full_name }} ({{ auth.role() }})
              </span>
              <button
                type="button"
                (click)="auth.logout()"
                class="px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 font-semibold transition cursor-pointer"
              >
                Logout
              </button>
            } @else {
              <a routerLink="/login" class="px-4 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 font-semibold transition">
                Login / Register
              </a>
            }
          </div>
        </div>
      </header>

      <!-- MAIN BODY WITH LEFT SIDEBAR MENU -->
      <div
        class="flex-1 min-h-0 max-w-[1520px] w-full mx-auto px-4 py-2.5 flex flex-col lg:flex-row gap-4"
        [class.items-stretch]="isLoginRoute()"
        [class.items-start]="!isLoginRoute()"
      >
        @if (auth.isAuthenticated() && sidebarOpen()) {
          <aside class="w-full lg:w-52 shrink-0 bg-slate-900 text-slate-100 rounded-2xl p-3 shadow-sm space-y-3 lg:sticky lg:top-4">
            <div class="px-2.5 pt-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Portal Menu
            </div>
            <nav class="flex flex-row lg:flex-col flex-wrap gap-1.5 text-xs font-semibold">
              <a
                routerLink="/notices"
                routerLinkActive="bg-indigo-600 text-white shadow-sm"
                class="flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-slate-800 transition"
              >
                <svg class="w-4 h-4 text-red-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                <span>Notices &amp; Dates</span>
              </a>
              @if (auth.role() === 'student' || auth.role() === 'admin') {
                <a
                  routerLink="/student"
                  [queryParams]="{ view: 'otr' }"
                  [class]="isStudentView('otr') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800'"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                >
                  <svg class="w-4 h-4 text-sky-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                  <span>OTR Details</span>
                </a>
                <a
                  routerLink="/student"
                  [class]="isStudentView('form') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800'"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                >
                  <svg class="w-4 h-4 text-red-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                  <span>Student's Applications</span>
                </a>
                <a
                  routerLink="/student"
                  [queryParams]="{ view: 'applications' }"
                  [class]="isStudentView('applications') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800'"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                >
                  <svg class="w-4 h-4 text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 12h6"/><path d="M9 16h6"/><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                  <span class="leading-snug">My Submitted Forms &amp; Enrollment Number</span>
                </a>
                @if (auth.role() === 'student' && auth.otrNumber()) {
                  <a
                    routerLink="/student"
                    [queryParams]="{ view: 'apply-ai' }"
                    [class]="isStudentView('apply-ai') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800 border border-emerald-500/40'"
                    class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                  >
                    <svg class="w-4 h-4 text-red-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L15 8.5L22 9.5L17 14L18.5 21L12 17.5L5.5 21L7 14L2 9.5L9 8.5Z"/></svg>
                    <span class="leading-snug">{{ brandingSvc.branding().apply_ai_button_label || 'Apply with AI' }}</span>
                  </a>
                }
                @if (auth.hasPermission('rag:query')) {
                  <a
                    routerLink="/student"
                    [queryParams]="{ view: 'ai-helper' }"
                    [class]="isStudentView('ai-helper') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800'"
                    class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                  >
                    <svg class="w-4 h-4 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a4 4 0 0 1 4 4v2a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4z"/><path d="M6 10v2a6 6 0 0 0 12 0v-2"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="8" y1="22" x2="16" y2="22"/></svg>
                    <span class="leading-snug">Smart Help Assistant</span>
                  </a>
                }
              }
              @if (auth.role() === 'operator' || auth.role() === 'admin') {
                <a
                  routerLink="/operator"
                  routerLinkActive="bg-indigo-600 text-white shadow-sm"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-slate-800 transition"
                >
                  <svg class="w-4 h-4 text-red-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
                  <span>Operator Queue</span>
                </a>
              }
              @if (auth.role() === 'admin') {
                <div class="pt-2 pb-0.5 px-2.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  Admin Controls
                </div>
                <a
                  routerLink="/admin"
                  [class]="isAdminTab('default') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800'"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                >
                  <svg class="w-4 h-4 text-red-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                  <span>Admin Center</span>
                </a>
                <a
                  routerLink="/admin"
                  [queryParams]="{ tab: 'ai-costs' }"
                  [class]="isAdminTab('ai-costs') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800 border border-emerald-500/40'"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                >
                  <svg class="w-4 h-4 text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
                  <span class="leading-snug">AI Cost &amp; Cloud Compare</span>
                </a>
                <a
                  routerLink="/admin"
                  [queryParams]="{ tab: 'monitoring' }"
                  [class]="isAdminTab('monitoring') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800'"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                >
                  <svg class="w-4 h-4 text-sky-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
                  <span>Monitoring &amp; Logs</span>
                </a>
                <a
                  routerLink="/admin"
                  [queryParams]="{ tab: 'models' }"
                  [class]="isAdminTab('models') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800'"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                >
                  <svg class="w-4 h-4 text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/></svg>
                  <span>AI Engines &amp; Flows</span>
                </a>
                <a
                  routerLink="/admin"
                  [queryParams]="{ tab: 'applications' }"
                  [class]="isAdminTab('applications') ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-200 hover:bg-slate-800'"
                  class="flex items-center gap-2.5 px-3 py-2 rounded-xl transition"
                >
                  <svg class="w-4 h-4 text-violet-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>
                  <span>All Applications</span>
                </a>
              }
            </nav>

            <div class="pt-3 border-t border-slate-800 px-2 text-[11px] text-slate-400 space-y-1 hidden lg:block">
              <div class="truncate font-semibold text-slate-200">{{ auth.user()?.email }}</div>
              <div class="uppercase text-[10px] text-amber-300 font-bold">Role: {{ auth.role() }}</div>
              @if (auth.otrNumber()) {
                <div class="font-mono text-[10px] text-emerald-300 font-bold">OTR: {{ auth.otrNumber() }}</div>
              }
            </div>
          </aside>
        }

        <main class="flex-1 min-w-0 w-full min-h-0 flex flex-col">
          <router-outlet />
        </main>
      </div>

      <!-- MANDATORY BOTTOM LEARNING DISCLAIMER & OWNERSHIP BANNER -->
      <footer class="bg-slate-900 text-slate-300 border-t border-slate-800 mt-auto shrink-0">
        <div class="bg-amber-400 text-slate-950 text-[11px] sm:text-xs font-bold text-center py-1 px-4">
          FOR LEARNING PURPOSES ONLY — Created &amp; Owned by AI Forward Software Engineer - Rohit Jain
        </div>
        <div class="max-w-[1520px] mx-auto px-4 py-1.5 flex flex-wrap justify-between items-center text-[11px] gap-2">
          <span>AI Forward Software Engineer - Rohit Jain | Simple 10th &amp; 12th Student OTR &amp; Admission Portal</span>
          <div class="flex flex-wrap items-center gap-3">
            <a
              href="https://rohitjain-resume.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
              class="font-semibold text-indigo-200 underline underline-offset-2 hover:text-white"
            >
              AI Forward Software Engineer — Rohit Jain
            </a>
            <span class="text-slate-400">Mode: {{ brandingSvc.branding().portal_mode }}</span>
          </div>
        </div>
      </footer>

      <!-- GLOBAL BOTTOM-LEFT ANIMATED FLASH NOTIFICATION STACK (AUTO-TIMEOUT 20s) -->
      @if (toastSvc.toasts().length > 0) {
        <div
          aria-live="polite"
          data-testid="global-toast-stack"
          class="fixed bottom-3 left-3 z-[9999] w-[min(90vw,320px)] flex flex-col-reverse gap-1.5 pointer-events-none"
        >
          @if (toastSvc.toasts().length >= 2) {
            <div class="flex justify-end pointer-events-auto">
              <button
                type="button"
                (click)="toastSvc.clearAll()"
                class="px-2 py-0.5 rounded-full bg-white text-slate-600 border border-slate-200 text-[10px] font-semibold shadow-sm hover:bg-slate-50 cursor-pointer"
              >
                Clear All ({{ toastSvc.toasts().length }})
              </button>
            </div>
          }
          @for (t of toastSvc.toasts(); track t.id) {
            <div
              (mouseenter)="toastSvc.pause(t.id)"
              (mouseleave)="toastSvc.resume(t.id)"
              [class]="
                (t.leaving ? 'toast-exit ' : 'toast-enter ') +
                (t.kind === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900 '
                  : t.kind === 'error'
                    ? 'border-rose-200 bg-rose-50 text-rose-900 '
                    : t.kind === 'warning'
                      ? 'border-amber-200 bg-amber-50 text-amber-950 '
                      : 'border-sky-200 bg-sky-50 text-sky-900 ') +
                'pointer-events-auto rounded-xl border shadow-md overflow-hidden'
              "
              data-testid="flash-toast-item"
              role="status"
            >
              <div class="p-2.5 flex items-start gap-2">
                <span
                  [class]="
                    t.kind === 'success'
                      ? 'bg-emerald-100 text-emerald-800'
                      : t.kind === 'error'
                        ? 'bg-rose-100 text-rose-800'
                        : t.kind === 'warning'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-sky-100 text-sky-800'
                  "
                  class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0"
                >
                  {{ t.kind === 'success' ? '✓' : t.kind === 'error' ? '!' : t.kind === 'warning' ? '⚠' : 'i' }}
                </span>

                <div class="flex-1 min-w-0">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[10px] font-bold tracking-wide uppercase">{{ t.title }}</span>
                    <span class="text-[9px] text-slate-500 font-mono">
                      {{ t.paused ? 'Paused' : toastSvc.secondsLeft(t) + 's' }} · {{ t.createdAt }}
                    </span>
                  </div>
                  <p class="text-[11px] leading-snug mt-0.5 break-words">{{ t.message }}</p>

                  <div class="mt-1.5 flex items-center gap-1.5 text-[9px]">
                    <button
                      type="button"
                      (click)="toastSvc.copyText(t.id)"
                      [class]="t.copyFailed ? 'px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold cursor-pointer' : 'px-1.5 py-0.5 rounded bg-white/70 hover:bg-white border border-slate-200 font-semibold cursor-pointer'"
                      [attr.aria-live]="t.copyFailed ? 'polite' : null"
                    >
                      {{ t.copied ? 'Copied ✓' : t.copyFailed ? 'Copy failed' : 'Copy' }}
                    </button>
                    <button
                      type="button"
                      (click)="toastSvc.dismiss(t.id)"
                      class="px-1.5 py-0.5 rounded bg-white/70 hover:bg-white border border-slate-200 font-semibold cursor-pointer ml-auto"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  aria-label="Close notification"
                  (click)="toastSvc.dismiss(t.id)"
                  class="text-slate-400 hover:text-slate-700 text-sm leading-none font-semibold px-1 cursor-pointer"
                >
                  &times;
                </button>
              </div>
              <div class="h-0.5 w-full bg-slate-200">
                <div
                  [class]="
                    t.kind === 'success'
                      ? 'bg-emerald-300'
                      : t.kind === 'error'
                        ? 'bg-rose-300'
                        : t.kind === 'warning'
                          ? 'bg-amber-300'
                          : 'bg-sky-300'
                  "
                  class="h-full transition-[width] duration-100 ease-linear"
                  [style.width.%]="toastSvc.progressPercent(t)"
                ></div>
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class AppComponent implements OnInit {
  private router = inject(Router);
  auth = inject(AuthService);
  brandingSvc = inject(BrandingService);
  toastSvc = inject(ToastService);
  sidebarOpen = signal(true);
  isLoginRoute = signal(true);
  currentUrl = signal('/');

  isStudentView(view: 'otr' | 'form' | 'applications' | 'ai-helper' | 'apply-ai'): boolean {
    const url = this.currentUrl();
    if (!url.startsWith('/student')) return false;
    if (view === 'otr') return url.includes('view=otr');
    if (view === 'applications') return url.includes('view=applications');
    if (view === 'ai-helper') return url.includes('view=ai-helper');
    if (view === 'apply-ai') return url.includes('view=apply-ai');
    return (
      !url.includes('view=otr') &&
      !url.includes('view=applications') &&
      !url.includes('view=ai-helper') &&
      !url.includes('view=apply-ai')
    );
  }

  isAdminTab(tab: 'default' | 'ai-costs' | 'monitoring' | 'models' | 'applications'): boolean {
    const url = this.currentUrl();
    if (!url.startsWith('/admin')) return false;
    if (tab === 'ai-costs') return url.includes('tab=ai-costs');
    if (tab === 'monitoring') return url.includes('tab=monitoring');
    if (tab === 'models') return url.includes('tab=models');
    if (tab === 'applications') return url.includes('tab=applications');
    return (
      !url.includes('tab=ai-costs') &&
      !url.includes('tab=monitoring') &&
      !url.includes('tab=models') &&
      !url.includes('tab=applications')
    );
  }

  ngOnInit(): void {
    this.brandingSvc.loadBranding();
    if (this.auth.isAuthenticated()) {
      void this.auth.refreshMe();
    }
    const updateRoute = (url: string) => {
      this.currentUrl.set(url || '/');
      const clean = (url || '/').split('?')[0];
      this.isLoginRoute.set(clean === '/' || clean === '/login' || clean === '/notices');
    };
    updateRoute(this.router.url);
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => {
      updateRoute(e.urlAfterRedirects);
    });
  }
}
