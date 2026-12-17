import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { ActionIconComponent } from '../core/action-icon.component';
import { ApiService } from '../core/api.service';
import { BrandingService } from '../core/branding.service';
import { PaginationBarComponent } from '../core/pagination-bar.component';
import { applyTableQuery, exportRowsToCsv, exportRowsToExcel } from '../core/table-utils';
import { ToastService } from '../core/toast.service';

type AdminTab = 'branding' | 'notifications' | 'accounts' | 'rbac' | 'models' | 'rag' | 'applications' | 'flow' | 'monitoring' | 'ai-costs' | 'janaadhaar' | 'redis' | 'masters' | 'dates' | 'seo';
type TrashFilter = 'active' | 'deleted' | 'all';

@Component({
  selector: 'app-admin-portal',
  standalone: true,
  imports: [CommonModule, FormsModule, PaginationBarComponent, ActionIconComponent],
  template: `
    <div class="space-y-4">
      <div class="bg-white rounded-2xl border border-slate-200 px-5 py-4 shadow-sm flex flex-wrap justify-between items-center gap-3">
        <div>
          <span class="text-xs font-bold uppercase tracking-wider text-rose-600">Admin Command Center (Full CRUD + Soft Delete)</span>
          <h2 class="text-lg sm:text-xl font-bold text-slate-900">Branding, Users, Roles, AI Engines, Knowledge &amp; Rules, Flow Inspector, Masters &amp; Dates</h2>
        </div>
      </div>

      <div class="flex flex-col lg:flex-row gap-5 items-start">
        <!-- LEFT SIDEBAR MENU FOR ADMIN SECTIONS -->
        <aside class="w-full lg:w-52 shrink-0 bg-white rounded-2xl border border-slate-200 p-2.5 shadow-sm lg:sticky lg:top-4">
          <div class="px-2.5 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            Admin Menu
          </div>
          <nav class="flex flex-row lg:flex-col flex-wrap gap-1 text-xs">
            @for (t of adminTabs; track t.key) {
              <button
                type="button"
                (click)="switchTab(t.key)"
                [class]="activeTab() === t.key ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100'"
                class="text-left px-3 py-2 rounded-xl font-bold cursor-pointer transition"
              >
                {{ t.label }}
              </button>
            }
          </nav>
        </aside>

        <div class="flex-1 min-w-0 w-full space-y-6">

      <!-- TAB 0A: LOGO & FAVICON + PORTAL MODE -->
      @if (activeTab() === 'branding') {
        <div class="grid lg:grid-cols-2 gap-6">
          <div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
            <h3 class="font-bold text-slate-900 text-base">Portal Logo, Favicon &amp; Login Mode</h3>
            <div class="space-y-3 text-xs">
              <div>
                <label class="block font-semibold text-slate-700 mb-1">Portal Title</label>
                <input [(ngModel)]="brandingForm.portal_name" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-slate-700 mb-1">Portal Subtitle</label>
                <input [(ngModel)]="brandingForm.portal_subtitle" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-slate-700 mb-1">Student “Apply with AI” Button Label</label>
                <input [(ngModel)]="brandingForm.apply_ai_button_label" maxlength="80" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                <p class="mt-1 text-[11px] text-slate-500">The student portal uses this label. Maximum 80 characters.</p>
              </div>

              <div class="grid sm:grid-cols-2 gap-4 pt-2">
                <div class="rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white p-4 space-y-3">
                  <div class="flex items-center gap-3">
                    <div class="h-20 w-20 shrink-0 rounded-2xl bg-white border border-slate-200 shadow-sm p-2 flex items-center justify-center">
                      <img [src]="brandingForm.logo_url || 'portal-logo.svg'" alt="Portal logo preview" class="max-h-full max-w-full object-contain" />
                    </div>
                    <div>
                      <label class="block font-extrabold text-slate-900">Institute Portal Logo</label>
                      <p class="mt-1 text-[11px] leading-relaxed text-slate-600">Use a clear square crest or transparent wordmark. SVG or PNG recommended.</p>
                    </div>
                  </div>
                  <input [(ngModel)]="brandingForm.logo_url" aria-label="Portal logo image URL" placeholder="Optional logo image URL" class="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs" />
                  <label class="flex items-center justify-center gap-2 w-full px-3 py-2.5 rounded-xl border-2 border-dashed border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer">
                    <span>{{ brandAssetUploading() === 'logo' ? 'Uploading logo...' : 'Choose Logo Image' }}</span>
                    <input type="file" accept="image/png,image/jpeg,image/svg+xml" (change)="uploadBrandAsset($event, 'logo')" [disabled]="!!brandAssetUploading()" class="sr-only" />
                  </label>
                  <p class="text-[10px] text-slate-500">The preview updates after upload. Click Save to apply it to the portal header.</p>
                </div>

                <div class="rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 to-white p-4 space-y-3">
                  <div class="flex items-center gap-3">
                    <div class="h-20 w-20 shrink-0 rounded-2xl bg-white border border-slate-200 shadow-sm flex items-center justify-center">
                      <img [src]="brandingForm.favicon_url || 'favicon.svg'" alt="Browser favicon preview" class="h-8 w-8 object-contain" />
                    </div>
                    <div>
                      <label class="block font-extrabold text-slate-900">Browser Tab Icon</label>
                      <p class="mt-1 text-[11px] leading-relaxed text-slate-600">Choose a simple, high-contrast mark that remains clear at 16 × 16 px.</p>
                    </div>
                  </div>
                  <div class="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <img [src]="brandingForm.favicon_url || 'favicon.svg'" alt="" class="h-4 w-4 object-contain" />
                    <span class="truncate text-[11px] font-semibold text-slate-600">{{ brandingForm.portal_name || 'Institute Portal' }}</span>
                  </div>
                  <input [(ngModel)]="brandingForm.favicon_url" aria-label="Favicon image URL" placeholder="Optional favicon image URL" class="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs" />
                  <label class="flex items-center justify-center gap-2 w-full px-3 py-2.5 rounded-xl border-2 border-dashed border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold cursor-pointer">
                    <span>{{ brandAssetUploading() === 'favicon' ? 'Uploading icon...' : 'Choose Favicon' }}</span>
                    <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/x-icon,.ico" (change)="uploadBrandAsset($event, 'favicon')" [disabled]="!!brandAssetUploading()" class="sr-only" />
                  </label>
                  <p class="text-[10px] text-slate-500">Use PNG, SVG, or ICO. Click Save to update browser tabs.</p>
                </div>
              </div>

              <div class="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                <label class="block font-bold text-slate-900">Portal Login Mode (Demo vs Real Users)</label>
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    (click)="brandingForm.portal_mode = 'DEMO'; brandingForm.show_demo_accounts = true"
                    [class]="brandingForm.portal_mode === 'DEMO' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 border'"
                    class="px-3.5 py-2 rounded-lg font-bold cursor-pointer"
                  >
                    DEMO MODE
                  </button>
                  <button
                    type="button"
                    (click)="brandingForm.portal_mode = 'REAL'; brandingForm.show_demo_accounts = false"
                    [class]="brandingForm.portal_mode === 'REAL' ? 'bg-emerald-600 text-white' : 'bg-white text-slate-700 border'"
                    class="px-3.5 py-2 rounded-lg font-bold cursor-pointer"
                  >
                    REAL MODE
                  </button>
                </div>
                <label class="flex items-center gap-2 pt-1 cursor-pointer">
                  <input type="checkbox" [(ngModel)]="brandingForm.show_demo_accounts" class="h-4 w-4 accent-indigo-600" />
                  <span>Show Multi-Role Demo Quick-Fill Panel on Login Page</span>
                </label>
              </div>
            </div>

            <div class="flex flex-wrap gap-2">
              <button type="button" (click)="saveBranding()" class="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer">
                Save Logo, Favicon &amp; Mode
              </button>
              <button type="button" (click)="resetBranding()" class="px-4 py-2.5 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold cursor-pointer">
                Reset to Default
              </button>
            </div>
          </div>

          <div class="bg-slate-900 text-white rounded-2xl p-6 shadow-sm space-y-3 h-fit">
            <h3 class="font-bold text-base text-amber-300">Live Header &amp; Tab Preview</h3>
            <div class="rounded-2xl border border-slate-700 bg-slate-800 p-5 space-y-4">
              <div class="flex items-center gap-3">
                <img [src]="brandingForm.logo_url || 'portal-logo.svg'" alt="Live portal logo" class="h-14 w-14 rounded-xl bg-white p-1.5 object-contain shadow" />
                <div>
                  <div class="font-extrabold text-sm">{{ brandingForm.portal_name }}</div>
                  <div class="text-xs text-slate-300">{{ brandingForm.portal_subtitle }}</div>
                </div>
              </div>
              <div class="rounded-xl border border-slate-600 bg-slate-950/60 p-3">
                <div class="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Browser Tab Preview</div>
                <div class="flex items-center gap-2 rounded-t-lg bg-slate-100 px-3 py-2 text-slate-800">
                  <img [src]="brandingForm.favicon_url || 'favicon.svg'" alt="Live favicon" class="h-4 w-4 object-contain" />
                  <span class="truncate text-[11px] font-semibold">{{ brandingForm.portal_name || 'Institute Portal' }}</span>
                  <span class="ml-auto text-slate-500">&times;</span>
                </div>
                <div class="h-8 rounded-b-lg bg-white"></div>
              </div>
            </div>
          </div>
        </div>
      }

      <!-- TAB 0B: DEMO ACCOUNTS & REAL USERS (FULL CRUD + SOFT DELETE + RESTORE) -->
      @if (activeTab() === 'accounts') {
        <div class="space-y-6">
          <!-- Demo Accounts -->
          <div class="grid lg:grid-cols-3 gap-6">
            <div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div class="flex flex-wrap justify-between items-center gap-2">
                <h3 class="font-bold text-slate-900 text-sm">Multi-Role Demo Accounts</h3>
                <div class="flex flex-wrap gap-2 text-xs">
                  <input [ngModel]="demoSearch()" (ngModelChange)="demoSearch.set($event); demoPage.set(1)" placeholder="Search..." class="px-2.5 py-1.5 border rounded-lg" />
                  <select [ngModel]="demoRoleFilter()" (ngModelChange)="demoRoleFilter.set($event); demoPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                    <option value="">All Roles</option>
                    <option value="student">student</option>
                    <option value="operator">operator</option>
                    <option value="admin">admin</option>
                  </select>
                  <select [ngModel]="demoTrashFilter()" (ngModelChange)="demoTrashFilter.set($event); demoPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                    <option value="active">Active Only</option>
                    <option value="deleted">Trash (Deleted)</option>
                    <option value="all">All</option>
                  </select>
                </div>
              </div>

              <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                  <thead class="bg-slate-100 uppercase">
                    <tr>
                      <th (click)="toggleDemoSort('label')" class="p-2 cursor-pointer">Label {{ icon(demoSortKey(), demoSortDir(), 'label') }}</th>
                      <th (click)="toggleDemoSort('role')" class="p-2 cursor-pointer">Role {{ icon(demoSortKey(), demoSortDir(), 'role') }}</th>
                      <th (click)="toggleDemoSort('email')" class="p-2 cursor-pointer">Email {{ icon(demoSortKey(), demoSortDir(), 'email') }}</th>
                      <th class="p-2">State</th>
                      <th class="p-2">CRUD Actions</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-200">
                    @for (d of pagedDemoAccounts().items; track d.id) {
                      <tr [class]="d.is_deleted ? 'bg-rose-50/60 opacity-75' : ''">
                        <td class="p-2">
                          <div class="font-bold text-slate-900">{{ d.label }}</div>
                          <div class="text-[11px] text-slate-500">{{ d.description }}</div>
                        </td>
                        <td class="p-2 uppercase font-bold">{{ d.role }}</td>
                        <td class="p-2 font-mono">{{ d.email }}</td>
                        <td class="p-2">
                          @if (d.is_deleted) {
                            <span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">DELETED</span>
                          } @else {
                            <button
                              type="button"
                              (click)="toggleDemoEntry(d)"
                              [class]="d.is_enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'"
                              class="px-2 py-0.5 rounded-full font-bold cursor-pointer"
                            >
                              {{ d.is_enabled ? 'Visible' : 'Hidden' }}
                            </button>
                          }
                        </td>
                        <td class="p-2">
                          <div class="flex items-center gap-1.5">
                            @if (!d.is_deleted) {
                              <app-action-icon kind="edit" tooltip="Edit Demo Card" (pressed)="editDemoEntry(d)" />
                              <app-action-icon kind="delete" tooltip="Soft Delete Demo Card" (pressed)="removeDemoEntry(d.id)" />
                            } @else {
                              <app-action-icon kind="restore" tooltip="Restore Demo Card" (pressed)="restoreDemoEntry(d.id)" />
                            }
                          </div>
                        </td>
                      </tr>
                    } @empty {
                      <tr><td colspan="5" class="p-4 text-center text-slate-400">No demo accounts match filter.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
              <app-pagination-bar
                [total]="pagedDemoAccounts().total"
                [page]="pagedDemoAccounts().page"
                [pageSize]="pagedDemoAccounts().pageSize"
                [totalPages]="pagedDemoAccounts().totalPages"
                (pageChange)="demoPage.set($event)"
                (pageSizeChange)="demoPageSize.set($event); demoPage.set(1)"
              />
            </div>

            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3 text-xs h-fit">
              <h3 class="font-bold text-slate-900 text-sm">{{ editingDemoId ? 'Edit Demo Account' : 'Add Demo Account Card' }}</h3>
              <input [(ngModel)]="demoForm.label" placeholder="Card Title" class="w-full px-3 py-2 border rounded-lg" />
              <input [(ngModel)]="demoForm.description" placeholder="Short description" class="w-full px-3 py-2 border rounded-lg" />
              <select [(ngModel)]="demoForm.role" class="w-full px-3 py-2 border rounded-lg">
                <option value="student">student</option>
                <option value="operator">operator</option>
                <option value="admin">admin</option>
              </select>
              <input [(ngModel)]="demoForm.email" placeholder="Email" class="w-full px-3 py-2 border rounded-lg" />
              <input [(ngModel)]="demoForm.password" placeholder="Auto-fill Password" class="w-full px-3 py-2 border rounded-lg" />
              <select [(ngModel)]="demoForm.badge_color" class="w-full px-3 py-2 border rounded-lg">
                <option value="indigo">Blue / Indigo</option>
                <option value="emerald">Green / Emerald</option>
                <option value="amber">Amber / Yellow</option>
                <option value="rose">Red / Rose</option>
              </select>
              <div class="flex gap-2">
                <button type="button" (click)="saveDemoEntry()" class="flex-1 py-2 rounded-lg bg-indigo-600 text-white font-bold cursor-pointer">
                  {{ editingDemoId ? 'Update Card' : 'Create Demo Card' }}
                </button>
                @if (editingDemoId) {
                  <button type="button" (click)="resetDemoForm()" class="px-3 py-2 rounded-lg bg-slate-200 font-bold cursor-pointer">Cancel</button>
                }
              </div>
            </div>
          </div>

          <!-- Real Users -->
          <div class="grid lg:grid-cols-3 gap-6">
            <div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div class="flex flex-wrap justify-between items-center gap-2">
                <h3 class="font-bold text-slate-900 text-sm">Real Portal Users</h3>
                <div class="flex flex-wrap gap-2 text-xs">
                  <input [(ngModel)]="userSearch" (ngModelChange)="userPage.set(1); loadRealUsers()" placeholder="Search name/email..." class="px-2.5 py-1.5 border rounded-lg" />
                  <select [(ngModel)]="userRoleFilter" (ngModelChange)="userPage.set(1); loadRealUsers()" class="px-2.5 py-1.5 border rounded-lg bg-white">
                    <option value="">All Roles</option>
                    <option value="student">student</option>
                    <option value="operator">operator</option>
                    <option value="admin">admin</option>
                  </select>
                  <select [ngModel]="userTrashFilter()" (ngModelChange)="userTrashFilter.set($event); userPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                    <option value="active">Active Only</option>
                    <option value="deleted">Trash (Deleted)</option>
                    <option value="all">All</option>
                  </select>
                  <button type="button" (click)="exportUsersCsv()" class="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer">Export CSV</button>
                </div>
              </div>

              <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                  <thead class="bg-slate-100 uppercase">
                    <tr>
                      <th (click)="toggleUserSort('full_name')" class="p-2 cursor-pointer">Name / Email {{ icon(userSortBy, userSortDir, 'full_name') }}</th>
                      <th (click)="toggleUserSort('role')" class="p-2 cursor-pointer">Role {{ icon(userSortBy, userSortDir, 'role') }}</th>
                      <th class="p-2">State</th>
                      <th class="p-2">CRUD Actions</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-200">
                    @for (u of filteredRealUsers(); track u.id) {
                      <tr [class]="u.is_deleted ? 'bg-rose-50/60 opacity-75' : ''">
                        <td class="p-2">
                          <div class="font-bold text-slate-900">{{ u.full_name }}</div>
                          <div class="font-mono text-[11px] text-slate-500">{{ u.email }}</div>
                        </td>
                        <td class="p-2">
                          <select [ngModel]="u.role" [disabled]="u.is_deleted" (ngModelChange)="changeUserRole(u, $event)" class="px-2 py-1 border rounded bg-white text-xs font-semibold">
                            <option value="student">student</option>
                            <option value="operator">operator</option>
                            <option value="admin">admin</option>
                          </select>
                        </td>
                        <td class="p-2">
                          @if (u.is_deleted) {
                            <span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">DELETED</span>
                          } @else {
                            <button
                              type="button"
                              (click)="toggleUserActive(u)"
                              [class]="u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'"
                              class="px-2 py-0.5 rounded-full font-bold cursor-pointer"
                            >
                              {{ u.is_active ? 'Active' : 'Disabled' }}
                            </button>
                          }
                        </td>
                        <td class="p-2">
                          <div class="flex items-center gap-1.5">
                            @if (!u.is_deleted) {
                              <app-action-icon kind="edit" tooltip="Edit User" (pressed)="editRealUser(u)" />
                              <app-action-icon kind="ping" tooltip="Reset Password" (pressed)="resetUserPassword(u)" />
                              <app-action-icon kind="delete" tooltip="Soft Delete User" (pressed)="softDeleteRealUser(u)" />
                            } @else {
                              <app-action-icon kind="restore" tooltip="Restore User" (pressed)="restoreRealUser(u)" />
                            }
                          </div>
                        </td>
                      </tr>
                    } @empty {
                      <tr><td colspan="4" class="p-4 text-center text-slate-400">No users found.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
              <app-pagination-bar
                [total]="userTotal()"
                [page]="userPage()"
                [pageSize]="userPageSize()"
                [totalPages]="userTotalPages()"
                (pageChange)="userPage.set($event); loadRealUsers()"
                (pageSizeChange)="userPageSize.set($event); userPage.set(1); loadRealUsers()"
              />
            </div>

            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3 text-xs h-fit">
              <h3 class="font-bold text-slate-900 text-sm">{{ editingRealUserId ? 'Edit Real User' : 'Create Real User Account' }}</h3>
              <input [(ngModel)]="realUserForm.full_name" placeholder="Full Name" class="w-full px-3 py-2 border rounded-lg" />
              <input [(ngModel)]="realUserForm.email" [disabled]="!!editingRealUserId" type="email" placeholder="Email Address" class="w-full px-3 py-2 border rounded-lg disabled:bg-slate-100" />
              <input [(ngModel)]="realUserForm.password" type="password" [placeholder]="editingRealUserId ? 'New Password (optional)' : 'Password'" class="w-full px-3 py-2 border rounded-lg" />
              <select [(ngModel)]="realUserForm.role" class="w-full px-3 py-2 border rounded-lg">
                <option value="student">Student</option>
                <option value="operator">Operator</option>
                <option value="admin">Admin</option>
              </select>
              <div class="flex gap-2">
                <button type="button" (click)="saveRealUser()" class="flex-1 py-2 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">
                  {{ editingRealUserId ? 'Update User' : 'Create Real User' }}
                </button>
                @if (editingRealUserId) {
                  <button type="button" (click)="resetRealUserForm()" class="px-3 py-2 rounded-lg bg-slate-200 font-bold cursor-pointer">Cancel</button>
                }
              </div>
            </div>
          </div>

          <!-- Admin Registers Student On-Behalf + Optional OTR Profile -->
          <div class="bg-white rounded-2xl border-2 border-indigo-200 p-5 shadow-sm space-y-4 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-extrabold uppercase">Admin On-Behalf Registration</span>
                <h3 class="font-bold text-slate-900 text-sm mt-1">Register a Student Account &amp; Pre-Create OTR Profile</h3>
                <p class="text-slate-500">Create a student login on behalf of an applicant and optionally generate their OTR number immediately.</p>
              </div>
              <label class="flex items-center gap-2 font-bold text-slate-800 cursor-pointer bg-slate-50 px-3 py-2 rounded-xl border">
                <input type="checkbox" [(ngModel)]="adminRegForm.create_otr_profile" class="h-4 w-4 accent-indigo-600" />
                <span>Also Generate OTR Profile</span>
              </label>
            </div>
            <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input [(ngModel)]="adminRegForm.full_name" placeholder="Student Full Name *" class="px-3 py-2 border rounded-lg" />
              <input [(ngModel)]="adminRegForm.email" type="email" placeholder="Student Email *" class="px-3 py-2 border rounded-lg" />
              <input [(ngModel)]="adminRegForm.password" type="password" placeholder="Login Password (min 6 chars) *" class="px-3 py-2 border rounded-lg" />
              <input [(ngModel)]="adminRegForm.mobile" maxlength="10" placeholder="10-Digit Mobile (optional)" class="px-3 py-2 border rounded-lg" />
              <select [(ngModel)]="adminRegForm.domicile_type" class="px-3 py-2 border rounded-lg bg-white">
                <option value="RAJASTHAN">Rajasthan Resident</option>
                <option value="OUT_OF_RAJASTHAN">Out of Rajasthan</option>
              </select>
              @if (adminRegForm.domicile_type === 'RAJASTHAN') {
                <input [(ngModel)]="adminRegForm.jan_aadhaar_id" maxlength="10" placeholder="10-Digit Jan Aadhaar (optional)" class="px-3 py-2 border rounded-lg" />
              } @else {
                <select [(ngModel)]="adminRegForm.id_doc_type" class="px-3 py-2 border rounded-lg bg-white">
                  <option value="AADHAAR">Aadhaar Card</option>
                  <option value="PAN">PAN Card</option>
                  <option value="DL">Driving License</option>
                  <option value="ID_CARD">Govt ID Card</option>
                </select>
              }
              <input [(ngModel)]="adminRegForm.dob" type="date" class="px-3 py-2 border rounded-lg" />
              <select [(ngModel)]="adminRegForm.gender_id" class="px-3 py-2 border rounded-lg bg-white">
                @for (g of adminMasters()?.genders ?? []; track g.id) {
                  <option [ngValue]="g.id">{{ g.label }}</option>
                }
              </select>
              <input [(ngModel)]="adminRegForm.address_line1" placeholder="Address Line (for OTR)" class="px-3 py-2 border rounded-lg sm:col-span-2" />
              @if (adminRegForm.domicile_type === 'RAJASTHAN') {
                <select [(ngModel)]="adminRegForm.district_id" class="px-3 py-2 border rounded-lg bg-white">
                  @for (d of adminMasters()?.rajasthan_districts ?? []; track d.id) {
                    <option [ngValue]="d.id">{{ d.name }}</option>
                  }
                </select>
              } @else {
                <input [(ngModel)]="adminRegForm.district_name_other" placeholder="District Name" class="px-3 py-2 border rounded-lg" />
              }
              <input [(ngModel)]="adminRegForm.pincode" maxlength="6" placeholder="6-Digit Pin Code" class="px-3 py-2 border rounded-lg" />
            </div>
            <div class="flex justify-end">
              <button
                type="button"
                (click)="registerStudentOnBehalf()"
                [disabled]="adminRegBusy()"
                class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {{ adminRegBusy() ? 'Registering Student...' : 'Register Student Account' }}
              </button>
            </div>
          </div>
        </div>
      }

      <!-- TAB 1: LOCAL AI ENGINES & PER-FLOW GOVERNANCE -->
      @if (activeTab() === 'models') {
        <!-- AI Photo Inspection Policy Card (Admin Controlled) -->
        <div class="bg-white rounded-2xl border-2 border-indigo-200 p-4 shadow-sm mb-6 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-extrabold text-[10px] uppercase">
                Student Photo AI Guard
              </span>
              <h3 class="font-bold text-slate-900 text-sm">AI "What's in This Pic?" &amp; Profile Photo Confirmation Policy</h3>
            </div>
            <p class="text-slate-600">
              Control whether uploaded student photos are analyzed by Vision AI (checking validity &amp; describing what is in the picture) and confirmed by the student before saving.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-3">
            <label class="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold cursor-pointer">
              <input type="checkbox" [(ngModel)]="aiPhotoPolicyForm.ai_photo_check_enabled" class="h-4 w-4 accent-indigo-600" />
              <span>{{ aiPhotoPolicyForm.ai_photo_check_enabled ? 'AI Photo Check: ON' : 'AI Photo Check: OFF' }}</span>
            </label>
            <label class="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold cursor-pointer">
              <input
                type="checkbox"
                [(ngModel)]="aiPhotoPolicyForm.ai_photo_strict_block"
                [disabled]="!aiPhotoPolicyForm.ai_photo_check_enabled"
                class="h-4 w-4 accent-rose-600"
              />
              <span>Strict Block Non-Portraits</span>
            </label>
            <select
              [(ngModel)]="aiPhotoPolicyForm.ai_photo_provider"
              [disabled]="!aiPhotoPolicyForm.ai_photo_check_enabled"
              class="px-3 py-2 border border-slate-300 rounded-xl bg-white font-semibold"
            >
              <option value="AUTO">AUTO (Enabled Local Vision Models)</option>
              <option value="OLLAMA">OLLAMA (Local Vision Engine)</option>
              <option value="LOCAL_ONLY">LOCAL_ONLY (Browser + Fast Rules)</option>
            </select>
            <button
              type="button"
              (click)="saveAiPhotoPolicy()"
              class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer"
            >
              Save Photo AI Policy
            </button>
          </div>
        </div>

        <!-- Local Model Auto-Discovery & Health Card (100% Local AI, Zero Third-Party Cloud) -->
        <div class="bg-white rounded-2xl border border-emerald-200 p-4 shadow-sm mb-6 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-[10px] uppercase">100% Local AI Mode</span>
              <h3 class="font-bold text-slate-900 text-sm">Discover Installed Local Models (Host + Browser)</h3>
            </div>
            <p class="text-slate-600">
              All external third-party cloud providers are disabled. Inspect installed local models on this machine and assign them to any workflow.
            </p>
            @if (ollamaDiscovery(); as disc) {
              <div class="flex flex-wrap items-center gap-2 pt-1">
                <span class="px-2 py-0.5 rounded font-bold" [class]="disc.reachable ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'">
                  {{ disc.reachable ? 'Local Engine Live (' + disc.base_url + ')' : 'Local Engine Offline (' + disc.base_url + ')' }}
                </span>
                @for (m of disc.models || []; track m.name) {
                  <button
                    type="button"
                    (click)="useDiscoveredLocalModel(m.name)"
                    class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-100 border border-slate-300 font-mono font-bold text-slate-800 cursor-pointer"
                    title="Click to populate Add Model Route form"
                  >
                    {{ m.name }}
                  </button>
                } @empty {
                  <span class="text-slate-500">{{ disc.error || 'No local models detected.' }}</span>
                }
              </div>
            }
          </div>
          <button
            type="button"
            (click)="discoverOllamaModels()"
            [disabled]="discoveringLocal()"
            class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
          >
            {{ discoveringLocal() ? 'Checking Local Machine...' : 'Discover Local Models' }}
          </button>
        </div>

        <div class="grid lg:grid-cols-3 gap-6">
          <div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div class="flex flex-wrap justify-between items-center gap-2">
              <h3 class="font-bold text-slate-900">Configured Local &amp; Browser AI Engines</h3>
              <div class="flex flex-wrap gap-2 text-xs">
                <input [ngModel]="modelSearch()" (ngModelChange)="modelSearch.set($event); modelPage.set(1)" placeholder="Search..." class="px-2.5 py-1.5 border rounded-lg" />
                <select [ngModel]="modelProviderFilter()" (ngModelChange)="modelProviderFilter.set($event); modelPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Engines</option>
                  <option value="OLLAMA">Local Host Engine</option>
                  <option value="WEBLLM">Browser On-Device Engine</option>
                </select>
                <select [ngModel]="modelTrashFilter()" (ngModelChange)="modelTrashFilter.set($event); modelPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="active">Active Only</option>
                  <option value="deleted">Trash (Deleted)</option>
                  <option value="all">All</option>
                </select>
              </div>
            </div>

            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-100 uppercase">
                  <tr>
                    <th (click)="toggleModelSort('provider')" class="p-2 cursor-pointer">Provider {{ icon(modelSortKey(), modelSortDir(), 'provider') }}</th>
                    <th (click)="toggleModelSort('model_alias')" class="p-2 cursor-pointer">Alias / Model {{ icon(modelSortKey(), modelSortDir(), 'model_alias') }}</th>
                    <th (click)="toggleModelSort('priority_order')" class="p-2 cursor-pointer">Priority {{ icon(modelSortKey(), modelSortDir(), 'priority_order') }}</th>
                    <th class="p-2">State</th>
                    <th class="p-2">CRUD Actions</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200">
                  @for (m of pagedAiModels().items; track m.id) {
                    <tr [class]="m.is_deleted ? 'bg-rose-50/60 opacity-75' : ''">
                      <td class="p-2 font-bold">{{ m.provider }}</td>
                      <td class="p-2">
                        <div class="font-mono font-bold">{{ m.model_alias }}</div>
                        <div class="text-[11px] text-slate-500">{{ m.model_id }}</div>
                      </td>
                      <td class="p-2">{{ m.priority_order }}</td>
                      <td class="p-2">
                        @if (m.is_deleted) {
                          <span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">DELETED</span>
                        } @else {
                          <button
                            type="button"
                            (click)="toggleModel(m)"
                            [class]="m.is_enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'"
                            class="px-2 py-0.5 rounded-full font-bold cursor-pointer"
                          >
                            {{ m.is_enabled ? 'Enabled' : 'Disabled' }}
                          </button>
                        }
                      </td>
                      <td class="p-2">
                        <div class="flex items-center gap-1.5">
                          @if (!m.is_deleted) {
                            <app-action-icon kind="edit" tooltip="Edit AI Model" (pressed)="editModel(m)" />
                            <app-action-icon kind="ping" tooltip="Ping Health &amp; Latency" (pressed)="pingModel(m.id)" />
                            <app-action-icon kind="delete" tooltip="Soft Delete AI Model" (pressed)="softDeleteModel(m.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore AI Model" (pressed)="restoreModel(m.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <app-pagination-bar
              [total]="pagedAiModels().total"
              [page]="pagedAiModels().page"
              [pageSize]="pagedAiModels().pageSize"
              [totalPages]="pagedAiModels().totalPages"
              (pageChange)="modelPage.set($event)"
              (pageSizeChange)="modelPageSize.set($event); modelPage.set(1)"
            />
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3 h-fit">
            <h3 class="font-bold text-slate-900 text-sm">{{ editingModelId ? 'Edit Model Route' : 'Add Model Route' }}</h3>
            <select [(ngModel)]="modelForm.provider" class="w-full px-3 py-2 border rounded-lg text-xs">
              <option value="OLLAMA">Local Host AI Engine</option>
              <option value="WEBLLM">Browser On-Device AI Engine</option>
            </select>
            <input [(ngModel)]="modelForm.model_alias" placeholder="Model Alias (unique)" class="w-full px-3 py-2 border rounded-lg text-xs" />
            <input [(ngModel)]="modelForm.model_id" placeholder="Model ID" class="w-full px-3 py-2 border rounded-lg text-xs" />
            <input [(ngModel)]="modelForm.endpoint_url" placeholder="Endpoint URL" class="w-full px-3 py-2 border rounded-lg text-xs" />
            <input [(ngModel)]="modelForm.api_key" type="password" placeholder="API Key (optional)" class="w-full px-3 py-2 border rounded-lg text-xs" />
            <input [(ngModel)]="modelForm.priority_order" type="number" placeholder="Priority" class="w-full px-3 py-2 border rounded-lg text-xs" />
            <div class="flex gap-2">
              <button type="button" (click)="saveModel()" class="flex-1 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">
                {{ editingModelId ? 'Update Model' : 'Save Model' }}
              </button>
              @if (editingModelId) {
                <button type="button" (click)="resetModelForm()" class="px-3 py-2 rounded-lg bg-slate-200 text-xs font-bold cursor-pointer">Cancel</button>
              }
            </div>
          </div>
        </div>

        <!-- Super Admin Per-Flow AI Engine Governance Matrix -->
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3 mt-6">
          <div>
            <h3 class="font-bold text-slate-900 text-sm">Super Admin Per-Flow AI Engine Mapping</h3>
            <p class="text-xs text-slate-500">Assign which local AI engine and model handles each portal step, adjust timeouts, or toggle steps ON/OFF.</p>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="bg-slate-100 uppercase">
                <tr>
                  <th class="p-2.5">Workflow Step</th>
                  <th class="p-2.5">Engine Type</th>
                  <th class="p-2.5">Assigned Local Model</th>
                  <th class="p-2.5">Timeout (ms)</th>
                  <th class="p-2.5">Enabled</th>
                  <th class="p-2.5">Save</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200">
                @for (fl of aiFlows(); track fl.flow_key) {
                  <tr>
                    <td class="p-2.5">
                      <div class="font-bold text-slate-900">{{ fl.flow_label }}</div>
                      <div class="font-mono text-[10px] text-slate-500">{{ fl.flow_key }}</div>
                    </td>
                    <td class="p-2.5">
                      <select [(ngModel)]="fl.engine_type" class="px-2 py-1.5 border rounded-lg bg-white text-xs">
                        <option value="OLLAMA">Local Host AI</option>
                        <option value="WEBLLM">Browser On-Device AI</option>
                        <option value="WEBGPU_ONNX">Browser Accelerated Check</option>
                        <option value="LOCAL_RULES_ONLY">Deterministic Rules Only</option>
                      </select>
                    </td>
                    <td class="p-2.5">
                      <input [(ngModel)]="fl.model_id" placeholder="e.g. gemma3:4b" class="px-2.5 py-1.5 border rounded-lg font-mono text-xs w-44" />
                    </td>
                    <td class="p-2.5">
                      <input [(ngModel)]="fl.timeout_ms" type="number" class="px-2.5 py-1.5 border rounded-lg w-24 text-xs" />
                    </td>
                    <td class="p-2.5">
                      <input type="checkbox" [(ngModel)]="fl.is_enabled" class="h-4 w-4 accent-emerald-600 cursor-pointer" />
                    </td>
                    <td class="p-2.5">
                      <button
                        type="button"
                        (click)="saveAiFlow(fl)"
                        class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer"
                      >
                        Save Flow
                      </button>
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="p-4 text-center text-slate-400">No workflow configurations loaded.</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }

      <!-- TAB 2A: STUDENT APPLICATIONS (LIST + FILTER + DETAIL + APPROVE/REJECT + SOFT DELETE) -->
      @if (activeTab() === 'applications') {
        <div class="space-y-5">
          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div class="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h3 class="font-bold text-slate-900 text-base">Student Applications ({{ adminAppTotal() }})</h3>
                <p class="text-[11px] text-slate-500">View, filter, approve/mint enrollment, reject, inspect AI + document evidence, or soft-delete &amp; restore student applications.</p>
              </div>
              <div class="flex flex-wrap gap-2 text-xs">
                <input
                  [(ngModel)]="adminAppSearch"
                  (ngModelChange)="adminAppPage.set(1); loadAdminApplications()"
                  placeholder="Search App No / OTR / Name / Course..."
                  class="px-3 py-1.5 border rounded-lg w-56"
                />
                <select [(ngModel)]="adminAppStatusFilter" (ngModelChange)="adminAppPage.set(1); loadAdminApplications()" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Statuses</option>
                  <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                  <option value="APPROVED">APPROVED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
                <select [(ngModel)]="adminAppDomicileFilter" (ngModelChange)="adminAppPage.set(1); loadAdminApplications()" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Domiciles</option>
                  <option value="RAJASTHAN">Rajasthan</option>
                  <option value="OUT_OF_RAJASTHAN">Out of Rajasthan</option>
                </select>
                <select [ngModel]="adminAppTrashFilter()" (ngModelChange)="adminAppTrashFilter.set($event); adminAppPage.set(1); loadAdminApplications()" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="active">Active Only</option>
                  <option value="deleted">Trash (Deleted)</option>
                  <option value="all">All</option>
                </select>
                <select [(ngModel)]="adminAppSortBy" (ngModelChange)="loadAdminApplications()" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="submitted_at">Sort: Submitted Date</option>
                  <option value="application_no">Sort: App No</option>
                  <option value="full_name">Sort: Student Name</option>
                  <option value="total_fee">Sort: Total Fee</option>
                  <option value="ai_total_tokens">Sort: AI Tokens</option>
                  <option value="ai_google_cost_usd">Sort: Cloud Cost</option>
                  <option value="status">Sort: Status</option>
                </select>
                <select [ngModel]="adminAppCourseFilter()" (ngModelChange)="adminAppCourseFilter.set($event)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Courses</option>
                  @for (c of adminMasters()?.courses ?? []; track c.id) {
                    <option [value]="c.code">{{ c.code }}</option>
                  }
                </select>
                <select [ngModel]="adminAppStreamFilter()" (ngModelChange)="adminAppStreamFilter.set($event)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Streams</option>
                  @for (s of adminMasters()?.streams ?? []; track s.id) {
                    <option [value]="s.code">{{ s.code }}</option>
                  }
                </select>
                <select [ngModel]="adminAppGenderFilter()" (ngModelChange)="adminAppGenderFilter.set($event)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Genders</option>
                  @for (g of adminMasters()?.genders ?? []; track g.id) {
                    <option [value]="g.label">{{ g.label }}</option>
                  }
                </select>
                <button type="button" (click)="adminAppSortDir = adminAppSortDir === 'asc' ? 'desc' : 'asc'; loadAdminApplications()" class="px-2.5 py-1.5 border rounded-lg bg-slate-50 font-bold cursor-pointer">
                  {{ adminAppSortDir.toUpperCase() }}
                </button>
                <button type="button" (click)="exportAdminApplicationsExcel()" class="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer">Export Excel</button>
                <button type="button" (click)="openCustomExportModal()" class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer">Custom Export</button>
                <button type="button" (click)="exportAdminApplicationsCsv()" class="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">Export CSV</button>
              </div>
            </div>

            @if (adminAppCostSummary(); as cs) {
              <div class="p-3.5 rounded-xl bg-gradient-to-r from-emerald-50 via-slate-50 to-indigo-50 border border-emerald-200 grid sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
                <div>
                  <div class="text-[10px] font-bold uppercase text-slate-500">All Form Flows Tokens</div>
                  <div class="text-sm font-black text-slate-900">{{ cs.total_tokens }} tok</div>
                  <div class="text-[10px] text-slate-600">In: {{ cs.total_prompt_tokens }} · Out: {{ cs.total_completion_tokens }}</div>
                </div>
                <div>
                  <div class="text-[10px] font-bold uppercase text-emerald-700">Our Actual Cost</div>
                  <div class="text-sm font-black text-emerald-800">&#36;{{ (+cs.actual_cost_usd).toFixed(5) }}</div>
                  <div class="text-[10px] font-bold text-emerald-700">Rs. {{ (+cs.actual_cost_inr).toFixed(2) }}</div>
                </div>
                @for (pk of ['google', 'amazon', 'meta', 'microsoft']; track pk) {
                  @if (cs.provider_totals?.[pk]; as pt) {
                    <div>
                      <div class="text-[10px] font-bold uppercase text-slate-500">{{ pt.provider }} Cost</div>
                      <div class="text-sm font-black text-slate-900">&#36;{{ (+pt.total_cost_usd).toFixed(5) }}</div>
                      <div class="text-[10px] text-emerald-700 font-semibold">Rs. {{ (+pt.total_cost_inr).toFixed(2) }} · Save {{ pt.savings_percent }}%</div>
                    </div>
                  }
                }
              </div>
            }

            <div class="overflow-x-auto">
              <table class="w-full text-xs text-left">
                <thead class="bg-slate-50 border-b text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th class="p-2.5">Student &amp; OTR</th>
                    <th class="p-2.5">Application No.</th>
                    <th class="p-2.5">Course &amp; Stream</th>
                    <th class="p-2.5">Domicile &amp; Gender</th>
                    <th class="p-2.5">Fee</th>
                    <th class="p-2.5">AI Tokens &amp; Form Costing (G/A/M/MS)</th>
                    <th class="p-2.5">Status &amp; Enrollment</th>
                    <th class="p-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  @for (a of filteredAdminApplications(); track a.id) {
                    <tr class="border-b hover:bg-slate-50" [class]="a.is_deleted ? 'bg-rose-50/70 opacity-75' : ''">
                      <td class="p-2.5">
                        <div class="flex items-center gap-2.5">
                          <img [src]="a.photo_url" alt="" class="w-9 h-9 rounded-lg object-cover border bg-slate-100 shrink-0" />
                          <div>
                            <div class="font-bold text-slate-900">{{ a.full_name }}</div>
                            <div class="font-mono text-[11px] text-slate-500">{{ a.otr_number }}</div>
                          </div>
                        </div>
                      </td>
                      <td class="p-2.5">
                        <div class="font-mono font-bold text-indigo-700">{{ a.application_no }}</div>
                        <div class="text-[11px] text-slate-500">AY {{ a.academic_year }}</div>
                        <span class="inline-flex mt-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[9px]">{{ a.submission_mode === 'AI' ? 'APPLY WITH AI' : 'APPLY SELF' }}</span>
                      </td>
                      <td class="p-2.5">
                        <div class="font-semibold text-slate-900">{{ a.course_code }} — {{ a.course_name }}</div>
                        <div class="text-[11px] text-slate-500">Stream {{ a.stream_code }} · {{ a.subjects?.length || 0 }} subject(s)</div>
                      </td>
                      <td class="p-2.5">
                        <div class="font-semibold">{{ a.domicile_type }}</div>
                        <div class="text-[11px] text-slate-500">{{ a.gender_label }}</div>
                      </td>
                      <td class="p-2.5">
                        @if (a.is_fee_exempt) {
                          <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">₹0.00 Free</span>
                        } @else {
                          <span class="font-mono font-bold text-slate-900">₹{{ a.total_fee }}</span>
                        }
                        @if ((a.late_fee || 0) > 0) {
                          <div class="text-[10px] font-bold text-amber-700 mt-0.5">+ ₹{{ a.late_fee }} Late Fee</div>
                        }
                      </td>
                      <td class="p-2.5 min-w-[205px]">
                        @if (a.ai_costing; as ac) {
                          <div class="font-bold text-slate-900">{{ ac.total_tokens }} tok <span class="text-[10px] font-normal text-slate-500">({{ ac.total_flows }} flows)</span></div>
                          <div class="text-[10px] text-slate-500">In {{ ac.prompt_tokens }} · Out {{ ac.completion_tokens }}</div>
                          <div class="text-[10px] font-bold text-emerald-700 mt-0.5">
                            Ours: &#36;{{ (+ac.actual_cost_usd).toFixed(5) }} (Rs.{{ (+ac.actual_cost_inr).toFixed(2) }}) · Save {{ ac.net_savings_percent }}%
                          </div>
                          @if (ac.total_tokens > 0 && ac.provider_costs; as pc) {
                            <div class="text-[10px] text-slate-600 font-mono mt-0.5 space-x-1">
                              <span>G:&#36;{{ (+pc.google?.cost_usd).toFixed(5) }}</span>
                              <span>A:&#36;{{ (+pc.amazon?.cost_usd).toFixed(5) }}</span>
                              <span>M:&#36;{{ (+pc.meta?.cost_usd).toFixed(5) }}</span>
                              <span>MS:&#36;{{ (+pc.microsoft?.cost_usd).toFixed(5) }}</span>
                            </div>
                          }
                        } @else {
                          <span class="text-[11px] text-slate-400">0 tokens</span>
                        }
                      </td>
                      <td class="p-2.5">
                        <span [class]="a.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : a.status === 'REJECTED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'" class="px-2 py-0.5 rounded-full font-bold text-[10px]">
                          {{ a.status }}
                        </span>
                        @if (a.enrollment_no) {
                          <div class="font-mono text-[11px] font-bold text-emerald-700 mt-1">{{ a.enrollment_no }}</div>
                        }
                      </td>
                      <td class="p-2.5">
                        <div class="flex items-center justify-end gap-1.5">
                          <app-action-icon kind="view" tooltip="Inspect Application & Docs" (pressed)="inspectAdminApplication(a.id)" />
                          @if (!a.is_deleted) {
                            @if (a.status !== 'APPROVED') {
                              <app-action-icon kind="approve" tooltip="Approve & Issue Enrollment" (pressed)="decideAdminApplication(a.id, 'APPROVED')" />
                            }
                            @if (a.status !== 'REJECTED') {
                              <app-action-icon kind="reject" tooltip="Reject Application" (pressed)="decideAdminApplication(a.id, 'REJECTED')" />
                            }
                            <app-action-icon kind="delete" tooltip="Soft Delete Application" (pressed)="softDeleteAdminApplication(a.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore Application" (pressed)="restoreAdminApplication(a.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="8" class="p-6 text-center text-slate-400">No student applications match the current filters.</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>

            <app-pagination-bar
              [total]="adminAppTotal()"
              [page]="adminAppPage()"
              [pageSize]="adminAppPageSize()"
              [totalPages]="adminAppTotalPages()"
              (pageChange)="adminAppPage.set($event); loadAdminApplications()"
              (pageSizeChange)="adminAppPageSize.set($event); adminAppPage.set(1); loadAdminApplications()"
            />
          </div>

          @if (selectedAdminApp(); as detail) {
            <div class="bg-white rounded-2xl border border-indigo-200 p-6 shadow-sm space-y-4">
              <div class="flex flex-wrap justify-between items-start gap-3 border-b pb-3">
                <div>
                  <span class="text-[11px] font-bold uppercase text-indigo-600">Application Inspection</span>
                  <h4 class="font-bold text-slate-900 text-base">{{ detail.application.application_no }} — {{ detail.profile.full_name }} ({{ detail.profile.otr_number }})</h4>
                  <p class="text-xs text-slate-500">{{ detail.application.course.code }} · Stream {{ detail.application.stream.code }} · {{ detail.application.submission_mode === 'AI' ? 'Apply with AI' : 'Apply self' }} · Enrollment: {{ detail.application.enrollment_no || 'Pending' }}</p>
                </div>
                <button type="button" (click)="selectedAdminApp.set(null)" class="px-3 py-1 rounded-lg border text-xs font-bold cursor-pointer">Close Inspector</button>
              </div>

              <div class="grid md:grid-cols-3 gap-4 text-xs">
                <div class="p-3.5 rounded-xl bg-slate-50 border space-y-1.5">
                  <div class="font-bold text-slate-800 uppercase text-[10px]">Student Profile &amp; KYC</div>
                  <div><strong>Father:</strong> {{ detail.profile.father_name }}</div>
                  <div><strong>Mother:</strong> {{ detail.profile.mother_name }}</div>
                  <div><strong>DOB / Gender:</strong> {{ detail.profile.dob }} · {{ detail.profile.gender }}</div>
                  <div><strong>Domicile:</strong> {{ detail.profile.domicile_type }}</div>
                  <div><strong>ID:</strong> {{ detail.profile.id_doc_type || 'JAN_AADHAAR' }} ({{ detail.profile.id_doc_number_masked || detail.profile.jan_aadhaar_id }})</div>
                  <div><strong>Address:</strong> {{ detail.profile.address }}</div>
                  <div><strong>Bank:</strong> {{ detail.profile.bank_summary }}</div>
                </div>

                <div class="p-3.5 rounded-xl bg-slate-50 border space-y-2">
                  <div class="font-bold text-slate-800 uppercase text-[10px]">Subjects &amp; Fee Breakdown</div>
                  <div class="space-y-1">
                    @for (sub of detail.subjects; track sub.code) {
                      <div class="flex justify-between">
                        <span>{{ sub.code }} - {{ sub.name }} ({{ sub.applied_type }})</span>
                        <span class="font-mono font-bold">₹{{ sub.fee_charged }}</span>
                      </div>
                    }
                  </div>
                  @if ((detail.application.late_fee || 0) > 0) {
                    <div class="pt-1 flex justify-between text-amber-800 font-semibold">
                      <span>Late Fee ({{ detail.application.fee_window_status || 'LATE_FEE_WINDOW' }})</span>
                      <span class="font-mono">₹{{ detail.application.late_fee }}</span>
                    </div>
                  }
                  <div class="border-t pt-2 flex justify-between font-bold text-slate-900">
                    <span>Total Fee {{ detail.application.is_fee_exempt ? '(Rajasthan Female Free)' : '' }}</span>
                    <span class="font-mono">₹{{ detail.application.total_fee }}</span>
                  </div>
                </div>

                <div class="p-3.5 rounded-xl bg-slate-50 border space-y-2">
                  <div class="font-bold text-slate-800 uppercase text-[10px]">Uploaded Verification Documents</div>
                  @for (doc of detail.documents; track doc.id) {
                    <div class="flex items-center justify-between gap-2 p-2 rounded-lg bg-white border">
                      <div class="truncate">
                        <div class="font-bold">{{ doc.doc_category }}</div>
                        <div class="text-[11px] text-slate-500 truncate">{{ doc.file_name }}</div>
                      </div>
                      <a [href]="doc.presigned_url" target="_blank" class="px-2 py-1 rounded bg-indigo-50 text-indigo-700 font-bold shrink-0">View</a>
                    </div>
                  } @empty {
                    <p class="text-slate-400">No attached documents found.</p>
                  }
                </div>
              </div>

              @if (detail.ai_costing; as fc) {
                <div class="p-4 rounded-xl bg-slate-50 border border-indigo-200 space-y-3 text-xs">
                  <div class="flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <div class="font-extrabold text-slate-900 text-sm">Form-Filling AI Token Costing &amp; Cloud Comparison (Google vs Amazon vs Meta vs Microsoft)</div>
                      <div class="text-[11px] text-slate-500">Tokens &amp; exact cost for every AI workflow executed during this student's OTR &amp; application form.</div>
                    </div>
                    <span class="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-[11px]">
                      Profit / Saved vs Avg Cloud: Rs. {{ (+fc.net_savings_inr).toFixed(2) }} ({{ fc.net_savings_percent }}%)
                    </span>
                  </div>
                  <div class="grid sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                    <div class="p-2.5 rounded-lg bg-white border">
                      <div class="text-[10px] text-slate-500 font-bold uppercase">Form AI Tokens</div>
                      <div class="font-black text-slate-900 text-sm">{{ fc.total_tokens }} tok</div>
                      <div class="text-[10px] text-slate-500">In {{ fc.prompt_tokens }} / Out {{ fc.completion_tokens }}</div>
                    </div>
                    <div class="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
                      <div class="text-[10px] text-emerald-700 font-bold uppercase">Our Cost ({{ fc.total_flows }} flows)</div>
                      <div class="font-black text-emerald-900 text-sm">&#36;{{ (+fc.actual_cost_usd).toFixed(5) }}</div>
                      <div class="text-[10px] font-bold text-emerald-700">Rs. {{ (+fc.actual_cost_inr).toFixed(2) }}</div>
                    </div>
                    @for (pk of ['google', 'amazon', 'meta', 'microsoft']; track pk) {
                      @if (fc.provider_costs?.[pk]; as pv) {
                        <div class="p-2.5 rounded-lg bg-white border">
                          <div class="flex justify-between items-center">
                            <span class="text-[10px] font-extrabold text-slate-800 uppercase">{{ pv.provider }}</span>
                            <span class="text-[9px] font-bold text-emerald-700">-{{ pv.savings_percent }}%</span>
                          </div>
                          <div class="font-black text-slate-900 text-sm">&#36;{{ (+pv.cost_usd).toFixed(5) }}</div>
                          <div class="text-[10px] text-slate-500 truncate" [title]="(pv.equivalent_models || []).join(', ')">Rs. {{ (+pv.cost_inr).toFixed(2) }} · Save Rs. {{ (+pv.savings_inr).toFixed(2) }}</div>
                        </div>
                      }
                    }
                  </div>
                  <div class="overflow-x-auto bg-white border rounded-lg">
                    <table class="w-full text-left text-[11px]">
                      <thead class="bg-slate-100 text-slate-700">
                        <tr>
                          <th class="p-2">Flow / Step</th>
                          <th class="p-2">Tier</th>
                          <th class="p-2">Model Used</th>
                          <th class="p-2">In Tok</th>
                          <th class="p-2">Out Tok</th>
                          <th class="p-2">Total Tok</th>
                          <th class="p-2">Ours</th>
                          <th class="p-2">Google</th>
                          <th class="p-2">Amazon</th>
                          <th class="p-2">Meta</th>
                          <th class="p-2">Microsoft</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-slate-200">
                        @for (fl of fc.flows || []; track fl.id) {
                          <tr>
                            <td class="p-2 font-semibold">{{ fl.step_name }}</td>
                            <td class="p-2 font-bold">{{ fl.ai_tier }}</td>
                            <td class="p-2 font-mono">{{ fl.model_used }}</td>
                            <td class="p-2">{{ fl.prompt_tokens }}</td>
                            <td class="p-2">{{ fl.completion_tokens }}</td>
                            <td class="p-2 font-bold">{{ fl.total_tokens }}</td>
                            <td class="p-2 font-bold text-emerald-700">&#36;{{ (+fl.actual_cost_usd).toFixed(5) }}</td>
                            <td class="p-2 font-mono">&#36;{{ (+fl.google_cost_usd).toFixed(5) }}</td>
                            <td class="p-2 font-mono">&#36;{{ (+fl.amazon_cost_usd).toFixed(5) }}</td>
                            <td class="p-2 font-mono">&#36;{{ (+fl.meta_cost_usd).toFixed(5) }}</td>
                            <td class="p-2 font-mono">&#36;{{ (+fl.microsoft_cost_usd).toFixed(5) }}</td>
                          </tr>
                        } @empty {
                          <tr><td colspan="11" class="p-3 text-center text-slate-400">No AI flow events logged for this form yet.</td></tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </div>
              }

              @if (!detail.application.is_deleted) {
                <div class="flex flex-wrap items-center gap-2 pt-2 border-t text-xs">
                  @if (detail.application.status === 'UNDER_REVIEW' || detail.application.status === 'APPROVED' || detail.application.status === 'REJECTED') {
                    <button
                      type="button"
                      (click)="beginAdminApplicationEdit(detail)"
                      class="px-4 py-2 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 font-bold cursor-pointer hover:bg-amber-200"
                    >
                      Edit &amp; Resubmit for Verification
                    </button>
                  }
                  <button
                    type="button"
                    (click)="runAdminAiInspect(detail.application.id)"
                    [disabled]="adminInspectBusy()"
                    class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {{ adminInspectBusy() ? 'Inspecting...' : 'Validate / Inspect with AI' }}
                  </button>
                  <input [(ngModel)]="adminAppDecisionRemarks" placeholder="Verification / Rejection Remarks..." class="flex-1 min-w-[220px] px-3 py-2 border rounded-lg" />
                  <button type="button" (click)="decideAdminApplication(detail.application.id, 'APPROVED', adminAppDecisionRemarks)" class="px-4 py-2 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer">Approve &amp; Issue Enrollment</button>
                  <button type="button" (click)="decideAdminApplication(detail.application.id, 'REJECTED', adminAppDecisionRemarks)" class="px-4 py-2 rounded-lg bg-rose-600 text-white font-bold cursor-pointer">Reject with Remarks</button>
                </div>
              }
              @if (adminAppEditing()) {
                <section class="rounded-xl border-2 border-amber-300 bg-amber-50/60 p-4 space-y-4 text-xs">
                  <div>
                    <h5 class="font-extrabold text-slate-900">Admin correction</h5>
                    <p class="text-slate-600">Saving updates the submitted record, recalculates fees, and returns it to the operator queue for verification. Sensitive ID and bank account numbers remain masked.</p>
                  </div>

                  <div class="grid md:grid-cols-3 gap-3">
                    <label class="space-y-1">
                      <span class="font-semibold">Full name</span>
                      <input [(ngModel)]="adminAppEditForm.full_name" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Father's name</span>
                      <input [(ngModel)]="adminAppEditForm.father_name" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Mother's name</span>
                      <input [(ngModel)]="adminAppEditForm.mother_name" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Date of birth</span>
                      <input [(ngModel)]="adminAppEditForm.dob" type="date" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Gender</span>
                      <select [(ngModel)]="adminAppEditForm.gender_id" class="w-full rounded-lg border px-2.5 py-2 bg-white">
                        @for (gender of adminMasters()?.genders ?? []; track gender.id) {
                          <option [ngValue]="gender.id">{{ gender.label }}</option>
                        }
                      </select>
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Domicile</span>
                      <select [(ngModel)]="adminAppEditForm.domicile_type" class="w-full rounded-lg border px-2.5 py-2 bg-white">
                        <option value="RAJASTHAN">Rajasthan</option>
                        <option value="OUT_OF_RAJASTHAN">Out of Rajasthan</option>
                      </select>
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Category</span>
                      <input [(ngModel)]="adminAppEditForm.category" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Mobile</span>
                      <input [(ngModel)]="adminAppEditForm.mobile" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Address line 1</span>
                      <input [(ngModel)]="adminAppEditForm.address_line1" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Address line 2</span>
                      <input [(ngModel)]="adminAppEditForm.address_line2" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">State</span>
                      <select
                        [(ngModel)]="adminAppEditForm.state_id"
                        (ngModelChange)="onAdminEditStateChange($event)"
                        class="w-full rounded-lg border px-2.5 py-2 bg-white"
                      >
                        @for (state of adminMasters()?.states ?? []; track state.id) {
                          <option [ngValue]="state.id">{{ state.name }}</option>
                        }
                      </select>
                    </label>
                    @if (adminEditStateIsRajasthan()) {
                      <label class="space-y-1">
                        <span class="font-semibold">Rajasthan district</span>
                        <select [(ngModel)]="adminAppEditForm.district_id" class="w-full rounded-lg border px-2.5 py-2 bg-white">
                          @for (district of adminMasters()?.rajasthan_districts ?? []; track district.id) {
                            <option [ngValue]="district.id">{{ district.name }}</option>
                          }
                        </select>
                      </label>
                    } @else {
                      <label class="space-y-1">
                        <span class="font-semibold">District</span>
                        <input [(ngModel)]="adminAppEditForm.district_name_other" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                      </label>
                    }
                    <label class="space-y-1">
                      <span class="font-semibold">Pincode</span>
                      <input [(ngModel)]="adminAppEditForm.pincode" maxlength="6" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Bank account holder</span>
                      <input [(ngModel)]="adminAppEditForm.bank_account_holder" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Bank name</span>
                      <input [(ngModel)]="adminAppEditForm.bank_name" class="w-full rounded-lg border px-2.5 py-2 bg-white" />
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Bank IFSC</span>
                      <input [(ngModel)]="adminAppEditForm.bank_ifsc" maxlength="11" class="w-full rounded-lg border px-2.5 py-2 bg-white uppercase" />
                    </label>
                  </div>

                  <div class="grid sm:grid-cols-2 gap-3">
                    <label class="space-y-1">
                      <span class="font-semibold">Course</span>
                      <select
                        [(ngModel)]="adminAppEditForm.course_id"
                        (ngModelChange)="onAdminEditCourseChange($event)"
                        class="w-full rounded-lg border px-2.5 py-2 bg-white"
                      >
                        @for (course of adminMasters()?.courses ?? []; track course.id) {
                          @if (course.is_active && !course.is_deleted) {
                            <option [ngValue]="course.id">{{ course.code }} — {{ course.name }}</option>
                          }
                        }
                      </select>
                    </label>
                    <label class="space-y-1">
                      <span class="font-semibold">Stream</span>
                      <select [(ngModel)]="adminAppEditForm.stream_id" class="w-full rounded-lg border px-2.5 py-2 bg-white">
                        @for (stream of adminMasters()?.streams ?? []; track stream.id) {
                          @if (stream.is_active && !stream.is_deleted) {
                            <option [ngValue]="stream.id">{{ stream.code }} — {{ stream.label }}</option>
                          }
                        }
                      </select>
                    </label>
                  </div>

                  <div class="grid md:grid-cols-2 gap-3">
                    <fieldset class="rounded-lg border bg-white p-3 space-y-2">
                      <legend class="px-1 font-bold">Course subjects</legend>
                      @for (subject of adminEditSubjects(); track subject.id) {
                        <label class="flex items-center gap-2">
                          <input
                            type="checkbox"
                            [checked]="adminAppEditForm.subject_ids.includes(subject.id)"
                            (change)="toggleAdminEditSubject(subject.id)"
                            class="accent-indigo-600"
                          />
                          <span>{{ subject.code }} — {{ subject.name }} ({{ subject.subject_type }})</span>
                        </label>
                      } @empty {
                        <p class="text-slate-500">No active subjects for this course.</p>
                      }
                    </fieldset>
                    <fieldset class="rounded-lg border bg-white p-3 space-y-2 max-h-56 overflow-y-auto">
                      <legend class="px-1 font-bold">Supporting documents</legend>
                      @for (doc of detail.available_documents; track doc.id) {
                        <label class="flex items-center gap-2">
                          <input
                            type="checkbox"
                            [checked]="adminAppEditForm.document_ids.includes(doc.id)"
                            (change)="toggleAdminEditDocument(doc.id)"
                            class="accent-indigo-600"
                          />
                          <span class="min-w-0">
                            <span class="block font-semibold">{{ doc.doc_category }}</span>
                            <span class="block truncate text-[10px] text-slate-500">{{ doc.file_name }}</span>
                          </span>
                        </label>
                      } @empty {
                        <p class="text-slate-500">No student documents are available.</p>
                      }
                    </fieldset>
                  </div>

                  <p class="rounded-lg bg-white/80 p-2 text-[11px] text-slate-600">
                    Fees are recalculated from the active course, selected subjects, student gender/domicile, and fee schedule. Account and identity numbers stay masked.
                  </p>
                  <label class="block space-y-1">
                    <span class="font-semibold">Admin correction note (required)</span>
                    <textarea [(ngModel)]="adminAppEditForm.remarks" rows="2" maxlength="500" class="w-full rounded-lg border px-2.5 py-2 bg-white" placeholder="Reason for the correction and resubmission"></textarea>
                  </label>
                  <div class="flex justify-end gap-2">
                    <button type="button" (click)="adminAppEditing.set(false)" [disabled]="adminAppEditBusy()" class="rounded-lg border bg-white px-3 py-2 font-semibold">Cancel</button>
                    <button
                      type="button"
                      (click)="editAndResubmitAdminApplication(detail.application.id)"
                      [disabled]="adminAppEditBusy()"
                      class="rounded-lg bg-indigo-700 px-4 py-2 font-bold text-white disabled:opacity-50"
                    >
                      {{ adminAppEditBusy() ? 'Resubmitting...' : 'Save & Resubmit to Operators' }}
                    </button>
                  </div>
                </section>
              }
              @if (adminAppAiResult(); as aiIns) {
                <div class="p-3.5 rounded-xl border bg-slate-50 text-xs space-y-2">
                  <div class="flex justify-between font-bold">
                    <span>AI Inspection Status: {{ aiIns.status }}</span>
                    <span>{{ aiIns.latency_ms }} ms</span>
                  </div>
                  <p class="text-slate-700 whitespace-pre-line">{{ aiIns.ai_summary }}</p>
                </div>
              }
            </div>
          }

          <!-- Custom Export Field Selection Modal -->
          @if (customExportModalOpen()) {
            <div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4" (click)="customExportModalOpen.set(false)">
              <div class="bg-white rounded-2xl border-2 border-indigo-400 shadow-2xl max-w-lg w-full p-5 space-y-4 text-xs" (click)="$event.stopPropagation()">
                <div class="flex items-center justify-between border-b pb-3">
                  <div>
                    <h4 class="font-extrabold text-slate-900 text-sm">Custom Export — Choose Fields</h4>
                    <p class="text-slate-500">Pick exact columns to download as Excel (.xls) or CSV.</p>
                  </div>
                  <button type="button" (click)="customExportModalOpen.set(false)" class="px-2.5 py-1 rounded-lg bg-slate-200 font-bold cursor-pointer">&times;</button>
                </div>
                <div class="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto p-1">
                  @for (col of availableExportColumns; track col.key) {
                    <label class="flex items-center gap-2 p-2 rounded-lg border bg-slate-50 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        [checked]="selectedExportFields().includes(col.key)"
                        (change)="toggleExportField(col.key)"
                        class="h-4 w-4 accent-indigo-600"
                      />
                      <span>{{ col.label }}</span>
                    </label>
                  }
                </div>
                <div class="flex flex-wrap justify-between items-center gap-2 pt-2 border-t">
                  <div class="flex gap-2">
                    <button type="button" (click)="selectAllExportFields(true)" class="px-2.5 py-1 rounded border font-semibold cursor-pointer">Select All</button>
                    <button type="button" (click)="selectAllExportFields(false)" class="px-2.5 py-1 rounded border font-semibold cursor-pointer">Clear</button>
                  </div>
                  <div class="flex gap-2">
                    <button type="button" (click)="runCustomExport('csv')" class="px-3.5 py-2 rounded-xl bg-slate-800 text-white font-bold cursor-pointer">Download CSV</button>
                    <button type="button" (click)="runCustomExport('excel')" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer">Download Excel (.xls)</button>
                  </div>
                </div>
              </div>
            </div>
          }
        </div>
      }

      <!-- TAB 2: FLOW INSPECTOR (READ + ADD NOTE + SOFT ARCHIVE/RESTORE) -->
      @if (activeTab() === 'flow') {
        <div class="grid lg:grid-cols-3 gap-6">
          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 class="font-bold text-slate-900 text-sm">Select Application or OTR Flow</h3>
            <div class="grid grid-cols-3 gap-1.5 text-xs">
              <input [ngModel]="flowEntSearch()" (ngModelChange)="flowEntSearch.set($event); flowEntPage.set(1)" placeholder="Search..." class="px-2 py-1.5 border rounded-lg" />
              <select [ngModel]="flowEntTypeFilter()" (ngModelChange)="flowEntTypeFilter.set($event); flowEntPage.set(1)" class="px-2 py-1.5 border rounded-lg bg-white">
                <option value="">All</option>
                <option value="APPLICATION">Apps</option>
                <option value="OTR">OTRs</option>
              </select>
              <select [ngModel]="flowTrashFilter()" (ngModelChange)="flowTrashFilter.set($event); flowEntPage.set(1)" class="px-2 py-1.5 border rounded-lg bg-white">
                <option value="active">Active</option>
                <option value="deleted">Trash</option>
                <option value="all">All</option>
              </select>
            </div>
            <div class="space-y-1.5 text-xs">
              @for (e of pagedFlowEntities().items; track e.entity_id) {
                <div class="p-2.5 rounded-lg border border-slate-200 flex justify-between items-center gap-2" [class]="e.is_deleted ? 'bg-rose-50/70' : 'hover:bg-indigo-50'">
                  <button type="button" (click)="loadTimeline(e.entity_type, e.entity_id)" class="text-left flex-1 cursor-pointer">
                    <div class="font-bold text-slate-900">{{ e.label }}</div>
                    <div class="text-[11px] text-slate-500">{{ e.entity_type }} {{ e.status ? '| ' + e.status : '' }}</div>
                  </button>
                  @if (e.entity_type === 'APPLICATION') {
                    <div class="flex items-center gap-1">
                      <app-action-icon kind="view" tooltip="View Flow Timeline" (pressed)="loadTimeline(e.entity_type, e.entity_id)" />
                      @if (!e.is_deleted) {
                        <app-action-icon kind="delete" tooltip="Soft Delete Application" (pressed)="softDeleteFlowApp(e.entity_id)" />
                      } @else {
                        <app-action-icon kind="restore" tooltip="Restore Application" (pressed)="restoreFlowApp(e.entity_id)" />
                      }
                    </div>
                  } @else {
                    <app-action-icon kind="view" tooltip="View OTR Timeline" (pressed)="loadTimeline(e.entity_type, e.entity_id)" />
                  }
                </div>
              }
            </div>
            <app-pagination-bar
              [total]="pagedFlowEntities().total"
              [page]="pagedFlowEntities().page"
              [pageSize]="pagedFlowEntities().pageSize"
              [totalPages]="pagedFlowEntities().totalPages"
              (pageChange)="flowEntPage.set($event)"
              (pageSizeChange)="flowEntPageSize.set($event); flowEntPage.set(1)"
            />
          </div>

          <div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div class="flex flex-wrap justify-between items-center gap-2">
              <h3 class="font-bold text-slate-900">AI + Human Timeline</h3>
              <div class="flex flex-wrap gap-2 text-xs">
                <input [ngModel]="stepSearch()" (ngModelChange)="stepSearch.set($event); stepPage.set(1)" placeholder="Search step..." class="px-2.5 py-1.5 border rounded-lg" />
                <select [ngModel]="stepActorFilter()" (ngModelChange)="stepActorFilter.set($event); stepPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Actors</option>
                  <option value="AI_AGENT">AI_AGENT</option>
                  <option value="OCR_ENGINE">OCR_ENGINE</option>
                  <option value="GUARDRAILS">GUARDRAILS</option>
                  <option value="STUDENT">STUDENT</option>
                  <option value="OPERATOR">OPERATOR</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
                <select [ngModel]="stepTrashFilter()" (ngModelChange)="stepTrashFilter.set($event); stepPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="active">Active</option>
                  <option value="deleted">Archived</option>
                  <option value="all">All</option>
                </select>
              </div>
            </div>

            @if (selectedFlowEntity) {
              <div class="flex gap-2 text-xs">
                <input [(ngModel)]="flowNoteInput" placeholder="Add Admin Audit Note to this timeline..." class="flex-1 px-3 py-1.5 border rounded-lg" />
                <button type="button" (click)="addNoteToFlow()" class="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">Add Note</button>
              </div>
            }

            <div class="space-y-3">
              @for (step of pagedFlowSteps().items; track step.id) {
                <div class="p-3.5 rounded-xl border border-slate-200 text-xs" [class]="step.is_deleted ? 'bg-rose-50 opacity-75' : 'bg-slate-50'">
                  <div class="flex flex-wrap justify-between items-center gap-2">
                    <span class="px-2 py-0.5 rounded bg-slate-900 text-white font-bold text-[10px]">{{ step.actor_type }}</span>
                    <span class="font-bold text-indigo-700">{{ step.step_name }}</span>
                    <span class="text-slate-500">{{ step.latency_ms ?? 0 }} ms</span>
                    @if (!step.is_deleted) {
                      <app-action-icon kind="delete" tooltip="Archive Audit Step" (pressed)="archiveAuditStep(step.id)" />
                    } @else {
                      <app-action-icon kind="restore" tooltip="Restore Audit Step" (pressed)="restoreAuditStep(step.id)" />
                    }
                  </div>
                  <div class="mt-1 text-slate-600 font-mono text-[11px]">Model: {{ step.model_used || 'N/A' }} | Trace: {{ step.trace_id }}</div>
                </div>
              } @empty {
                <p class="text-xs text-slate-400 py-8 text-center">Select an Application or OTR record on the left.</p>
              }
            </div>
            <app-pagination-bar
              [total]="pagedFlowSteps().total"
              [page]="pagedFlowSteps().page"
              [pageSize]="pagedFlowSteps().pageSize"
              [totalPages]="pagedFlowSteps().totalPages"
              (pageChange)="stepPage.set($event)"
              (pageSizeChange)="stepPageSize.set($event); stepPage.set(1)"
            />
          </div>
        </div>
      }

      <!-- TAB 3: MONITORING (WITH ARCHIVE / RESTORE) -->
      @if (activeTab() === 'monitoring' && metrics(); as m) {
        <div class="space-y-6">
          <div class="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div class="bg-white p-4 rounded-2xl border shadow-sm"><div class="text-xs text-slate-500">Total OTR Profiles</div><div class="text-2xl font-black mt-1">{{ m.kpis.total_otr_profiles }}</div></div>
            <div class="bg-white p-4 rounded-2xl border shadow-sm"><div class="text-xs text-slate-500">Total Applications</div><div class="text-2xl font-black text-indigo-700 mt-1">{{ m.kpis.total_applications }}</div></div>
            <div class="bg-white p-4 rounded-2xl border shadow-sm"><div class="text-xs text-slate-500">Approved Enrollments</div><div class="text-2xl font-black text-emerald-700 mt-1">{{ m.kpis.approved_enrollments }}</div></div>
            <div class="bg-white p-4 rounded-2xl border shadow-sm"><div class="text-xs text-slate-500">Pending Operator</div><div class="text-2xl font-black text-amber-600 mt-1">{{ m.kpis.pending_operator_review }}</div></div>
            <div class="bg-white p-4 rounded-2xl border shadow-sm"><div class="text-xs text-slate-500">Redis Store</div><div class="text-sm font-bold mt-2">{{ m.kpis.redis_mode }}</div></div>
          </div>

          @if (m.observability; as obs) {
            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div class="flex flex-wrap justify-between items-center gap-2">
                <h3 class="font-bold text-slate-900 text-sm">System Performance &amp; AI Audit Telemetry</h3>
                <span class="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                  Request Traces Captured: {{ obs.opentelemetry?.recent_spans_count || 0 }}
                </span>
              </div>
              <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div class="font-extrabold text-slate-900">Request Telemetry</div>
                  <div class="text-emerald-700 font-semibold mt-0.5">{{ obs.opentelemetry?.mode }}</div>
                  <div class="text-[11px] text-slate-500 mt-0.5">API Instrumented: {{ obs.opentelemetry?.fastapi_instrumented ? 'Yes' : 'No' }}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div class="font-extrabold text-slate-900">Workflow Trace Log</div>
                  <div class="font-semibold mt-0.5" [class]="obs.langsmith?.live_cloud_enabled ? 'text-emerald-700' : 'text-indigo-700'">{{ obs.langsmith?.mode }}</div>
                  <div class="text-[11px] text-slate-500 mt-0.5">Project: {{ obs.langsmith?.project }}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div class="font-extrabold text-slate-900">Prompt &amp; Timing Audit</div>
                  <div class="font-semibold mt-0.5" [class]="obs.langfuse?.live_enabled ? 'text-emerald-700' : 'text-indigo-700'">{{ obs.langfuse?.mode }}</div>
                  <div class="text-[11px] text-slate-500 mt-0.5 truncate">{{ obs.langfuse?.host }}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div class="font-extrabold text-slate-900">Automated Quality Checks</div>
                  <div class="text-emerald-700 font-semibold mt-0.5">{{ obs.deepeval?.mode }}</div>
                  <div class="text-[11px] text-slate-500 mt-0.5">Engine Ready: {{ obs.deepeval?.sdk_installed ? 'Yes' : 'No' }}</div>
                </div>
              </div>
            </div>
          }
        </div>
      }

      <!-- TAB 3A: AI COST & CLOUD BENCHMARK + MONITORING COST SECTION -->
      @if ((activeTab() === 'ai-costs' || activeTab() === 'monitoring') && aiCosts(); as ac) {
            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-5">
              <div class="flex flex-wrap justify-between items-center gap-3">
                <div>
                  <h3 class="font-bold text-slate-900 text-base">AI / LLM / SLM Cost Calculation, Token Consumption &amp; Cloud Comparison</h3>
                  <p class="text-xs text-slate-500 mt-0.5">
                    Per-request prompt/output tokens, day-wise breakdown, and same-tier cost comparison against Google, Meta, Microsoft, and Amazon equivalent models (1 USD = Rs. {{ ac.usd_to_inr }}).
                  </p>
                </div>
                <div class="flex flex-wrap gap-2 text-xs">
                  <button type="button" (click)="exportAiCostCsv()" class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700 cursor-pointer">Export Cost CSV</button>
                  <button type="button" (click)="loadAiCosts()" class="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold hover:bg-slate-800 cursor-pointer">Refresh Analytics</button>
                </div>
              </div>

              <!-- Day Presets, Date Range, Tier, Model & Search Filters -->
              <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-bold text-slate-700">Day Window:</span>
                  <button type="button" (click)="setAiCostDaysPreset(0)" [class]="aiCostDays() === 0 && !aiCostFromDate() ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 border'" class="px-2.5 py-1 rounded-lg font-semibold cursor-pointer">All Days</button>
                  <button type="button" (click)="setAiCostDaysPreset(1)" [class]="aiCostDays() === 1 ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 border'" class="px-2.5 py-1 rounded-lg font-semibold cursor-pointer">Today (1d)</button>
                  <button type="button" (click)="setAiCostDaysPreset(7)" [class]="aiCostDays() === 7 ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 border'" class="px-2.5 py-1 rounded-lg font-semibold cursor-pointer">Last 7 Days</button>
                  <button type="button" (click)="setAiCostDaysPreset(30)" [class]="aiCostDays() === 30 ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 border'" class="px-2.5 py-1 rounded-lg font-semibold cursor-pointer">Last 30 Days</button>
                  <div class="flex items-center gap-1.5 ml-auto">
                    <label class="text-slate-600 font-semibold">From:</label>
                    <input type="date" [ngModel]="aiCostFromDate()" (ngModelChange)="aiCostFromDate.set($event); aiCostDays.set(0); aiCostPage.set(1); loadAiCosts()" class="px-2 py-1 border rounded-lg bg-white" />
                    <label class="text-slate-600 font-semibold">To:</label>
                    <input type="date" [ngModel]="aiCostToDate()" (ngModelChange)="aiCostToDate.set($event); aiCostDays.set(0); aiCostPage.set(1); loadAiCosts()" class="px-2 py-1 border rounded-lg bg-white" />
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <select [ngModel]="aiCostTier()" (ngModelChange)="aiCostTier.set($event); aiCostPage.set(1); loadAiCosts()" class="px-2.5 py-1.5 border rounded-lg bg-white font-semibold">
                    <option value="">All Tiers (SLM + LLM + Vision)</option>
                    <option value="SLM">SLM (Small Language Model)</option>
                    <option value="LLM">LLM (Large Language Model)</option>
                    <option value="VISION_OCR">VISION_OCR (Multimodal / OCR)</option>
                  </select>
                  <select [ngModel]="aiCostModelFilter()" (ngModelChange)="aiCostModelFilter.set($event); aiCostPage.set(1); loadAiCosts()" class="px-2.5 py-1.5 border rounded-lg bg-white">
                    <option value="">All Models</option>
                    @for (mod of ac.available_models || []; track mod) {
                      <option [value]="mod">{{ mod }}</option>
                    }
                  </select>
                  <input [ngModel]="aiCostSearch()" (ngModelChange)="aiCostSearch.set($event); aiCostPage.set(1); loadAiCosts()" placeholder="Search step, model, tier, entity ID..." class="flex-1 min-w-[200px] px-3 py-1.5 border rounded-lg bg-white" />
                  <button type="button" (click)="resetAiCostFilters()" class="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold hover:bg-slate-100 cursor-pointer">Reset Filters</button>
                </div>
              </div>

              <!-- Token & Actual Cost KPI Summary -->
              <div class="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div class="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200">
                  <div class="text-indigo-700 font-semibold">AI Requests (Filtered)</div>
                  <div class="text-xl font-black text-indigo-950 mt-1">{{ ac.summary.total_requests }}</div>
                </div>
                <div class="p-3.5 rounded-xl bg-sky-50 border border-sky-200">
                  <div class="text-sky-700 font-semibold">Prompt / Input Tokens</div>
                  <div class="text-xl font-black text-sky-950 mt-1">{{ ac.summary.total_prompt_tokens }}</div>
                </div>
                <div class="p-3.5 rounded-xl bg-violet-50 border border-violet-200">
                  <div class="text-violet-700 font-semibold">Completion / Output Tokens</div>
                  <div class="text-xl font-black text-violet-950 mt-1">{{ ac.summary.total_completion_tokens }}</div>
                </div>
                <div class="p-3.5 rounded-xl bg-slate-100 border border-slate-300">
                  <div class="text-slate-700 font-semibold">Total Token Consumption</div>
                  <div class="text-xl font-black text-slate-900 mt-1">{{ ac.summary.total_tokens }}</div>
                </div>
                <div class="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300">
                  <div class="text-emerald-800 font-semibold">Current Stack Cost</div>
                  <div class="text-xl font-black text-emerald-900 mt-1">&#36;{{ (+ac.summary.actual_cost_usd).toFixed(5) }}</div>
                  <div class="text-[11px] font-bold text-emerald-700">Rs. {{ (+ac.summary.actual_cost_inr).toFixed(2) }}</div>
                </div>
              </div>

              <!-- What We Gain / Net Profit & Savings in Tokens and Amount -->
              @if (ac.summary.profit_summary; as prof) {
                <div class="p-4 rounded-xl bg-gradient-to-r from-emerald-50 via-teal-50 to-sky-50 border border-emerald-300 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div class="text-[10px] font-extrabold uppercase text-emerald-800">Net Profit / Cost Savings Retained</div>
                    <div class="text-xl font-black text-emerald-950 mt-0.5">&#36;{{ (+prof.net_profit_usd).toFixed(5) }} <span class="text-sm font-bold text-emerald-700">(Rs. {{ (+prof.net_profit_inr).toFixed(2) }})</span></div>
                    <div class="text-[11px] font-bold text-emerald-700">{{ prof.net_profit_percent }}% saved vs avg Google/Meta/MS/Amazon bill (Rs. {{ (+prof.avg_cloud_cost_inr).toFixed(2) }})</div>
                  </div>
                  <div>
                    <div class="text-[10px] font-extrabold uppercase text-slate-600">Peak Advantage Provider</div>
                    <div class="text-lg font-black text-slate-900 mt-0.5">vs {{ prof.peak_provider }}: Save &#36;{{ (+prof.peak_savings_usd).toFixed(5) }}</div>
                    <div class="text-[11px] font-bold text-emerald-700">Rs. {{ (+prof.peak_savings_inr).toFixed(2) }} ({{ prof.peak_savings_percent }}% lower)</div>
                  </div>
                  <div>
                    <div class="text-[10px] font-extrabold uppercase text-slate-600">Token Yield &amp; Value per 1K Tokens</div>
                    <div class="text-lg font-black text-indigo-900 mt-0.5">{{ prof.avg_tokens_per_request }} tok / req</div>
                    <div class="text-[11px] text-slate-600">Saved per 1K tokens: &#36;{{ (+prof.savings_per_1k_tokens_usd).toFixed(5) }} (Rs. {{ (+prof.savings_per_1k_tokens_inr).toFixed(3) }})</div>
                  </div>
                  <div>
                    <div class="text-[10px] font-extrabold uppercase text-slate-600">Free Token Capacity per Re. 1 Saved</div>
                    <div class="text-lg font-black text-slate-900 mt-0.5">{{ prof.tokens_per_inr_saved }} tokens / Re.</div>
                    <div class="text-[11px] text-slate-600">Processed locally across {{ ac.summary.total_tokens }} total tokens</div>
                  </div>
                </div>
              }

              <!-- Same-Tier Cloud Provider Benchmark Cards: Google, Meta, Microsoft, Amazon -->
              <div>
                <div class="text-xs font-extrabold text-slate-800 mb-2">Same-Level Cloud Model Cost Comparison (Google vs Meta vs Microsoft vs Amazon)</div>
                <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  @for (pk of ['google', 'meta', 'microsoft', 'amazon']; track pk) {
                    @if (ac.summary.provider_totals?.[pk]; as prov) {
                      <div class="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1">
                        <div class="flex items-center justify-between">
                          <span class="font-black text-slate-900 text-sm">{{ prov.provider }}</span>
                          <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">Save {{ prov.savings_percent }}%</span>
                        </div>
                        <div class="text-[11px] text-slate-500 truncate" [title]="(prov.equivalent_models || []).join(', ')">
                          Model: {{ (prov.equivalent_models || []).join(', ') }}
                        </div>
                        <div class="text-lg font-black text-slate-900 pt-1">&#36;{{ (+prov.total_cost_usd).toFixed(5) }}</div>
                        <div class="text-[11px] text-slate-600">Rs. {{ (+prov.total_cost_inr).toFixed(2) }} · Est. Savings: Rs. {{ (+prov.savings_inr).toFixed(2) }}</div>
                      </div>
                    }
                  }
                </div>
              </div>

              <!-- Tier Breakdown Strip (SLM / LLM / VISION_OCR) -->
              <div class="grid md:grid-cols-3 gap-3 text-xs">
                @for (tb of ac.tier_breakdown || []; track tb.tier) {
                  <div class="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2">
                    <div>
                      <span class="px-2 py-0.5 rounded font-black text-[10px]" [class]="tb.tier === 'SLM' ? 'bg-indigo-100 text-indigo-800' : (tb.tier === 'LLM' ? 'bg-amber-100 text-amber-800' : 'bg-cyan-100 text-cyan-800')">{{ tb.tier }}</span>
                      <div class="font-bold text-slate-800 mt-1">{{ tb.requests }} req · {{ tb.total_tokens }} tokens</div>
                      <div class="text-[11px] text-slate-500">In: {{ tb.prompt_tokens }} · Out: {{ tb.completion_tokens }}</div>
                    </div>
                    <div class="text-right">
                      <div class="font-extrabold text-emerald-700">&#36;{{ (+tb.actual_cost_usd).toFixed(5) }}</div>
                      <div class="text-[10px] text-slate-500">Google: &#36;{{ (+tb.google_cost_usd).toFixed(5) }}</div>
                    </div>
                  </div>
                }
              </div>

              <!-- Day-Wise Cost & Token Summary Table -->
              <div class="space-y-2">
                <div class="text-xs font-extrabold text-slate-800">Day-Wise Token Consumption &amp; Provider Cost Breakdown</div>
                <div class="overflow-x-auto border rounded-xl">
                  <table class="w-full text-left text-xs">
                    <thead class="bg-slate-100 text-slate-700">
                      <tr>
                        <th class="p-2.5">Date</th>
                        <th class="p-2.5">Requests (SLM/LLM/Vis)</th>
                        <th class="p-2.5">Prompt Tokens</th>
                        <th class="p-2.5">Output Tokens</th>
                        <th class="p-2.5">Total Tokens</th>
                        <th class="p-2.5">Avg Latency</th>
                        <th class="p-2.5">Actual Cost</th>
                        <th class="p-2.5">Google</th>
                        <th class="p-2.5">Meta</th>
                        <th class="p-2.5">Microsoft</th>
                        <th class="p-2.5">Amazon</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-200">
                      @for (d of ac.daily_breakdown || []; track d.date) {
                        <tr class="hover:bg-slate-50">
                          <td class="p-2.5 font-mono font-bold">{{ d.date }}</td>
                          <td class="p-2.5">{{ d.requests }} <span class="text-slate-500">({{ d.slm_requests }}/{{ d.llm_requests }}/{{ d.vision_requests }})</span></td>
                          <td class="p-2.5">{{ d.prompt_tokens }}</td>
                          <td class="p-2.5">{{ d.completion_tokens }}</td>
                          <td class="p-2.5 font-bold">{{ d.total_tokens }}</td>
                          <td class="p-2.5">{{ d.avg_latency_ms }} ms</td>
                          <td class="p-2.5 font-bold text-emerald-700">&#36;{{ (+d.actual_cost_usd).toFixed(5) }} (Rs.{{ (+d.actual_cost_inr).toFixed(2) }})</td>
                          <td class="p-2.5 font-mono">&#36;{{ (+d.google_cost_usd).toFixed(5) }}</td>
                          <td class="p-2.5 font-mono">&#36;{{ (+d.meta_cost_usd).toFixed(5) }}</td>
                          <td class="p-2.5 font-mono">&#36;{{ (+d.microsoft_cost_usd).toFixed(5) }}</td>
                          <td class="p-2.5 font-mono">&#36;{{ (+d.amazon_cost_usd).toFixed(5) }}</td>
                        </tr>
                      } @empty {
                        <tr><td colspan="11" class="p-4 text-center text-slate-500">No AI requests match the selected day window / filters.</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
              </div>

              <!-- Sortable Per-Request Token & Cost Table -->
              <div class="space-y-2">
                <div class="text-xs font-extrabold text-slate-800">Per-Request Token Consumption &amp; Equivalent Cloud Cost (Click Headers to Sort)</div>
                <div class="overflow-x-auto border rounded-xl">
                  <table class="w-full text-left text-xs">
                    <thead class="bg-slate-100 text-slate-700">
                      <tr>
                        <th (click)="toggleAiCostSort('created_at')" class="p-2.5 cursor-pointer select-none">Timestamp {{ icon(aiCostSortBy(), aiCostSortDir(), 'created_at') }}</th>
                        <th (click)="toggleAiCostSort('step_name')" class="p-2.5 cursor-pointer select-none">Flow / Step {{ icon(aiCostSortBy(), aiCostSortDir(), 'step_name') }}</th>
                        <th (click)="toggleAiCostSort('ai_tier')" class="p-2.5 cursor-pointer select-none">Tier {{ icon(aiCostSortBy(), aiCostSortDir(), 'ai_tier') }}</th>
                        <th (click)="toggleAiCostSort('model_used')" class="p-2.5 cursor-pointer select-none">Model {{ icon(aiCostSortBy(), aiCostSortDir(), 'model_used') }}</th>
                        <th (click)="toggleAiCostSort('prompt_tokens')" class="p-2.5 cursor-pointer select-none">In Tok {{ icon(aiCostSortBy(), aiCostSortDir(), 'prompt_tokens') }}</th>
                        <th (click)="toggleAiCostSort('completion_tokens')" class="p-2.5 cursor-pointer select-none">Out Tok {{ icon(aiCostSortBy(), aiCostSortDir(), 'completion_tokens') }}</th>
                        <th (click)="toggleAiCostSort('total_tokens')" class="p-2.5 cursor-pointer select-none">Total Tok {{ icon(aiCostSortBy(), aiCostSortDir(), 'total_tokens') }}</th>
                        <th (click)="toggleAiCostSort('latency_ms')" class="p-2.5 cursor-pointer select-none">Latency {{ icon(aiCostSortBy(), aiCostSortDir(), 'latency_ms') }}</th>
                        <th (click)="toggleAiCostSort('actual_cost_usd')" class="p-2.5 cursor-pointer select-none">Actual {{ icon(aiCostSortBy(), aiCostSortDir(), 'actual_cost_usd') }}</th>
                        <th (click)="toggleAiCostSort('google_cost_usd')" class="p-2.5 cursor-pointer select-none">Google {{ icon(aiCostSortBy(), aiCostSortDir(), 'google_cost_usd') }}</th>
                        <th class="p-2.5">Meta</th>
                        <th (click)="toggleAiCostSort('microsoft_cost_usd')" class="p-2.5 cursor-pointer select-none">Microsoft {{ icon(aiCostSortBy(), aiCostSortDir(), 'microsoft_cost_usd') }}</th>
                        <th class="p-2.5">Amazon</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-200">
                      @for (r of ac.requests?.items || []; track r.id) {
                        <tr class="hover:bg-slate-50">
                          <td class="p-2.5 font-mono text-[11px] whitespace-nowrap">{{ r.created_at | date:'short' }}</td>
                          <td class="p-2.5 font-semibold">{{ r.step_name }}</td>
                          <td class="p-2.5">
                            <span class="px-1.5 py-0.5 rounded font-bold text-[10px]" [class]="r.ai_tier === 'SLM' ? 'bg-indigo-100 text-indigo-800' : (r.ai_tier === 'LLM' ? 'bg-amber-100 text-amber-800' : 'bg-cyan-100 text-cyan-800')">{{ r.ai_tier }}</span>
                          </td>
                          <td class="p-2.5 font-mono text-[11px]">{{ r.model_used }}</td>
                          <td class="p-2.5">{{ r.prompt_tokens }}</td>
                          <td class="p-2.5">{{ r.completion_tokens }}</td>
                          <td class="p-2.5 font-bold">{{ r.total_tokens }}</td>
                          <td class="p-2.5">{{ r.latency_ms }} ms</td>
                          <td class="p-2.5 font-bold text-emerald-700">&#36;{{ (+r.actual_cost_usd).toFixed(5) }}</td>
                          <td class="p-2.5 font-mono" [title]="r.benchmarks?.google?.model">&#36;{{ (+r.google_cost_usd).toFixed(5) }}</td>
                          <td class="p-2.5 font-mono" [title]="r.benchmarks?.meta?.model">&#36;{{ (+r.meta_cost_usd).toFixed(5) }}</td>
                          <td class="p-2.5 font-mono" [title]="r.benchmarks?.microsoft?.model">&#36;{{ (+r.microsoft_cost_usd).toFixed(5) }}</td>
                          <td class="p-2.5 font-mono" [title]="r.benchmarks?.amazon?.model">&#36;{{ (+r.amazon_cost_usd).toFixed(5) }}</td>
                        </tr>
                      } @empty {
                        <tr><td colspan="13" class="p-4 text-center text-slate-500">No per-request AI cost records found.</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
                <app-pagination-bar
                  [total]="ac.requests?.total || 0"
                  [page]="ac.requests?.page || 1"
                  [pageSize]="ac.requests?.page_size || 10"
                  [totalPages]="ac.requests?.total_pages || 1"
                  (pageChange)="aiCostPage.set($event); loadAiCosts()"
                  (pageSizeChange)="aiCostPageSize.set($event); aiCostPage.set(1); loadAiCosts()" />
              </div>

              <!-- Same-Tier Reference Rates Table (per 1M tokens USD) -->
              <details class="text-xs border rounded-xl p-3 bg-slate-50">
                <summary class="font-bold text-slate-700 cursor-pointer">Reference Benchmark Rates (USD per 1M Input / Output Tokens across Same-Tier Models)</summary>
                <div class="grid md:grid-cols-3 gap-3 mt-3">
                  @for (tkey of ['SLM', 'LLM', 'VISION_OCR']; track tkey) {
                    <div class="bg-white p-3 rounded-lg border border-slate-200 space-y-1">
                      <div class="font-extrabold text-slate-900">{{ tkey }} Tier</div>
                      @for (pk of ['google', 'meta', 'microsoft', 'amazon']; track pk) {
                        @if (ac.model_catalog_rates?.[tkey]?.[pk]; as spec) {
                          <div class="flex justify-between text-[11px] text-slate-600">
                            <span><strong>{{ spec.provider }}</strong> ({{ spec.model }})</span>
                            <span class="font-mono">&#36;{{ spec.input_per_1m_usd }} / &#36;{{ spec.output_per_1m_usd }}</span>
                          </div>
                        }
                      }
                    </div>
                  }
                </div>
              </details>
            </div>
          }

      @if (activeTab() === 'monitoring' && metrics(); as m) {
        <div class="space-y-6">
          <div class="grid lg:grid-cols-2 gap-6">
            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div class="flex flex-wrap justify-between items-center gap-2">
                <h3 class="font-bold text-slate-900 text-sm">Model &amp; Agent Latency</h3>
                <input [ngModel]="perfSearch()" (ngModelChange)="perfSearch.set($event); perfPage.set(1)" placeholder="Search..." class="px-2.5 py-1 border rounded-lg text-xs" />
              </div>
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-100">
                  <tr>
                    <th (click)="togglePerfSort('model_or_agent')" class="p-2 cursor-pointer">Model {{ icon(perfSortKey(), perfSortDir(), 'model_or_agent') }}</th>
                    <th (click)="togglePerfSort('calls')" class="p-2 cursor-pointer">Calls {{ icon(perfSortKey(), perfSortDir(), 'calls') }}</th>
                    <th (click)="togglePerfSort('avg_latency_ms')" class="p-2 cursor-pointer">Avg ms {{ icon(perfSortKey(), perfSortDir(), 'avg_latency_ms') }}</th>
                    <th (click)="togglePerfSort('total_tokens')" class="p-2 cursor-pointer">Tokens {{ icon(perfSortKey(), perfSortDir(), 'total_tokens') }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200">
                  @for (p of pagedModelPerf().items; track p.model_or_agent) {
                    <tr><td class="p-2 font-mono">{{ p.model_or_agent }}</td><td class="p-2">{{ p.calls }}</td><td class="p-2">{{ p.avg_latency_ms }}</td><td class="p-2">{{ p.total_tokens }}</td></tr>
                  }
                </tbody>
              </table>
              <app-pagination-bar [total]="pagedModelPerf().total" [page]="pagedModelPerf().page" [pageSize]="pagedModelPerf().pageSize" [totalPages]="pagedModelPerf().totalPages" (pageChange)="perfPage.set($event)" (pageSizeChange)="perfPageSize.set($event); perfPage.set(1)" />
            </div>

            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div class="flex flex-wrap justify-between items-center gap-2">
                <h3 class="font-bold text-slate-900 text-sm">Activities &amp; Sessions</h3>
                <div class="flex gap-2 text-xs">
                  <input [ngModel]="actSearch()" (ngModelChange)="actSearch.set($event); actPage.set(1)" placeholder="Search..." class="px-2 py-1 border rounded-lg" />
                  <select [ngModel]="actTrashFilter()" (ngModelChange)="actTrashFilter.set($event); refreshMetrics()" class="px-2 py-1 border rounded-lg bg-white">
                    <option value="active">Active</option>
                    <option value="deleted">Archived</option>
                    <option value="all">All</option>
                  </select>
                </div>
              </div>
              <div class="space-y-2 text-xs">
                @for (u of m.active_user_sessions; track u.user_id) {
                  <div class="p-2 rounded-lg bg-emerald-50 border border-emerald-200 flex justify-between">
                    <span><strong>{{ u.email }}</strong> ({{ u.role }})</span>
                    <span class="text-emerald-700">{{ u.last_seen | date:'shortTime' }}</span>
                  </div>
                }
                @for (a of pagedActivities().items; track a.id) {
                  <div class="p-2 rounded border flex justify-between items-center" [class]="a.is_deleted ? 'bg-rose-50 opacity-75' : 'bg-slate-50'">
                    <span>[{{ a.actor_type }}] {{ a.step_name }}</span>
                    @if (!a.is_deleted) {
                      <app-action-icon kind="delete" tooltip="Archive Activity" (pressed)="archiveAuditStep(a.id, true)" />
                    } @else {
                      <app-action-icon kind="restore" tooltip="Restore Activity" (pressed)="restoreAuditStep(a.id, true)" />
                    }
                  </div>
                }
              </div>
              <app-pagination-bar [total]="pagedActivities().total" [page]="pagedActivities().page" [pageSize]="pagedActivities().pageSize" [totalPages]="pagedActivities().totalPages" (pageChange)="actPage.set($event)" (pageSizeChange)="actPageSize.set($event); actPage.set(1)" />
            </div>
          </div>
        </div>
      }

      <!-- TAB 4: JAN AADHAAR (CRUD + TEST OTP + MOCK JSON VIEWER + RESET) -->
      @if (activeTab() === 'janaadhaar') {
        <div class="grid lg:grid-cols-12 gap-6 items-start">
          <div class="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-bold text-slate-900">Jan Aadhaar API vs Mock Data &amp; Credential Vault</h3>
              <span [class]="jaConfig.mode === 'LIVE_API' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'" class="px-2.5 py-1 rounded-full text-[11px] font-bold">
                Active: {{ jaConfig.mode }}
              </span>
            </div>
            <div class="flex gap-3">
              <button type="button" (click)="jaConfig.mode = 'MOCK_DATA'" [class]="jaConfig.mode === 'MOCK_DATA' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-700'" class="px-4 py-2 rounded-lg text-xs font-bold cursor-pointer">MOCK_DATA Mode (Sample JSON)</button>
              <button type="button" (click)="jaConfig.mode = 'LIVE_API'" [class]="jaConfig.mode === 'LIVE_API' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'" class="px-4 py-2 rounded-lg text-xs font-bold cursor-pointer">LIVE_API Mode (Real Govt Endpoint)</button>
            </div>
            <div class="space-y-3 text-xs">
              <div><label class="block font-semibold mb-1">API Base URL</label><input [(ngModel)]="jaConfig.api_base_url" class="w-full px-3 py-2 border rounded-lg" /></div>
              <div class="grid sm:grid-cols-2 gap-3">
                <div><label class="block font-semibold mb-1">Client ID</label><input [(ngModel)]="jaConfig.client_id" class="w-full px-3 py-2 border rounded-lg" /></div>
                <div><label class="block font-semibold mb-1">Timeout (ms)</label><input type="number" [(ngModel)]="jaConfig.timeout_ms" class="w-full px-3 py-2 border rounded-lg" /></div>
              </div>
              <div><label class="block font-semibold mb-1">API Key (Current: {{ jaConfig.api_key_masked || 'Not Set' }})</label><input [(ngModel)]="jaApiKeyInput" type="password" placeholder="Enter new API key (used in LIVE_API mode)" class="w-full px-3 py-2 border rounded-lg" /></div>
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" (click)="saveJanAadhaar()" class="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">Save Settings</button>
              <button type="button" (click)="resetJanAadhaar()" class="px-4 py-2 rounded-lg border border-rose-300 text-rose-700 text-xs font-bold cursor-pointer">Reset to Default Mock</button>
            </div>

            <!-- Interactive Test Send OTP -> Submit OTP Simulator -->
            <div class="pt-4 border-t space-y-3 text-xs">
              <div class="font-bold text-slate-900">Test Complete Jan Aadhaar OTP &amp; Fetch Flow ({{ jaConfig.mode }})</div>
              <div class="flex flex-wrap gap-2">
                <input [(ngModel)]="jaTestId" maxlength="10" placeholder="10-digit Jan Aadhaar e.g. 8492017463" class="flex-1 min-w-[160px] px-3 py-2 border rounded-lg font-mono" />
                <button type="button" (click)="testJanAadhaarSendOtp()" class="px-3.5 py-2 rounded-lg bg-indigo-600 text-white font-bold cursor-pointer">1. Send OTP</button>
                <button type="button" (click)="testJanAadhaarSync()" class="px-3.5 py-2 rounded-lg bg-slate-700 text-white font-bold cursor-pointer">Direct Sync</button>
              </div>
              @if (jaTestOtpPrompt()) {
                <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                  <div class="font-bold text-amber-900">{{ jaTestOtpPrompt() }}</div>
                  <div class="flex flex-wrap gap-2">
                    <input [(ngModel)]="jaTestOtpInput" maxlength="6" placeholder="Enter OTP" class="px-3 py-1.5 border rounded-lg font-mono bg-white w-36" />
                    <button type="button" (click)="testJanAadhaarVerifyOtp()" class="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer">2. Submit OTP &amp; Fetch</button>
                  </div>
                </div>
              }
              @if (jaTestResult(); as jr) {
                <div class="p-3 rounded-xl border text-[11px] space-y-1" [class]="jr.verified ? 'bg-emerald-50 border-emerald-200 text-emerald-950' : 'bg-rose-50 border-rose-200 text-rose-900'">
                  <div class="font-bold">Mode: {{ jr.mode }} · Verified: {{ jr.verified }} · Latency: {{ jr.latency_ms }} ms</div>
                  @if (jr.profile) {
                    <div><strong>Name:</strong> {{ jr.profile.full_name }} · <strong>DOB:</strong> {{ jr.profile.dob }} · <strong>Gender:</strong> {{ jr.profile.gender_code }}</div>
                    <div><strong>Address:</strong> {{ jr.profile.address_line1 }} ({{ jr.profile.district_name }})</div>
                    <div><strong>Bank:</strong> {{ jr.profile.bank_name }} · {{ jr.profile.bank_ifsc }}</div>
                  } @else if (jr.error) {
                    <div>{{ jr.error }}</div>
                  }
                </div>
              }
            </div>
          </div>

          <div class="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="font-bold text-slate-900 text-sm">Sample Mock Data Records</h3>
                <p class="text-[11px] text-slate-500">Loaded from <code class="font-mono text-indigo-700">{{ jaConfig.mock_source_file || 'documents/jan_aadhar_sample_mock_data.json' }}</code></p>
              </div>
              <span class="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[11px] font-bold">
                {{ (jaConfig.mock_samples || []).length }} Samples
              </span>
            </div>
            <div class="max-h-[430px] overflow-y-auto space-y-2 text-xs">
              @for (s of jaConfig.mock_samples || []; track s.jan_id) {
                <div class="p-3 rounded-xl border bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div class="font-mono font-bold text-indigo-700">{{ s.jan_id }} <span class="text-slate-500 font-sans">({{ s.app_code }})</span></div>
                    <div class="font-semibold text-slate-900">{{ s.primary_name }} · {{ s.gender }} · DOB {{ s.dob }}</div>
                    <div class="text-[11px] text-slate-500">{{ s.members?.length || 1 }} family member(s) · {{ s.bank }}</div>
                  </div>
                  <button type="button" (click)="jaTestId = s.jan_id; testJanAadhaarSendOtp()" class="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer shrink-0">
                    Load &amp; Send OTP
                  </button>
                </div>
              }
            </div>
          </div>
        </div>
      }

      <!-- TAB 4B: REDIS CACHE SYSTEM SETTINGS (HOST/PORT/DB/TTL & KEY INSPECTOR) -->
      @if (activeTab() === 'redis') {
        <div class="space-y-6">
          <div class="grid lg:grid-cols-2 gap-6">
            <div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 class="font-bold text-slate-900 text-base">Redis Cache System Settings</h3>
                  <p class="text-[11px] text-slate-500">Configure Host, Port, DB Index, TLS, Auth, TTLs, Timeouts &amp; live reload without server restart.</p>
                </div>
                @if (redisRuntime(); as rt) {
                  <span [class]="rt.is_fake_redis ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-emerald-100 text-emerald-800 border-emerald-200'" class="px-2.5 py-1 rounded-full text-[11px] font-bold border">
                    {{ rt.active_backend }}
                  </span>
                }
              </div>

              <div class="flex flex-wrap gap-2">
                <button type="button" (click)="redisForm.mode = 'AUTO_FALLBACK'" [class]="redisForm.mode === 'AUTO_FALLBACK' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'" class="px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer">AUTO_FALLBACK</button>
                <button type="button" (click)="redisForm.mode = 'LIVE_REDIS'" [class]="redisForm.mode === 'LIVE_REDIS' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'" class="px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer">LIVE_REDIS</button>
                <button type="button" (click)="redisForm.mode = 'FAKE_REDIS'" [class]="redisForm.mode === 'FAKE_REDIS' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-700'" class="px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer">FAKE_REDIS (Dev)</button>
              </div>

              <div class="grid sm:grid-cols-3 gap-3 text-xs">
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-slate-700 mb-1">Redis Host / IP</label>
                  <input [(ngModel)]="redisForm.host" placeholder="127.0.0.1" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Port (1-65535)</label>
                  <input type="number" min="1" max="65535" [(ngModel)]="redisForm.port" placeholder="6379" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">DB Index (0-15)</label>
                  <input type="number" min="0" max="15" [(ngModel)]="redisForm.db_index" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Key Prefix</label>
                  <input [(ngModel)]="redisForm.key_prefix" placeholder="otr:" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Max Connections</label>
                  <input type="number" min="1" max="500" [(ngModel)]="redisForm.max_connections" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Username (Optional)</label>
                  <input [(ngModel)]="redisForm.username" placeholder="default" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-slate-700 mb-1">Password (Current: {{ redisForm.password_masked || 'None' }})</label>
                  <input type="password" [(ngModel)]="redisPasswordInput" placeholder="Leave blank to keep existing password" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Default TTL (sec)</label>
                  <input type="number" min="10" [(ngModel)]="redisForm.default_ttl_seconds" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Session TTL (sec)</label>
                  <input type="number" min="60" [(ngModel)]="redisForm.session_ttl_seconds" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Connect Timeout (ms)</label>
                  <input type="number" min="100" [(ngModel)]="redisForm.connect_timeout_ms" class="w-full px-3 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Socket Timeout (ms)</label>
                  <input type="number" min="100" [(ngModel)]="redisForm.socket_timeout_ms" class="w-full px-3 py-2 border rounded-lg" />
                </div>
              </div>

              <div class="flex flex-wrap gap-4 text-xs pt-1">
                <label class="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" [(ngModel)]="redisForm.is_enabled" class="w-4 h-4" /> Enable Redis Cache
                </label>
                <label class="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" [(ngModel)]="redisForm.use_tls" class="w-4 h-4" /> Use TLS (rediss://)
                </label>
                <label class="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" [(ngModel)]="redisClearPassword" class="w-4 h-4" /> Clear Saved Password
                </label>
              </div>

              <div class="flex flex-wrap gap-2 pt-2">
                <button type="button" (click)="saveRedisConfig()" class="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">Save &amp; Apply Live</button>
                <button type="button" (click)="testRedisConnectionBtn()" class="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer">Test Connection (Ping)</button>
                <button type="button" (click)="resetRedisDefaults()" class="px-4 py-2 rounded-lg border border-rose-300 text-rose-700 text-xs font-bold cursor-pointer">Reset Default (6379)</button>
              </div>

              @if (redisTestResult(); as tr) {
                <div [class]="tr.reachable ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'" class="p-3 rounded-xl border text-xs space-y-1">
                  <div class="font-bold">
                    Ping {{ tr.reachable ? 'Succeeded' : 'Failed' }} — {{ tr.masked_url }} ({{ tr.latency_ms }} ms)
                  </div>
                  @if (tr.reachable) {
                    <div>Version: {{ tr.redis_version }} · DB Size: {{ tr.dbsize }} keys · Memory: {{ tr.used_memory_human }}</div>
                  } @else {
                    <div>Error: {{ tr.error }}</div>
                  }
                </div>
              }
            </div>

            <!-- RUNTIME TELEMETRY + KEY INSPECTOR -->
            <div class="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
              <div class="flex items-center justify-between gap-2">
                <h3 class="font-bold text-slate-900 text-base">Live Redis Status &amp; Key Inspector</h3>
                <button type="button" (click)="refreshRedisKeys()" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold cursor-pointer">Refresh</button>
              </div>

              @if (redisRuntime(); as rt) {
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  <div class="p-2.5 rounded-xl bg-slate-50 border">
                    <div class="text-[10px] uppercase text-slate-400 font-bold">Endpoint</div>
                    <div class="font-mono font-bold text-slate-800 truncate" [title]="rt.masked_url">{{ rt.masked_url }}</div>
                  </div>
                  <div class="p-2.5 rounded-xl bg-slate-50 border">
                    <div class="text-[10px] uppercase text-slate-400 font-bold">Keys Stored</div>
                    <div class="font-bold text-indigo-700 text-sm">{{ rt.dbsize }}</div>
                  </div>
                  <div class="p-2.5 rounded-xl bg-slate-50 border">
                    <div class="text-[10px] uppercase text-slate-400 font-bold">Memory / Ping</div>
                    <div class="font-bold text-slate-800">{{ rt.used_memory_human }} ({{ rt.ping_latency_ms }} ms)</div>
                  </div>
                </div>
                @if (rt.last_error) {
                  <div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">
                    <strong>Fallback Note:</strong> {{ rt.last_error }}
                  </div>
                }
              }

              <div class="flex flex-wrap gap-2 items-center">
                <input [ngModel]="redisKeyPattern()" (ngModelChange)="redisKeyPattern.set($event)" placeholder="Glob pattern (e.g. *, activity:*, wf:*)" class="flex-1 min-w-[170px] px-3 py-1.5 border rounded-lg text-xs font-mono" />
                <button type="button" (click)="refreshRedisKeys()" class="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">Filter Keys</button>
                <button type="button" (click)="flushRedisMatching()" class="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer">Flush Matching</button>
              </div>

              <div class="overflow-x-auto max-h-72">
                <table class="w-full text-xs text-left">
                  <thead class="bg-slate-50 border-b text-slate-600 uppercase text-[10px]">
                    <tr>
                      <th class="p-2">Key</th>
                      <th class="p-2">Type</th>
                      <th class="p-2">TTL (s)</th>
                      <th class="p-2">Preview</th>
                      <th class="p-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (k of redisKeyView().items; track k.key) {
                      <tr class="border-b hover:bg-slate-50">
                        <td class="p-2 font-mono font-semibold text-slate-900 max-w-[180px] truncate" [title]="k.key">{{ k.key }}</td>
                        <td class="p-2"><span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">{{ k.type }}</span></td>
                        <td class="p-2 font-mono">{{ k.ttl_seconds }}</td>
                        <td class="p-2 text-slate-500 max-w-[180px] truncate" [title]="k.preview">{{ k.preview }}</td>
                        <td class="p-2 text-right">
                          <app-action-icon kind="delete" tooltip="Delete Cache Key" (pressed)="deleteSingleRedisKey(k.key)" />
                        </td>
                      </tr>
                    }
                    @if (redisKeyView().total === 0) {
                      <tr>
                        <td colspan="5" class="p-4 text-center text-slate-400">No cache keys matching "{{ redisKeyPattern() }}".</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <app-pagination-bar [page]="redisKeyPage()" [pageSize]="redisKeyPageSize()" [total]="redisKeyView().total" [totalPages]="redisKeyView().totalPages" (pageChange)="redisKeyPage.set($event)" (pageSizeChange)="redisKeyPageSize.set($event); redisKeyPage.set(1)" />
            </div>
          </div>
        </div>
      }

      <!-- TAB 5: MASTERS ONLY (COURSES, SUBJECTS, STREAMS, GENDERS & RAJASTHAN DISTRICTS) -->
      @if (activeTab() === 'masters' && adminMasters(); as ms) {
        <div class="space-y-6">
          <div class="flex flex-wrap justify-between items-center gap-3 bg-white p-4 rounded-2xl border">
            <h3 class="font-bold text-slate-900 text-sm">Masters (Courses, Subjects, Streams, Genders &amp; Rajasthan Districts)</h3>
            <select [ngModel]="masterTrashFilter()" (ngModelChange)="masterTrashFilter.set($event)" class="px-3 py-1.5 border rounded-lg text-xs bg-white font-semibold">
              <option value="active">Active Only</option>
              <option value="deleted">Trash (Deleted)</option>
              <option value="all">All (Active + Trash)</option>
            </select>
          </div>

          <!-- 1. Courses CRUD -->
          <div class="grid lg:grid-cols-3 gap-6">
            <div class="lg:col-span-2 bg-white rounded-2xl border p-5 shadow-sm space-y-3">
              <div class="flex justify-between items-center">
                <h4 class="font-bold text-slate-900 text-sm">Courses Master</h4>
                <input [ngModel]="mCourseSearch()" (ngModelChange)="mCourseSearch.set($event); mCoursePage.set(1)" placeholder="Search course..." class="px-2.5 py-1 border rounded-lg text-xs" />
              </div>
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-100"><tr><th class="p-2">Code</th><th class="p-2">Name</th><th class="p-2">Fees (Base/Th/Pr)</th><th class="p-2">Actions</th></tr></thead>
                <tbody class="divide-y">
                  @for (c of pagedCourses().items; track c.id) {
                    <tr [class]="c.is_deleted ? 'bg-rose-50/70 opacity-75' : ''">
                      <td class="p-2 font-mono">{{ c.code }}</td>
                      <td class="p-2 font-semibold">{{ c.name }}</td>
                      <td class="p-2">{{ c.base_fee }} / {{ c.theory_subject_fee }} / {{ c.practical_subject_fee }}</td>
                      <td class="p-2">
                        <div class="flex items-center gap-1.5">
                          @if (!c.is_deleted) {
                            <app-action-icon kind="edit" tooltip="Edit Course" (pressed)="editCourse(c)" />
                            <app-action-icon kind="delete" tooltip="Soft Delete Course" (pressed)="softDeleteMaster('course', c.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore Course" (pressed)="restoreMaster('course', c.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              <app-pagination-bar [total]="pagedCourses().total" [page]="pagedCourses().page" [pageSize]="pagedCourses().pageSize" [totalPages]="pagedCourses().totalPages" (pageChange)="mCoursePage.set($event)" (pageSizeChange)="mCoursePageSize.set($event); mCoursePage.set(1)" />
            </div>
            <div class="bg-white rounded-2xl border p-5 shadow-sm space-y-2.5 text-xs h-fit">
              <h4 class="font-bold text-slate-900">{{ editingCourseId ? 'Edit Course' : 'Add Course' }}</h4>
              <input [(ngModel)]="courseForm.code" placeholder="Code" class="w-full px-3 py-2 border rounded-lg" />
              <input [(ngModel)]="courseForm.name" placeholder="Name" class="w-full px-3 py-2 border rounded-lg" />
              <div class="grid grid-cols-3 gap-2">
                <input [(ngModel)]="courseForm.base_fee" type="number" placeholder="Base" class="px-2 py-2 border rounded-lg" />
                <input [(ngModel)]="courseForm.theory_subject_fee" type="number" placeholder="Theory" class="px-2 py-2 border rounded-lg" />
                <input [(ngModel)]="courseForm.practical_subject_fee" type="number" placeholder="Pract" class="px-2 py-2 border rounded-lg" />
              </div>
              <div class="flex gap-2">
                <button type="button" (click)="saveCourse()" class="flex-1 py-2 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">{{ editingCourseId ? 'Update' : 'Add Course' }}</button>
                @if (editingCourseId) { <button type="button" (click)="resetCourseForm()" class="px-3 py-2 rounded-lg bg-slate-200 font-bold cursor-pointer">Cancel</button> }
              </div>
            </div>
          </div>

          <!-- 2. Subjects CRUD -->
          <div class="grid lg:grid-cols-3 gap-6">
            <div class="lg:col-span-2 bg-white rounded-2xl border p-5 shadow-sm space-y-3">
              <div class="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <h4 class="font-bold text-slate-900 text-sm">Subjects Master — NIOS Class 10/12 &amp; AI Diploma</h4>
                  <p class="text-[11px] text-slate-500">Class 10/12 use NIOS subject codes; the AI diploma uses unique internal AI codes.</p>
                </div>
                <div class="flex gap-2 text-xs">
                  <input [ngModel]="mSubSearch()" (ngModelChange)="mSubSearch.set($event); mSubPage.set(1)" placeholder="Search..." class="px-2.5 py-1 border rounded-lg" />
                  <select [ngModel]="mSubCourseFilter()" (ngModelChange)="mSubCourseFilter.set($event); mSubPage.set(1)" class="px-2 py-1 border rounded-lg bg-white">
                    <option value="">All Courses</option>
                    @for (c of ms.courses; track c.id) { <option [value]="c.id">{{ c.code }}</option> }
                  </select>
                </div>
              </div>
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-100"><tr><th class="p-2">Code</th><th class="p-2">Name</th><th class="p-2">Type</th><th class="p-2">Actions</th></tr></thead>
                <tbody class="divide-y">
                  @for (s of pagedMasterSubjects().items; track s.id) {
                    <tr [class]="s.is_deleted ? 'bg-rose-50/70 opacity-75' : ''">
                      <td class="p-2 font-mono">{{ s.code }}</td><td class="p-2">{{ s.name }}</td><td class="p-2 font-bold">{{ s.subject_type }}</td>
                      <td class="p-2">
                        <div class="flex items-center gap-1.5">
                          @if (!s.is_deleted) {
                            <app-action-icon kind="edit" tooltip="Edit Subject" (pressed)="editSubject(s)" />
                            <app-action-icon kind="delete" tooltip="Soft Delete Subject" (pressed)="softDeleteMaster('subject', s.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore Subject" (pressed)="restoreMaster('subject', s.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              <app-pagination-bar [total]="pagedMasterSubjects().total" [page]="pagedMasterSubjects().page" [pageSize]="pagedMasterSubjects().pageSize" [totalPages]="pagedMasterSubjects().totalPages" (pageChange)="mSubPage.set($event)" (pageSizeChange)="mSubPageSize.set($event); mSubPage.set(1)" />
            </div>
            <div class="bg-white rounded-2xl border p-5 shadow-sm space-y-2.5 text-xs h-fit">
              <h4 class="font-bold text-slate-900">{{ editingSubjectId ? 'Edit Subject' : 'Add Subject' }}</h4>
              <select [(ngModel)]="subjectForm.course_id" class="w-full px-3 py-2 border rounded-lg">
                @for (c of ms.courses; track c.id) { <option [ngValue]="c.id">{{ c.name }}</option> }
              </select>
              <input [(ngModel)]="subjectForm.code" placeholder="Subject Code" class="w-full px-3 py-2 border rounded-lg" />
              <input [(ngModel)]="subjectForm.name" placeholder="Subject Name" class="w-full px-3 py-2 border rounded-lg" />
              <select [(ngModel)]="subjectForm.subject_type" class="w-full px-3 py-2 border rounded-lg">
                <option value="THEORY">THEORY</option><option value="PRACTICAL">PRACTICAL</option><option value="BOTH">BOTH</option>
              </select>
              <div class="flex gap-2">
                <button type="button" (click)="saveSubject()" class="flex-1 py-2 rounded-lg bg-indigo-600 text-white font-bold cursor-pointer">{{ editingSubjectId ? 'Update' : 'Add Subject' }}</button>
                @if (editingSubjectId) { <button type="button" (click)="resetSubjectForm()" class="px-3 py-2 rounded-lg bg-slate-200 font-bold cursor-pointer">Cancel</button> }
              </div>
            </div>
          </div>

          <!-- 3. Streams & Genders CRUD -->
          <div class="grid lg:grid-cols-2 gap-6">
            <div class="bg-white rounded-2xl border p-5 shadow-sm space-y-3 text-xs">
              <h4 class="font-bold text-slate-900 text-sm">Streams Master</h4>
              <div class="flex gap-2">
                <input [(ngModel)]="streamForm.code" placeholder="Code (e.g. ODE-5)" class="w-28 px-2 py-1.5 border rounded-lg" />
                <input [(ngModel)]="streamForm.label" placeholder="Label" class="flex-1 px-2 py-1.5 border rounded-lg" />
                <button type="button" (click)="saveStream()" class="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">{{ editingStreamId ? 'Update' : 'Add' }}</button>
              </div>
              <table class="w-full text-left">
                <thead class="bg-slate-100"><tr><th class="p-2">Code</th><th class="p-2">Label</th><th class="p-2">Actions</th></tr></thead>
                <tbody class="divide-y">
                  @for (st of filteredStreams(); track st.id) {
                    <tr [class]="st.is_deleted ? 'bg-rose-50/70 opacity-75' : ''">
                      <td class="p-2 font-mono">{{ st.code }}</td><td class="p-2">{{ st.label }}</td>
                      <td class="p-2">
                        <div class="flex items-center gap-1.5">
                          @if (!st.is_deleted) {
                            <app-action-icon kind="edit" tooltip="Edit Stream" (pressed)="editingStreamId = st.id; streamForm = { ...st }" />
                            <app-action-icon kind="delete" tooltip="Soft Delete Stream" (pressed)="softDeleteMaster('stream', st.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore Stream" (pressed)="restoreMaster('stream', st.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>

            <div class="bg-white rounded-2xl border p-5 shadow-sm space-y-3 text-xs">
              <h4 class="font-bold text-slate-900 text-sm">Genders &amp; Fee Waiver Master</h4>
              <div class="flex gap-2 items-center">
                <input [(ngModel)]="genderForm.code" placeholder="Code" class="w-24 px-2 py-1.5 border rounded-lg" />
                <input [(ngModel)]="genderForm.label" placeholder="Label" class="flex-1 px-2 py-1.5 border rounded-lg" />
                <label class="flex items-center gap-1"><input type="checkbox" [(ngModel)]="genderForm.is_fee_exempt" /> Free</label>
                <button type="button" (click)="saveGender()" class="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">{{ editingGenderId ? 'Update' : 'Add' }}</button>
              </div>
              <table class="w-full text-left">
                <thead class="bg-slate-100"><tr><th class="p-2">Code</th><th class="p-2">Label</th><th class="p-2">Exempt</th><th class="p-2">Actions</th></tr></thead>
                <tbody class="divide-y">
                  @for (g of filteredGenders(); track g.id) {
                    <tr [class]="g.is_deleted ? 'bg-rose-50/70 opacity-75' : ''">
                      <td class="p-2 font-mono">{{ g.code }}</td><td class="p-2">{{ g.label }}</td><td class="p-2">{{ g.is_fee_exempt ? 'FREE' : 'Paid' }}</td>
                      <td class="p-2">
                        <div class="flex items-center gap-1.5">
                          @if (!g.is_deleted) {
                            <app-action-icon kind="edit" tooltip="Edit Gender" (pressed)="editingGenderId = g.id; genderForm = { ...g }" />
                            <app-action-icon kind="delete" tooltip="Soft Delete Gender" (pressed)="softDeleteMaster('gender', g.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore Gender" (pressed)="restoreMaster('gender', g.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>

          <!-- 4. Rajasthan Districts Master -->
          <div class="grid lg:grid-cols-1 gap-6">
            <div class="bg-white rounded-2xl border p-5 shadow-sm space-y-3 text-xs">
              <div class="flex justify-between items-center">
                <h4 class="font-bold text-slate-900 text-sm">Rajasthan Districts Master</h4>
                <input [ngModel]="mDistSearch()" (ngModelChange)="mDistSearch.set($event); mDistPage.set(1)" placeholder="Search..." class="px-2.5 py-1 border rounded-lg" />
              </div>
              <div class="flex gap-2">
                <input [(ngModel)]="distCode" placeholder="Code" class="w-24 px-2 py-1.5 border rounded-lg" />
                <input [(ngModel)]="distName" placeholder="District Name" class="flex-1 px-2 py-1.5 border rounded-lg" />
                <button type="button" (click)="saveDistrict()" class="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">{{ editingDistId ? 'Update' : 'Add' }}</button>
              </div>
              <table class="w-full text-left">
                <thead class="bg-slate-100"><tr><th class="p-2">Code</th><th class="p-2">District</th><th class="p-2">Actions</th></tr></thead>
                <tbody class="divide-y">
                  @for (d of pagedDistricts().items; track d.id) {
                    <tr [class]="d.is_deleted ? 'bg-rose-50/70 opacity-75' : ''">
                      <td class="p-2 font-mono">{{ d.code }}</td><td class="p-2">{{ d.name }}</td>
                      <td class="p-2">
                        <div class="flex items-center gap-1.5">
                          @if (!d.is_deleted) {
                            <app-action-icon kind="edit" tooltip="Edit District" (pressed)="editingDistId = d.id; distCode = d.code; distName = d.name" />
                            <app-action-icon kind="delete" tooltip="Soft Delete District" (pressed)="softDeleteMaster('district', d.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore District" (pressed)="restoreMaster('district', d.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              <app-pagination-bar [total]="pagedDistricts().total" [page]="pagedDistricts().page" [pageSize]="pagedDistricts().pageSize" [totalPages]="pagedDistricts().totalPages" (pageChange)="mDistPage.set($event)" (pageSizeChange)="mDistPageSize.set($event); mDistPage.set(1)" />
            </div>
          </div>

          <!-- 5. Course-Level Required Supporting Documents (Mandatory / Optional Rules) -->
          <div class="bg-white rounded-2xl border-2 border-indigo-100 p-5 shadow-sm space-y-3 text-xs">
            <div class="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h4 class="font-bold text-slate-900 text-sm">Required Supporting Documents by Course Level (Mandatory / Optional)</h4>
                <p class="text-[11px] text-slate-500">
                  Define mandatory or optional supporting documents for 10th, 12th, and Diploma levels (e.g. 10th requires 8th/9th Passed or 10th Failed; 12th requires 10th/11th Passed or 12th Failed).
                </p>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  (click)="applyDocReqPreset('10TH')"
                  class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold hover:bg-indigo-100 cursor-pointer"
                >
                  + Preset 10th (8th/9th/10th Fail)
                </button>
                <button
                  type="button"
                  (click)="applyDocReqPreset('12TH')"
                  class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold hover:bg-indigo-100 cursor-pointer"
                >
                  + Preset 12th (10th/11th/12th Fail)
                </button>
              </div>
            </div>

            <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <select [(ngModel)]="docReqForm.course_id" class="px-2.5 py-1.5 border rounded-lg bg-white">
                @for (c of ms.courses; track c.id) {
                  <option [ngValue]="c.id">{{ c.name }} ({{ c.code }})</option>
                }
              </select>
              <input [(ngModel)]="docReqForm.doc_category" placeholder="Doc Category (e.g. MARKSHEET_10TH_ELIGIBILITY)" class="px-2.5 py-1.5 border rounded-lg font-mono" />
              <input [(ngModel)]="docReqForm.doc_label" placeholder="Display Label (e.g. 8th / 9th Passed Marksheet)" class="px-2.5 py-1.5 border rounded-lg" />
              <div class="flex items-center gap-3 px-2">
                <label class="flex items-center gap-1.5 font-bold text-slate-800 cursor-pointer">
                  <input type="checkbox" [(ngModel)]="docReqForm.is_mandatory" /> Mandatory
                </label>
                <label class="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" [(ngModel)]="docReqForm.is_active" /> Active
                </label>
              </div>
              <input [(ngModel)]="docReqForm.eligibility_rule_text" placeholder="Rule explanation shown to student" class="sm:col-span-2 px-2.5 py-1.5 border rounded-lg" />
              <input [(ngModel)]="docReqQualsCsv" placeholder="Accepted codes comma-separated (8TH_PASSED,9TH_PASSED,10TH_FAILED)" class="px-2.5 py-1.5 border rounded-lg font-mono" />
              <div class="flex gap-1.5">
                <input [(ngModel)]="docReqForm.allowed_formats" placeholder="PDF,JPG,PNG" class="w-24 px-2 py-1.5 border rounded-lg" />
                <input type="number" [(ngModel)]="docReqForm.max_size_mb" min="1" max="15" class="w-16 px-2 py-1.5 border rounded-lg" title="Max MB" />
                <button type="button" (click)="saveDocReq()" class="flex-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer">
                  {{ editingDocReqId ? 'Update' : 'Add Rule' }}
                </button>
                @if (editingDocReqId) {
                  <button type="button" (click)="resetDocReqForm()" class="px-2 py-1.5 rounded-lg border bg-white font-semibold cursor-pointer">Cancel</button>
                }
              </div>
            </div>

            <div class="flex items-center justify-between gap-2">
              <select [ngModel]="docReqCourseFilter()" (ngModelChange)="docReqCourseFilter.set($event)" class="px-2.5 py-1 border rounded-lg bg-white">
                <option value="">All Courses</option>
                @for (c of ms.courses; track c.id) {
                  <option [value]="c.id">{{ c.code }} — {{ c.name }}</option>
                }
              </select>
              <span class="text-[11px] text-slate-500">Showing {{ filteredDocReqs().length }} rule(s)</span>
            </div>

            <div class="overflow-x-auto">
              <table class="w-full text-left">
                <thead class="bg-slate-100 text-slate-700">
                  <tr>
                    <th class="p-2">Course</th>
                    <th class="p-2">Category &amp; Label</th>
                    <th class="p-2">Eligibility Rule &amp; Accepted Qualifications</th>
                    <th class="p-2">Requirement</th>
                    <th class="p-2">Format / Size</th>
                    <th class="p-2">Actions</th>
                  </tr>
                </thead>
                <tbody class="divide-y">
                  @for (req of filteredDocReqs(); track req.id) {
                    <tr [class]="req.is_deleted ? 'bg-rose-50/70 opacity-75' : ''">
                      <td class="p-2 font-bold text-indigo-800">{{ courseNameById(req.course_id) }}</td>
                      <td class="p-2">
                        <div class="font-bold text-slate-900">{{ req.doc_label }}</div>
                        <div class="font-mono text-[10px] text-slate-500">{{ req.doc_category }}</div>
                      </td>
                      <td class="p-2 max-w-md">
                        <div class="text-slate-700">{{ req.eligibility_rule_text }}</div>
                        <div class="flex flex-wrap gap-1 mt-1">
                          @for (q of req.accepted_qualifications ?? []; track q) {
                            <span class="px-1.5 py-0.5 rounded bg-slate-100 border text-[10px] font-mono text-slate-700">{{ q }}</span>
                          }
                        </div>
                      </td>
                      <td class="p-2">
                        <span
                          class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                          [class]="req.is_mandatory ? 'bg-rose-100 text-rose-800' : 'bg-sky-100 text-sky-800'"
                        >
                          {{ req.is_mandatory ? 'Mandatory' : 'Optional' }}
                        </span>
                      </td>
                      <td class="p-2 text-[11px] text-slate-600">{{ req.allowed_formats }} · {{ req.max_size_mb }} MB</td>
                      <td class="p-2">
                        <div class="flex items-center gap-1.5">
                          @if (!req.is_deleted) {
                            <app-action-icon kind="edit" tooltip="Edit Document Requirement" (pressed)="editDocReq(req)" />
                            <app-action-icon kind="delete" tooltip="Soft Delete Document Requirement" (pressed)="softDeleteMaster('doc_req', req.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore Document Requirement" (pressed)="restoreMaster('doc_req', req.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      }

      <!-- TAB 5B: DATES & COURSE-STREAM SCHEDULES (DEDICATED SECTION WITH START/END TIME) -->
      @if (activeTab() === 'dates' && adminMasters(); as ms) {
        <div class="grid lg:grid-cols-3 gap-6 items-start">
          <div class="lg:col-span-2 bg-white rounded-2xl border p-5 shadow-sm space-y-3 text-xs">
            <div class="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h3 class="font-bold text-slate-900 text-base">Form Dates &amp; Open/Close Schedules</h3>
                <p class="text-slate-500">Control exact Start Date, Start Time, End Date, and End Time per Course and Stream.</p>
              </div>
              <div class="flex flex-wrap gap-2">
                <select [ngModel]="schCourseFilter()" (ngModelChange)="schCourseFilter.set($event); mSchPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Courses</option>
                  @for (c of ms.courses; track c.id) { <option [value]="c.id">{{ c.code }}</option> }
                </select>
                <select [ngModel]="schStatusFilter()" (ngModelChange)="schStatusFilter.set($event); mSchPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Status</option>
                  <option value="open">Open Now</option>
                  <option value="closed">Closed / Upcoming</option>
                </select>
                <select [ngModel]="schTrashFilter()" (ngModelChange)="schTrashFilter.set($event); mSchPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="active">Active Only</option>
                  <option value="deleted">Trash (Deleted)</option>
                  <option value="all">All</option>
                </select>
              </div>
            </div>

            <div class="overflow-x-auto">
              <table class="w-full text-left">
                <thead class="bg-slate-100 text-slate-600 uppercase">
                  <tr>
                    <th class="p-2.5">Course</th>
                    <th class="p-2.5">Stream</th>
                    <th class="p-2.5">Start (Date &amp; Time)</th>
                    <th class="p-2.5">Normal Deadline &amp; End</th>
                    <th class="p-2.5">Late Fee Policy</th>
                    <th class="p-2.5">Status</th>
                    <th class="p-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200">
                  @for (sch of pagedSchedules().items; track sch.id) {
                    <tr [class]="sch.is_deleted ? 'bg-rose-50/70 opacity-75' : 'hover:bg-slate-50'">
                      <td class="p-2.5 font-bold">{{ courseNameById(sch.course_id) }}</td>
                      <td class="p-2.5 font-mono">{{ streamCodeById(sch.stream_id) }}</td>
                      <td class="p-2.5">{{ sch.open_date | date:'dd MMM y, hh:mm a' }}</td>
                      <td class="p-2.5">
                        @if (sch.normal_close_date) {
                          <div class="text-[11px] text-slate-600">Normal: {{ sch.normal_close_date | date:'dd MMM y' }}</div>
                        }
                        <div>Close: {{ sch.close_date | date:'dd MMM y, hh:mm a' }}</div>
                      </td>
                      <td class="p-2.5">
                        @if ((sch.late_fee_amount || 0) > 0) {
                          <div class="font-bold text-amber-800">&#8377;{{ sch.late_fee_amount }} ({{ sch.late_fee_type }})</div>
                          <div class="text-[10px] text-slate-500">{{ sch.apply_late_fee_to_exempt ? 'Applies to exempt too' : 'Exempt free' }}</div>
                        } @else {
                          <span class="text-slate-400">No late fee</span>
                        }
                      </td>
                      <td class="p-2.5">
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold" [class]="!sch.is_currently_open ? 'bg-rose-100 text-rose-800' : sch.fee_window_status === 'LATE_FEE_WINDOW' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'">
                          {{ !sch.is_currently_open ? 'CLOSED' : sch.fee_window_status === 'LATE_FEE_WINDOW' ? 'LATE FEE OPEN' : 'OPEN' }}
                        </span>
                      </td>
                      <td class="p-2.5">
                        <div class="flex items-center gap-1.5">
                          @if (!sch.is_deleted) {
                            <app-action-icon kind="edit" tooltip="Edit Schedule Start &amp; End Time" (pressed)="editSchedule(sch)" />
                            <app-action-icon kind="delete" tooltip="Soft Delete Schedule" (pressed)="softDeleteMaster('schedule', sch.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore Schedule" (pressed)="restoreMaster('schedule', sch.id)" />
                          }
                        </div>
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="6" class="p-6 text-center text-slate-400">No schedules match your filters.</td></tr>
                  }
                </tbody>
              </table>
            </div>
            <app-pagination-bar
              [total]="pagedSchedules().total"
              [page]="pagedSchedules().page"
              [pageSize]="pagedSchedules().pageSize"
              [totalPages]="pagedSchedules().totalPages"
              (pageChange)="mSchPage.set($event)"
              (pageSizeChange)="mSchPageSize.set($event); mSchPage.set(1)"
            />
          </div>

          <div class="bg-white rounded-2xl border p-5 shadow-sm space-y-3 text-xs">
            <div class="flex items-center justify-between gap-2">
              <h4 class="font-bold text-slate-900 text-sm">
                {{ editingScheduleId ? 'Edit Schedule (Date &amp; Time)' : 'Add / Update Schedule' }}
              </h4>
              @if (editingScheduleId) {
                <button type="button" (click)="resetScheduleForm()" class="px-2.5 py-1 rounded bg-slate-200 font-bold cursor-pointer">Cancel</button>
              }
            </div>
            <div class="space-y-2.5">
              <div>
                <label class="block font-semibold text-slate-700 mb-1">Course</label>
                <select [(ngModel)]="scheduleForm.course_id" class="w-full px-3 py-2 border rounded-lg bg-white">@for (c of ms.courses; track c.id) { <option [ngValue]="c.id">{{ c.name }} ({{ c.code }})</option> }</select>
              </div>
              <div>
                <label class="block font-semibold text-slate-700 mb-1">Stream</label>
                <select [(ngModel)]="scheduleForm.stream_id" class="w-full px-3 py-2 border rounded-lg bg-white">@for (st of ms.streams; track st.id) { <option [ngValue]="st.id">{{ st.label }}</option> }</select>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Start Date *</label>
                  <input type="date" [(ngModel)]="scheduleForm.start_date" class="w-full px-2.5 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Start Time *</label>
                  <input type="time" [(ngModel)]="scheduleForm.start_time" class="w-full px-2.5 py-2 border rounded-lg" />
                </div>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">End Date *</label>
                  <input type="date" [(ngModel)]="scheduleForm.end_date" class="w-full px-2.5 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">End Time *</label>
                  <input type="time" [(ngModel)]="scheduleForm.end_time" class="w-full px-2.5 py-2 border rounded-lg" />
                </div>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Normal Fee Close Date</label>
                  <input type="date" [(ngModel)]="scheduleForm.normal_close_date" class="w-full px-2.5 py-2 border rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Normal Close Time</label>
                  <input type="time" [(ngModel)]="scheduleForm.normal_close_time" class="w-full px-2.5 py-2 border rounded-lg" />
                </div>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Late Fee Type</label>
                  <select [(ngModel)]="scheduleForm.late_fee_type" class="w-full px-2.5 py-2 border rounded-lg bg-white">
                    <option value="FIXED">Fixed Amount</option>
                    <option value="PER_DAY">Per Day Late Fee</option>
                  </select>
                </div>
                <div>
                  <label class="block font-semibold text-slate-700 mb-1">Late Fee Amount (&#8377;)</label>
                  <input type="number" min="0" [(ngModel)]="scheduleForm.late_fee_amount" class="w-full px-2.5 py-2 border rounded-lg" />
                </div>
              </div>
              <label class="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input type="checkbox" [(ngModel)]="scheduleForm.apply_late_fee_to_exempt" class="h-4 w-4 accent-amber-600" />
                <span>Apply Late Fee to Exempt Students Too</span>
              </label>
            </div>
            <button type="button" (click)="saveSchedule()" class="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer">
              {{ editingScheduleId ? 'Update Schedule' : 'Save Schedule' }}
            </button>
          </div>
        </div>
      }

      <!-- TAB 6: SEO & STUDENT OTRS (FULL CRUD + SOFT DELETE + RESTORE) -->
      @if (activeTab() === 'seo') {
        <div class="grid lg:grid-cols-2 gap-6">
          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 class="font-bold text-slate-900 text-sm">SEO Metadata Manager</h3>
            <input [(ngModel)]="seoForm.route_path" placeholder="Route Path (e.g. /)" class="w-full px-3 py-2 border rounded-lg text-xs" />
            <input [(ngModel)]="seoForm.meta_title" placeholder="Meta Title" class="w-full px-3 py-2 border rounded-lg text-xs" />
            <textarea [(ngModel)]="seoForm.meta_desc" rows="2" placeholder="Meta Description" class="w-full px-3 py-2 border rounded-lg text-xs"></textarea>
            <input [(ngModel)]="seoForm.keywords" placeholder="Keywords" class="w-full px-3 py-2 border rounded-lg text-xs" />
            <button type="button" (click)="saveSeo()" class="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer">Save SEO Config</button>
            <div class="flex gap-2 text-xs">
              <input [ngModel]="seoSearch()" (ngModelChange)="seoSearch.set($event); seoPage.set(1)" placeholder="Search SEO..." class="flex-1 px-3 py-1.5 border rounded-lg" />
              <select [ngModel]="seoTrashFilter()" (ngModelChange)="seoTrashFilter.set($event); seoPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                <option value="active">Active</option><option value="deleted">Trash</option><option value="all">All</option>
              </select>
            </div>
            <div class="space-y-1.5">
              @for (s of pagedSeo().items; track s.id) {
                <div class="text-xs p-2.5 rounded border flex justify-between items-center gap-2" [class]="s.is_deleted ? 'bg-rose-50 opacity-75' : 'bg-slate-50'">
                  <div><strong>{{ s.route_path }}</strong> — {{ s.meta_title }}</div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    @if (!s.is_deleted) {
                      <app-action-icon kind="edit" tooltip="Edit SEO Entry" (pressed)="seoForm = { ...s }" />
                      <app-action-icon kind="delete" tooltip="Soft Delete SEO" (pressed)="softDeleteSeo(s.id)" />
                    } @else {
                      <app-action-icon kind="restore" tooltip="Restore SEO" (pressed)="restoreSeo(s.id)" />
                    }
                  </div>
                </div>
              }
            </div>
            <app-pagination-bar [total]="pagedSeo().total" [page]="pagedSeo().page" [pageSize]="pagedSeo().pageSize" [totalPages]="pagedSeo().totalPages" (pageChange)="seoPage.set($event)" (pageSizeChange)="seoPageSize.set($event); seoPage.set(1)" />
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div class="flex flex-wrap justify-between items-center gap-2">
              <h3 class="font-bold text-slate-900 text-sm">All Student OTR Profiles ({{ otrTotal() }})</h3>
              <div class="flex flex-wrap gap-2 text-xs">
                <input [(ngModel)]="otrSearch" (ngModelChange)="otrPage.set(1); loadStudentOtrs()" placeholder="Search..." class="px-2 py-1 border rounded-lg" />
                <select [ngModel]="otrTrashFilter()" (ngModelChange)="otrTrashFilter.set($event); otrPage.set(1)" class="px-2 py-1 border rounded-lg bg-white">
                  <option value="active">Active</option><option value="deleted">Trash</option><option value="all">All</option>
                </select>
                <button type="button" (click)="exportOtrCsv()" class="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer">CSV</button>
              </div>
            </div>
            <div class="space-y-2 text-xs">
              @for (p of filteredOtrs(); track p.id) {
                <div class="p-2.5 rounded-lg border flex justify-between items-center gap-2" [class]="p.is_deleted ? 'bg-rose-50 opacity-75' : ''">
                  <div>
                    <div class="font-bold">{{ p.full_name }}</div>
                    <div class="font-mono text-[11px] text-slate-500">{{ p.otr_number }} | {{ p.domicile_type }}</div>
                  </div>
                  <div class="flex items-center gap-1.5">
                    @if (!p.is_deleted) {
                      <app-action-icon kind="edit" tooltip="Edit Student OTR Name" (pressed)="editOtrName(p)" />
                      <app-action-icon kind="delete" tooltip="Soft Delete Student OTR" (pressed)="softDeleteOtr(p.id)" />
                    } @else {
                      <app-action-icon kind="restore" tooltip="Restore Student OTR" (pressed)="restoreOtr(p.id)" />
                    }
                  </div>
                </div>
              } @empty {
                <p class="text-xs text-slate-400 text-center py-6">No matching OTR profiles.</p>
              }
            </div>
            <app-pagination-bar [total]="otrTotal()" [page]="otrPage()" [pageSize]="otrPageSize()" [totalPages]="otrTotalPages()" (pageChange)="otrPage.set($event); loadStudentOtrs()" (pageSizeChange)="otrPageSize.set($event); otrPage.set(1); loadStudentOtrs()" />
          </div>
        </div>
      }

      <!-- TAB 7: LANDING PAGE NOTIFICATIONS (FULL CRUD + SOFT DELETE + RESTORE) -->
      @if (activeTab() === 'notifications') {
        <div class="grid lg:grid-cols-3 gap-6">
          <div class="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div class="flex flex-wrap justify-between items-center gap-2">
              <h3 class="font-bold text-slate-900 text-sm">Landing Page Notifications &amp; Circulars</h3>
              <div class="flex flex-wrap gap-2 text-xs">
                <input [ngModel]="notifSearch()" (ngModelChange)="notifSearch.set($event); notifPage.set(1)" placeholder="Search..." class="px-2.5 py-1.5 border rounded-lg" />
                <select [ngModel]="notifCatFilter()" (ngModelChange)="notifCatFilter.set($event); notifPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="">All Categories</option>
                  <option value="URGENT">URGENT</option>
                  <option value="ADMISSION">ADMISSION</option>
                  <option value="FEE_POLICY">FEE_POLICY</option>
                  <option value="EXAM">EXAM</option>
                  <option value="GENERAL">GENERAL</option>
                </select>
                <select [ngModel]="notifTrashFilter()" (ngModelChange)="notifTrashFilter.set($event); notifPage.set(1)" class="px-2.5 py-1.5 border rounded-lg bg-white">
                  <option value="active">Active Only</option>
                  <option value="deleted">Trash (Deleted)</option>
                  <option value="all">All</option>
                </select>
              </div>
            </div>

            <div class="space-y-2.5 text-xs">
              @for (n of pagedNotifications().items; track n.id) {
                <div class="p-3.5 rounded-xl border flex justify-between items-start gap-3" [class]="n.is_deleted ? 'bg-rose-50/70 opacity-75' : 'bg-slate-50'">
                  <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      @if (n.is_pinned) { <span class="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold">PINNED</span> }
                      @if (n.badge_text) { <span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">{{ n.badge_text }}</span> }
                      <span class="font-bold text-slate-500 uppercase">{{ n.category }}</span>
                    </div>
                    <div class="font-bold text-sm text-slate-900">{{ n.title }}</div>
                    <div class="text-slate-600">{{ n.message }}</div>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    @if (!n.is_deleted) {
                      <app-action-icon kind="edit" tooltip="Edit Notification" (pressed)="editNotification(n)" />
                      <app-action-icon kind="delete" tooltip="Soft Delete Notification" (pressed)="softDeleteNotification(n.id)" />
                    } @else {
                      <app-action-icon kind="restore" tooltip="Restore Notification" (pressed)="restoreNotification(n.id)" />
                    }
                  </div>
                </div>
              } @empty {
                <p class="text-xs text-slate-400 text-center py-6">No notifications match filter.</p>
              }
            </div>

            <app-pagination-bar
              [total]="pagedNotifications().total"
              [page]="pagedNotifications().page"
              [pageSize]="pagedNotifications().pageSize"
              [totalPages]="pagedNotifications().totalPages"
              (pageChange)="notifPage.set($event)"
              (pageSizeChange)="notifPageSize.set($event); notifPage.set(1)"
            />
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3 text-xs h-fit">
            <h3 class="font-bold text-slate-900 text-sm">{{ editingNotifId ? 'Edit Notification' : 'Publish New Notification' }}</h3>
            <input [(ngModel)]="notifForm.title" placeholder="Notification Title" class="w-full px-3 py-2 border rounded-lg" />
            <textarea [(ngModel)]="notifForm.message" rows="3" placeholder="Message for students..." class="w-full px-3 py-2 border rounded-lg"></textarea>
            <select [(ngModel)]="notifForm.category" class="w-full px-3 py-2 border rounded-lg">
              <option value="ADMISSION">ADMISSION</option>
              <option value="URGENT">URGENT</option>
              <option value="FEE_POLICY">FEE_POLICY</option>
              <option value="EXAM">EXAM</option>
              <option value="GENERAL">GENERAL</option>
            </select>
            <input [(ngModel)]="notifForm.badge_text" placeholder="Badge (e.g. OPEN NOW, FREE ₹0)" class="w-full px-3 py-2 border rounded-lg" />
            <label class="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" [(ngModel)]="notifForm.is_pinned" class="h-4 w-4 accent-indigo-600" />
              <span>Pin to top of Landing Page</span>
            </label>
            <label class="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" [(ngModel)]="notifForm.is_active" class="h-4 w-4 accent-indigo-600" />
              <span>Active (Visible to Public)</span>
            </label>
            <div class="flex gap-2">
              <button type="button" (click)="saveNotification()" class="flex-1 py-2 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">
                {{ editingNotifId ? 'Update Notice' : 'Publish Notice' }}
              </button>
              @if (editingNotifId) {
                <button type="button" (click)="resetNotifForm()" class="px-3 py-2 rounded-lg bg-slate-200 font-bold cursor-pointer">Cancel</button>
              }
            </div>
          </div>
        </div>
      }

      <!-- TAB: ROLES & ACTION PERMISSIONS MANAGEMENT -->
      @if (activeTab() === 'rbac') {
        <div class="grid lg:grid-cols-12 gap-6 items-start">
          <!-- Left: Roles List + Create Role -->
          <div class="lg:col-span-4 space-y-4">
            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div class="flex items-center justify-between">
                <h3 class="font-bold text-slate-900 text-sm">Roles ({{ rbacRoles().length }})</h3>
                <button type="button" (click)="loadRbacMatrix()" class="text-xs font-bold text-indigo-600 cursor-pointer">Refresh</button>
              </div>
              <div class="space-y-2 max-h-80 overflow-y-auto pr-1">
                @for (r of rbacRoles(); track r.id) {
                  <div
                    (click)="selectRbacRole(r.code)"
                    [class]="selectedRoleCode() === r.code ? 'border-indigo-600 bg-indigo-50' : 'border-slate-200 bg-slate-50 hover:bg-slate-100'"
                    class="p-3 rounded-xl border-2 cursor-pointer transition space-y-1 text-xs"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-bold text-slate-900">
                        {{ r.label }} <span class="font-mono text-[11px] text-indigo-700">({{ r.code }})</span>
                      </span>
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold" [class]="r.is_deleted ? 'bg-rose-100 text-rose-700' : r.is_system ? 'bg-slate-800 text-white' : 'bg-emerald-100 text-emerald-800'">
                        {{ r.is_deleted ? 'TRASH' : r.is_system ? 'SYSTEM' : 'CUSTOM' }}
                      </span>
                    </div>
                    <p class="text-[11px] text-slate-600">{{ r.description }}</p>
                    <div class="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                      <span>{{ r.granted_count }} actions · {{ r.user_count }} user(s)</span>
                      @if (!r.is_system) {
                        <span class="inline-flex items-center gap-1" (click)="$event.stopPropagation()">
                          @if (!r.is_deleted) {
                            <app-action-icon kind="delete" tooltip="Soft Delete Custom Role" (pressed)="softDeleteRole(r.id)" />
                          } @else {
                            <app-action-icon kind="restore" tooltip="Restore Custom Role" (pressed)="restoreRole(r.id)" />
                          }
                        </span>
                      }
                    </div>
                  </div>
                }
              </div>
            </div>

            <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3 text-xs">
              <h3 class="font-bold text-slate-900 text-sm">Create Custom Role</h3>
              <input [(ngModel)]="roleForm.code" placeholder="Role Code (e.g. counselor, auditor)" class="w-full px-3 py-2 border rounded-lg lowercase font-mono" />
              <input [(ngModel)]="roleForm.label" placeholder="Role Display Name" class="w-full px-3 py-2 border rounded-lg" />
              <textarea [(ngModel)]="roleForm.description" rows="2" placeholder="Role responsibilities..." class="w-full px-3 py-2 border rounded-lg"></textarea>
              <button type="button" (click)="createCustomRole()" class="w-full py-2 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">
                Create Role
              </button>
            </div>
          </div>

          <!-- Right: Action-Level Permission Matrix -->
          <div class="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div class="flex flex-wrap justify-between items-center gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 class="font-bold text-slate-900 text-base">
                  Action Permissions for Role: <span class="font-mono text-indigo-700">{{ selectedRoleCode() }}</span>
                </h3>
                <p class="text-xs text-slate-500">
                  Toggle individual permissions for every action across Student, Operator, Smart Help, and Admin modules. Enforced live on all API endpoints.
                </p>
              </div>
              <div class="flex flex-wrap gap-2 text-xs">
                <button type="button" (click)="grantAllToSelectedRole()" class="px-3 py-1.5 rounded-lg border border-slate-300 font-semibold cursor-pointer">Select All</button>
                <button type="button" (click)="saveSelectedRolePermissions()" class="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer">
                  Save Permissions ({{ selectedRolePerms().length }})
                </button>
              </div>
            </div>

            <div class="flex flex-wrap gap-2 text-xs">
              <input [ngModel]="permSearch()" (ngModelChange)="permSearch.set($event)" placeholder="Search action or permission code..." class="px-3 py-1.5 border rounded-lg flex-1 min-w-[200px]" />
              <select [ngModel]="permModuleFilter()" (ngModelChange)="permModuleFilter.set($event)" class="px-3 py-1.5 border rounded-lg bg-white">
                <option value="">All Modules</option>
                @for (m of rbacModules(); track m) {
                  <option [value]="m">{{ m }}</option>
                }
              </select>
            </div>

            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="bg-slate-100 text-slate-600 uppercase">
                  <tr>
                    <th class="p-2.5">Allow</th>
                    <th class="p-2.5">Module</th>
                    <th class="p-2.5">Action Permission</th>
                    <th class="p-2.5">Type</th>
                    <th class="p-2.5">Description</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200">
                  @for (p of filteredRbacPerms(); track p.code) {
                    <tr class="hover:bg-slate-50">
                      <td class="p-2.5">
                        <input
                          type="checkbox"
                          [checked]="selectedRolePerms().includes(p.code)"
                          (change)="toggleRolePerm(p.code)"
                          [disabled]="selectedRoleCode() === 'admin' && p.code === 'admin:roles_manage'"
                          class="h-4 w-4 accent-indigo-600 cursor-pointer"
                        />
                      </td>
                      <td class="p-2.5 font-mono text-[11px] font-bold text-slate-600">{{ p.module }}</td>
                      <td class="p-2.5">
                        <div class="font-bold text-slate-900">{{ p.label }}</div>
                        <div class="font-mono text-[11px] text-indigo-700">{{ p.code }}</div>
                      </td>
                      <td class="p-2.5">
                        <span class="px-2 py-0.5 rounded bg-slate-100 font-bold text-[10px]">{{ p.action_type }}</span>
                      </td>
                      <td class="p-2.5 text-slate-600">{{ p.description }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      }

      <!-- TAB: KNOWLEDGE BASE & DYNAMIC VALIDATION RULES -->
      @if (activeTab() === 'rag') {
        <div class="space-y-6">
          <!-- Dynamic Form & Fee Rules Engine (Auto-Synced to Knowledge Index) -->
          <div class="bg-white rounded-2xl border-2 border-indigo-200 p-5 shadow-sm space-y-4 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="font-bold text-slate-900 text-sm">Dynamic Form, Age, Domicile &amp; Fee Rules</h3>
                <p class="text-slate-500">Rules managed here automatically guide form checks, eligibility validation, and smart help responses.</p>
              </div>
              <label class="flex items-center gap-1.5 font-semibold cursor-pointer">
                <input type="checkbox" [(ngModel)]="rulesIncludeDeleted" (ngModelChange)="loadAdminRules()" class="accent-indigo-600" />
                <span>Show Trash</span>
              </label>
            </div>
            <div class="grid lg:grid-cols-12 gap-4 items-start">
              <div class="lg:col-span-7 space-y-2">
                @for (r of adminRules(); track r.id) {
                  <div class="p-3 rounded-xl border space-y-1" [class]="r.is_deleted ? 'bg-rose-50/50 border-rose-200 opacity-75' : 'bg-slate-50 border-slate-200'">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold mr-1">{{ r.category }}</span>
                        <span class="font-mono font-bold text-slate-900">{{ r.rule_code }}</span>
                        <span class="ml-2 font-bold text-slate-800">{{ r.title }}</span>
                      </div>
                      <div class="flex items-center gap-1.5">
                        @if (!r.is_deleted) {
                          <app-action-icon kind="edit" tooltip="Edit Rule" (pressed)="editAdminRule(r)" />
                          <app-action-icon kind="delete" tooltip="Soft Delete Rule" (pressed)="deleteAdminRule(r.id)" />
                        } @else {
                          <app-action-icon kind="restore" tooltip="Restore Rule" (pressed)="restoreAdminRule(r.id)" />
                        }
                      </div>
                    </div>
                    <p class="text-slate-700">{{ r.description }}</p>
                  </div>
                } @empty {
                  <p class="text-slate-400 p-4 text-center">No rules configured yet.</p>
                }
              </div>

              <div class="lg:col-span-5 p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                <div class="flex items-center justify-between">
                  <h4 class="font-bold text-slate-900 text-sm">{{ editingRuleId ? 'Edit Validation Rule' : 'Add New Rule' }}</h4>
                  @if (editingRuleId) {
                    <button type="button" (click)="resetRuleForm()" class="px-2.5 py-1 rounded bg-slate-200 font-bold cursor-pointer">Cancel</button>
                  }
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <input [(ngModel)]="ruleForm.rule_code" (ngModelChange)="rulePromptPreviewReady = false" [disabled]="!!editingRuleId" placeholder="Rule Code (e.g. DOB_AGE_WINDOW)" class="px-2.5 py-2 border rounded-lg bg-white disabled:bg-slate-100" />
                  <select [(ngModel)]="ruleForm.category" (ngModelChange)="rulePromptPreviewReady = false" class="px-2.5 py-2 border rounded-lg bg-white">
                    <option value="DOB">DOB</option>
                    <option value="RAJASTHAN">RAJASTHAN</option>
                    <option value="OUT_OF_RAJASTHAN">OUT_OF_RAJASTHAN</option>
                    <option value="ADDRESS">ADDRESS</option>
                    <option value="FEMALE_FEE">FEMALE_FEE</option>
                    <option value="MALE_FEE">MALE_FEE</option>
                    <option value="BANK">BANK</option>
                  </select>
                </div>
                <input [(ngModel)]="ruleForm.title" placeholder="Rule Title *" class="w-full px-2.5 py-2 border rounded-lg bg-white" />
                <textarea [(ngModel)]="ruleForm.description" (ngModelChange)="rulePromptPreviewReady = false" rows="3" placeholder="Describe the rule in plain language. Example: Candidate age must be between 15 and 60 years." class="w-full px-2.5 py-2 border rounded-lg bg-white"></textarea>
                <button type="button" (click)="previewAdminRulePrompt()" class="w-full py-2 rounded-lg border border-indigo-300 bg-indigo-50 text-indigo-900 font-bold cursor-pointer">
                  Preview Supported Rule
                </button>
                @if (rulePromptPreviewReady) {
                  <div class="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs">
                    <div class="font-bold text-emerald-900">Rule preview (deterministic settings)</div>
                    <pre class="mt-1 whitespace-pre-wrap font-mono text-emerald-950">{{ ruleFormConfigText }}</pre>
                  </div>
                } @else {
                  <p class="text-[11px] text-slate-500">Only supported age, address-length, and bank-number values are converted. Prompts are never executed as code.</p>
                }
                <label class="flex items-center gap-2 font-semibold cursor-pointer">
                  <input type="checkbox" [(ngModel)]="ruleForm.is_enabled" class="h-4 w-4 accent-emerald-600" />
                  <span>Rule Active &amp; Enforced</span>
                </label>
                <button type="button" (click)="saveAdminRule()" class="w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer">
                  {{ editingRuleId ? 'Update & Sync Rule' : 'Create & Sync Rule' }}
                </button>
              </div>
            </div>
          </div>

          <div class="grid lg:grid-cols-12 gap-6 items-start">
          <!-- Left: Smart Knowledge Assistant Playground -->
          <div class="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div>
              <h3 class="font-bold text-slate-900 text-sm">Smart Policy &amp; Rule Assistant Playground</h3>
              <p class="text-xs text-slate-500">Test portal policy Q&amp;A routing (Safety Check &rarr; Knowledge Lookup &rarr; Local Assistant Summary).</p>
            </div>
            <div class="space-y-2 text-xs">
              <div class="flex gap-2">
                <select [(ngModel)]="adminRagTier" class="px-3 py-2 border rounded-lg bg-white font-semibold">
                  <option value="AUTO">AUTO (Smart Routing)</option>
                  <option value="SLM">Fast Local Engine</option>
                  <option value="LLM">Detailed Local Engine</option>
                </select>
                <button type="button" (click)="runAdminRagTest()" [disabled]="adminRagBusy()" class="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold cursor-pointer disabled:opacity-50">
                  {{ adminRagBusy() ? 'Running...' : 'Test Assistant' }}
                </button>
              </div>
              <textarea [(ngModel)]="adminRagQuery" rows="2" placeholder="Ask a policy or fee rule question..." class="w-full px-3 py-2 border rounded-lg"></textarea>
            </div>

            @if (adminRagRes(); as res) {
              <div class="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-xs">
                <div class="flex flex-wrap justify-between gap-1 font-mono text-[11px] text-indigo-700 font-bold">
                  <span>{{ res.selected_tier }} | {{ res.model_used }}</span>
                  <span>{{ res.latency_ms }}ms · {{ res.execution_mode }}</span>
                </div>
                <pre class="whitespace-pre-wrap font-sans text-slate-800">{{ res.answer }}</pre>
                <div class="flex flex-wrap gap-1 pt-1">
                  @for (st of res.trace_steps || []; track st.node) {
                    <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">{{ st.node }}: {{ st.status }}</span>
                  }
                </div>
                <div class="space-y-1 pt-2 border-t border-slate-200">
                  <div class="font-bold text-slate-600 text-[11px]">Matched Knowledge Entries ({{ res.citations?.length || 0 }})</div>
                  @for (c of res.citations || []; track c.chunk_id) {
                    <div class="p-2 rounded bg-white border border-slate-200 flex justify-between gap-2">
                      <span><strong>[{{ c.source_type }}]</strong> {{ c.title }}</span>
                      <span class="font-mono font-bold text-indigo-700">{{ c.score }}</span>
                    </div>
                  }
                </div>
              </div>
            }

            <!-- Add New Knowledge Entry -->
            <div class="pt-3 border-t border-slate-200 space-y-2 text-xs">
              <h4 class="font-bold text-slate-900">Add Knowledge Entry</h4>
              <div class="grid grid-cols-2 gap-2">
                <select [(ngModel)]="ragIngestForm.source_type" class="px-2.5 py-2 border rounded-lg bg-white">
                  <option value="POLICY_DOC">POLICY_DOC</option>
                  <option value="FAQ">FAQ</option>
                  <option value="CIRCULAR">CIRCULAR</option>
                  <option value="COURSE_MASTER">COURSE_MASTER</option>
                </select>
                <input [(ngModel)]="ragIngestForm.source_id" placeholder="Source ID (optional)" class="px-2.5 py-2 border rounded-lg" />
              </div>
              <input [(ngModel)]="ragIngestForm.title" placeholder="Entry Title *" class="w-full px-3 py-2 border rounded-lg" />
              <textarea [(ngModel)]="ragIngestForm.content" rows="3" placeholder="Policy / FAQ text (auto PII-masked &amp; indexed)..." class="w-full px-3 py-2 border rounded-lg"></textarea>
              <button type="button" (click)="ingestVector()" class="w-full py-2 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">
                Save &amp; Index Knowledge Entry
              </button>
            </div>
          </div>

          <!-- Right: Indexed Knowledge Browser -->
          <div class="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div class="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h3 class="font-bold text-slate-900 text-sm">Knowledge Entries ({{ ragTotal() }})</h3>
                <p class="text-xs text-slate-500">Student Document Summaries Indexed: <strong>{{ ragDocVecCount() }}</strong></p>
              </div>
              <div class="flex flex-wrap gap-2 text-xs">
                <input [(ngModel)]="ragSearch" (ngModelChange)="ragPage.set(1); loadRagVectors()" placeholder="Search entries..." class="px-2.5 py-1.5 border rounded-lg" />
                <label class="flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" [(ngModel)]="ragIncludeDeleted" (ngModelChange)="loadRagVectors()" class="accent-indigo-600" />
                  <span>Show Trash</span>
                </label>
              </div>
            </div>

            <div class="space-y-2">
              @for (v of ragVectors(); track v.id) {
                <div class="p-3 rounded-xl border text-xs space-y-1.5" [class]="v.is_deleted ? 'border-rose-200 bg-rose-50/40' : 'border-slate-200 bg-slate-50'">
                  <div class="flex flex-wrap justify-between items-center gap-2">
                    <span class="font-bold text-slate-900">
                      <span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 mr-1">{{ v.source_type }}</span>
                      {{ v.title }}
                    </span>
                    <div class="flex items-center gap-1.5">
                      <span class="font-mono text-[11px] text-slate-500">Indexed</span>
                      @if (!v.is_deleted) {
                        <app-action-icon kind="delete" tooltip="Soft Delete Knowledge Entry" (pressed)="softDeleteVector(v.id)" />
                      } @else {
                        <app-action-icon kind="restore" tooltip="Restore Knowledge Entry" (pressed)="restoreVector(v.id)" />
                      }
                    </div>
                  </div>
                  <p class="text-slate-700">{{ v.chunk_text_masked }}</p>
                  <div class="font-mono text-[10px] text-slate-500 truncate">
                    ID: {{ v.id }}
                  </div>
                </div>
              } @empty {
                <p class="text-xs text-slate-400 text-center py-6">No knowledge entries match filter.</p>
              }
            </div>

            <app-pagination-bar
              [total]="ragTotal()"
              [page]="ragPage()"
              [pageSize]="ragPageSize()"
              [totalPages]="ragTotalPages()"
              (pageChange)="ragPage.set($event); loadRagVectors()"
              (pageSizeChange)="ragPageSize.set($event); ragPage.set(1); loadRagVectors()"
            />
          </div>
        </div>
        </div>
      }
        </div>
      </div>
    </div>
  `,
})
export class AdminPortalComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private api = inject(ApiService);
  private brandingSvc = inject(BrandingService);
  private toast = inject(ToastService);

  constructor() {
    effect(() => {
      const msg = this.banner();
      if (msg) {
        untracked(() => {
          if (/fail|error|invalid|unable|denied|cannot/i.test(msg)) {
            this.toast.error(msg, 'Admin Center');
          } else if (/warning|deleted|reset|cleared/i.test(msg)) {
            this.toast.warning(msg, 'Admin Center');
          } else {
            this.toast.success(msg, 'Admin Center');
          }
        });
        queueMicrotask(() => this.banner.set(''));
      }
    });
  }

  adminTabs: { key: AdminTab; label: string }[] = [
    { key: 'branding', label: 'Logo & Favicon' },
    { key: 'notifications', label: 'Notifications' },
    { key: 'accounts', label: 'Demo & Real Users' },
    { key: 'rbac', label: 'Roles & Permissions' },
    { key: 'models', label: 'AI Engines & Flows' },
    { key: 'rag', label: 'Knowledge & Rules' },
    { key: 'applications', label: 'Student Applications' },
    { key: 'flow', label: 'Flow Inspector' },
    { key: 'monitoring', label: 'Monitoring' },
    { key: 'ai-costs', label: 'AI Cost & Cloud Benchmark' },
    { key: 'janaadhaar', label: 'Jan Aadhaar' },
    { key: 'redis', label: 'Redis Cache' },
    { key: 'masters', label: 'Masters' },
    { key: 'dates', label: 'Dates & Schedules' },
    { key: 'seo', label: 'SEO & OTRs' },
  ];

  activeTab = signal<AdminTab>('branding');
  banner = signal('');
  brandAssetUploading = signal<'logo' | 'favicon' | null>(null);

  brandingForm: any = {
    portal_name: '',
    portal_subtitle: '',
    apply_ai_button_label: 'Apply with AI',
    logo_url: 'portal-logo.svg',
    favicon_url: 'favicon.svg',
    portal_mode: 'DEMO',
    show_demo_accounts: true,
    ai_photo_check_enabled: true,
    ai_photo_strict_block: false,
    ai_photo_provider: 'AUTO',
  };

  aiPhotoPolicyForm: { ai_photo_check_enabled: boolean; ai_photo_strict_block: boolean; ai_photo_provider: string } = {
    ai_photo_check_enabled: true,
    ai_photo_strict_block: false,
    ai_photo_provider: 'AUTO',
  };

  demoAccounts = signal<any[]>([]);
  editingDemoId: number | null = null;
  demoForm: any = { label: '', description: '', role: 'student', email: '', password: '', badge_color: 'indigo', sort_order: 1, is_enabled: true };
  demoSearch = signal('');
  demoRoleFilter = signal('');
  demoTrashFilter = signal<TrashFilter>('active');
  demoSortKey = signal('sort_order');
  demoSortDir = signal<'asc' | 'desc'>('asc');
  demoPage = signal(1);
  demoPageSize = signal(5);

  realUsers = signal<any[]>([]);
  editingRealUserId: string | null = null;
  realUserForm: any = { full_name: '', email: '', password: '', role: 'student' };
  adminRegBusy = signal(false);
  adminRegForm: any = {
    full_name: '',
    email: '',
    password: '',
    mobile: '',
    domicile_type: 'RAJASTHAN',
    jan_aadhaar_id: '',
    id_doc_type: 'AADHAAR',
    dob: '2006-07-15',
    gender_id: 1,
    address_line1: '',
    district_id: 1,
    district_name_other: '',
    pincode: '',
    create_otr_profile: true,
  };
  aiFlows = signal<any[]>([]);
  ollamaDiscovery = signal<any | null>(null);
  discoveringLocal = signal(false);
  userSearch = '';
  userRoleFilter = '';
  userTrashFilter = signal<TrashFilter>('active');
  userSortBy = 'full_name';
  userSortDir: 'asc' | 'desc' = 'asc';
  userPage = signal(1);
  userPageSize = signal(10);
  userTotal = signal(0);
  userTotalPages = signal(1);

  aiModels = signal<any[]>([]);
  editingModelId: number | null = null;
  modelForm: any = { provider: 'OLLAMA', model_alias: '', model_id: '', endpoint_url: 'http://127.0.0.1:11434', api_key: '', priority_order: 2, is_enabled: true };
  modelSearch = signal('');
  modelProviderFilter = signal('');
  modelTrashFilter = signal<TrashFilter>('active');
  modelSortKey = signal('priority_order');
  modelSortDir = signal<'asc' | 'desc'>('asc');
  modelPage = signal(1);
  modelPageSize = signal(5);

  flowEntities = signal<any>(null);
  flowEntSearch = signal('');
  flowEntTypeFilter = signal('');
  flowTrashFilter = signal<TrashFilter>('active');
  flowEntPage = signal(1);
  flowEntPageSize = signal(6);

  adminApplications = signal<any[]>([]);
  adminAppCostSummary = signal<any | null>(null);
  adminAppSearch = '';
  adminAppStatusFilter = '';
  adminAppDomicileFilter = '';
  adminAppCourseFilter = signal('');
  adminAppStreamFilter = signal('');
  adminAppGenderFilter = signal('');
  adminAppTrashFilter = signal<TrashFilter>('active');
  adminAppSortBy = 'submitted_at';
  adminAppSortDir: 'asc' | 'desc' = 'desc';
  adminAppPage = signal(1);
  adminAppPageSize = signal(10);
  adminAppTotal = signal(0);
  adminAppTotalPages = signal(1);
  selectedAdminApp = signal<any>(null);
  adminAppDecisionRemarks = '';
  adminAppEditing = signal(false);
  adminAppEditBusy = signal(false);
  adminAppEditForm: any = {};
  adminInspectBusy = signal(false);
  adminAppAiResult = signal<any | null>(null);
  customExportModalOpen = signal(false);
  availableExportColumns = [
    { key: 'application_no', label: 'Application No' },
    { key: 'submission_mode', label: 'Application Method' },
    { key: 'otr_number', label: 'OTR Number' },
    { key: 'full_name', label: 'Student Name' },
    { key: 'course_code', label: 'Course Code' },
    { key: 'course_name', label: 'Course Name' },
    { key: 'stream_code', label: 'Stream' },
    { key: 'domicile_type', label: 'Domicile' },
    { key: 'gender_label', label: 'Gender' },
    { key: 'total_fee', label: 'Total Fee' },
    { key: 'late_fee', label: 'Late Fee' },
    { key: 'fee_window_status', label: 'Fee Window' },
    { key: 'status', label: 'Status' },
    { key: 'enrollment_no', label: 'Enrollment No' },
    { key: 'submitted_at', label: 'Submitted At' },
  ];
  selectedExportFields = signal<string[]>([
    'application_no',
    'submission_mode',
    'otr_number',
    'full_name',
    'course_code',
    'stream_code',
    'domicile_type',
    'gender_label',
    'total_fee',
    'late_fee',
    'status',
    'enrollment_no',
  ]);
  filteredAdminApplications = computed(() =>
    this.adminApplications().filter((a) => {
      if (!this.trashPred(this.adminAppTrashFilter())(a)) return false;
      if (this.adminAppCourseFilter() && a.course_code !== this.adminAppCourseFilter()) return false;
      if (this.adminAppStreamFilter() && a.stream_code !== this.adminAppStreamFilter()) return false;
      if (this.adminAppGenderFilter() && a.gender_label !== this.adminAppGenderFilter()) return false;
      return true;
    })
  );
  selectedFlowEntity: { entity_type: string; entity_id: string } | null = null;
  flowNoteInput = '';

  flowSteps = signal<any[]>([]);
  stepSearch = signal('');
  stepActorFilter = signal('');
  stepTrashFilter = signal<TrashFilter>('active');
  stepPage = signal(1);
  stepPageSize = signal(5);

  metrics = signal<any>(null);
  aiCosts = signal<any | null>(null);
  aiCostDays = signal<number>(0);
  aiCostFromDate = signal<string>('');
  aiCostToDate = signal<string>('');
  aiCostSearch = signal<string>('');
  aiCostTier = signal<string>('');
  aiCostModelFilter = signal<string>('');
  aiCostSortBy = signal<string>('created_at');
  aiCostSortDir = signal<'asc' | 'desc'>('desc');
  aiCostPage = signal<number>(1);
  aiCostPageSize = signal<number>(10);
  perfSearch = signal('');
  perfSortKey = signal('calls');
  perfSortDir = signal<'asc' | 'desc'>('desc');
  perfPage = signal(1);
  perfPageSize = signal(5);
  actSearch = signal('');
  actTrashFilter = signal<TrashFilter>('active');
  actPage = signal(1);
  actPageSize = signal(6);

  jaConfig: any = { mode: 'MOCK_DATA', api_base_url: '', client_id: '', api_key_masked: '', timeout_ms: 5000, mock_samples: [] };
  jaApiKeyInput = '';
  jaTestId = '8492017463';
  jaTestOtpInput = '';
  jaTestOtpPrompt = signal('');
  jaTestResult = signal<any | null>(null);

  redisForm: any = {
    mode: 'AUTO_FALLBACK',
    host: '127.0.0.1',
    port: 6379,
    db_index: 0,
    username: '',
    password_masked: '',
    use_tls: false,
    key_prefix: 'otr:',
    default_ttl_seconds: 3600,
    session_ttl_seconds: 604800,
    connect_timeout_ms: 1500,
    socket_timeout_ms: 2000,
    max_connections: 20,
    is_enabled: true,
  };
  redisPasswordInput = '';
  redisClearPassword = false;
  redisRuntime = signal<any>(null);
  redisTestResult = signal<any>(null);
  redisKeys = signal<any[]>([]);
  redisKeyPattern = signal('*');
  redisKeyPage = signal(1);
  redisKeyPageSize = signal(6);
  redisKeyView = computed(() =>
    applyTableQuery(this.redisKeys(), {
      search: '',
      page: this.redisKeyPage(),
      pageSize: this.redisKeyPageSize(),
    })
  );

  adminMasters = signal<any>(null);
  masterTrashFilter = signal<TrashFilter>('active');
  mCourseSearch = signal('');
  mCoursePage = signal(1);
  mCoursePageSize = signal(5);
  editingCourseId: number | null = null;
  courseForm: any = { code: '', name: '', base_fee: 600, theory_subject_fee: 300, practical_subject_fee: 200 };

  mSubSearch = signal('');
  mSubCourseFilter = signal('');
  mSubPage = signal(1);
  mSubPageSize = signal(5);
  editingSubjectId: number | null = null;
  subjectForm: any = { course_id: 1, code: '', name: '', subject_type: 'THEORY' };

  editingStreamId: number | null = null;
  streamForm: any = { code: '', label: '' };
  editingGenderId: number | null = null;
  genderForm: any = { code: '', label: '', is_fee_exempt: false };

  mDistSearch = signal('');
  mDistPage = signal(1);
  mDistPageSize = signal(6);
  editingDistId: number | null = null;
  distCode = '';
  distName = '';

  docReqCourseFilter = signal('');
  editingDocReqId: number | null = null;
  docReqQualsCsv = '8TH_PASSED, 9TH_PASSED, 10TH_FAILED';
  docReqForm: any = {
    course_id: 1,
    doc_category: 'MARKSHEET_10TH_ELIGIBILITY',
    doc_label: '',
    eligibility_rule_text: '',
    is_mandatory: true,
    allowed_formats: 'PDF,JPG,PNG',
    max_size_mb: 5,
    is_active: true,
  };

  mSchPage = signal(1);
  mSchPageSize = signal(8);
  schCourseFilter = signal('');
  schStatusFilter = signal('');
  schTrashFilter = signal<TrashFilter>('active');
  editingScheduleId: number | null = null;
  scheduleForm: any = {
    course_id: 1,
    stream_id: 1,
    start_date: new Date().toISOString().slice(0, 10),
    start_time: '09:00',
    normal_close_date: new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10),
    normal_close_time: '23:59',
    end_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    end_time: '23:59',
    late_fee_type: 'FIXED',
    late_fee_amount: 0,
    apply_late_fee_to_exempt: false,
  };
  adminRules = signal<any[]>([]);
  rulesIncludeDeleted = false;
  editingRuleId: number | null = null;
  ruleForm: any = { rule_code: '', category: 'DOB', title: '', description: '', is_enabled: true };
  ruleFormConfigText = '{}';
  rulePromptPreviewReady = false;

  seoList = signal<any[]>([]);
  seoSearch = signal('');
  seoTrashFilter = signal<TrashFilter>('active');
  seoPage = signal(1);
  seoPageSize = signal(5);
  seoForm: any = { route_path: '/', meta_title: '', meta_desc: '', keywords: '' };

  notificationsList = signal<any[]>([]);
  notifSearch = signal('');
  notifCatFilter = signal('');
  notifTrashFilter = signal<TrashFilter>('active');
  notifPage = signal(1);
  notifPageSize = signal(5);
  editingNotifId: number | null = null;
  notifForm: any = { title: '', message: '', category: 'ADMISSION', badge_text: 'NEW', is_pinned: false, is_active: true };

  studentOtrs = signal<any[]>([]);
  otrSearch = '';
  otrTrashFilter = signal<TrashFilter>('active');
  otrPage = signal(1);
  otrPageSize = signal(6);
  otrTotal = signal(0);
  otrTotalPages = signal(1);

  // RBAC Roles & Action Permissions
  rbacRoles = signal<any[]>([]);
  rbacPermissions = signal<any[]>([]);
  rbacMatrixMap = signal<Record<string, string[]>>({});
  selectedRoleCode = signal<string>('student');
  selectedRolePerms = signal<string[]>([]);
  permSearch = signal('');
  permModuleFilter = signal('');
  roleForm = { code: '', label: '', description: '' };

  // RAG & Vectors
  ragVectors = signal<any[]>([]);
  ragDocVecCount = signal(0);
  ragSearch = '';
  ragIncludeDeleted = false;
  ragPage = signal(1);
  ragPageSize = signal(5);
  ragTotal = signal(0);
  ragTotalPages = signal(1);
  ragIngestForm = { source_type: 'POLICY_DOC', source_id: '', title: '', content: '' };
  adminRagQuery = 'Which female students get Rs 0 free fee and how does Old OTR reuse work?';
  adminRagTier: 'AUTO' | 'SLM' | 'LLM' = 'AUTO';
  adminRagBusy = signal(false);
  adminRagRes = signal<any | null>(null);

  private trashPred(mode: TrashFilter): (r: any) => boolean {
    if (mode === 'active') return (r) => !r.is_deleted;
    if (mode === 'deleted') return (r) => !!r.is_deleted;
    return () => true;
  }

  pagedDemoAccounts = computed(() => {
    const preds: ((r: any) => boolean)[] = [this.trashPred(this.demoTrashFilter())];
    if (this.demoRoleFilter()) preds.push((r) => r.role === this.demoRoleFilter());
    return applyTableQuery(this.demoAccounts(), {
      search: this.demoSearch(),
      searchFields: [(r) => r.label, (r) => r.email],
      predicates: preds,
      sortKey: this.demoSortKey(),
      sortDir: this.demoSortDir(),
      page: this.demoPage(),
      pageSize: this.demoPageSize(),
    });
  });

  filteredRealUsers = computed(() => this.realUsers().filter(this.trashPred(this.userTrashFilter())));
  filteredOtrs = computed(() => this.studentOtrs().filter(this.trashPred(this.otrTrashFilter())));
  filteredStreams = computed(() => (this.adminMasters()?.streams ?? []).filter(this.trashPred(this.masterTrashFilter())));
  filteredGenders = computed(() => (this.adminMasters()?.genders ?? []).filter(this.trashPred(this.masterTrashFilter())));

  rbacModules = computed(() => Array.from(new Set(this.rbacPermissions().map((p) => p.module))));
  filteredRbacPerms = computed(() => {
    const q = this.permSearch().trim().toLowerCase();
    const mod = this.permModuleFilter();
    return this.rbacPermissions().filter((p) => {
      if (mod && p.module !== mod) return false;
      if (q && !p.code.toLowerCase().includes(q) && !p.label.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  pagedAiModels = computed(() => {
    const preds: ((r: any) => boolean)[] = [this.trashPred(this.modelTrashFilter())];
    if (this.modelProviderFilter()) preds.push((r) => r.provider === this.modelProviderFilter());
    return applyTableQuery(this.aiModels(), {
      search: this.modelSearch(),
      searchFields: [(r) => r.model_alias, (r) => r.model_id, (r) => r.provider],
      predicates: preds,
      sortKey: this.modelSortKey(),
      sortDir: this.modelSortDir(),
      page: this.modelPage(),
      pageSize: this.modelPageSize(),
    });
  });

  pagedFlowEntities = computed(() => {
    const fe = this.flowEntities();
    const combined = [...(fe?.applications ?? []), ...(fe?.otr_profiles ?? [])];
    const preds: ((r: any) => boolean)[] = [this.trashPred(this.flowTrashFilter())];
    if (this.flowEntTypeFilter()) preds.push((r) => r.entity_type === this.flowEntTypeFilter());
    return applyTableQuery(combined, {
      search: this.flowEntSearch(),
      searchFields: [(r) => r.label, (r) => r.status],
      predicates: preds,
      page: this.flowEntPage(),
      pageSize: this.flowEntPageSize(),
    });
  });

  pagedFlowSteps = computed(() => {
    const preds: ((r: any) => boolean)[] = [this.trashPred(this.stepTrashFilter())];
    if (this.stepActorFilter()) preds.push((s) => s.actor_type === this.stepActorFilter());
    return applyTableQuery(this.flowSteps(), {
      search: this.stepSearch(),
      searchFields: [(s) => s.step_name, (s) => s.model_used],
      predicates: preds,
      page: this.stepPage(),
      pageSize: this.stepPageSize(),
    });
  });

  pagedModelPerf = computed(() =>
    applyTableQuery(this.metrics()?.model_performance ?? [], {
      search: this.perfSearch(),
      searchFields: [(p: any) => p.model_or_agent],
      sortKey: this.perfSortKey(),
      sortDir: this.perfSortDir(),
      page: this.perfPage(),
      pageSize: this.perfPageSize(),
    })
  );

  pagedActivities = computed(() =>
    applyTableQuery(this.metrics()?.recent_user_activities ?? [], {
      search: this.actSearch(),
      searchFields: [(a: any) => a.step_name, (a: any) => a.actor_type],
      predicates: [this.trashPred(this.actTrashFilter())],
      page: this.actPage(),
      pageSize: this.actPageSize(),
    })
  );

  pagedCourses = computed(() =>
    applyTableQuery(this.adminMasters()?.courses ?? [], {
      search: this.mCourseSearch(),
      searchFields: [(c: any) => c.code, (c: any) => c.name],
      predicates: [this.trashPred(this.masterTrashFilter())],
      page: this.mCoursePage(),
      pageSize: this.mCoursePageSize(),
    })
  );

  pagedMasterSubjects = computed(() => {
    const preds: ((s: any) => boolean)[] = [this.trashPred(this.masterTrashFilter())];
    if (this.mSubCourseFilter()) preds.push((s) => String(s.course_id) === this.mSubCourseFilter());
    return applyTableQuery(this.adminMasters()?.subjects ?? [], {
      search: this.mSubSearch(),
      searchFields: [(s) => s.name, (s) => s.code],
      predicates: preds,
      page: this.mSubPage(),
      pageSize: this.mSubPageSize(),
    });
  });

  pagedDistricts = computed(() =>
    applyTableQuery(this.adminMasters()?.rajasthan_districts ?? [], {
      search: this.mDistSearch(),
      searchFields: [(d: any) => d.name, (d: any) => d.code],
      predicates: [this.trashPred(this.masterTrashFilter())],
      page: this.mDistPage(),
      pageSize: this.mDistPageSize(),
    })
  );

  filteredDocReqs = computed(() => {
    const tf = this.trashPred(this.masterTrashFilter());
    const cf = this.docReqCourseFilter();
    return (this.adminMasters()?.course_document_requirements ?? []).filter(
      (r: any) => tf(r) && (!cf || String(r.course_id) === cf)
    );
  });

  pagedSchedules = computed(() => {
    const preds: ((s: any) => boolean)[] = [this.trashPred(this.schTrashFilter())];
    if (this.schCourseFilter()) preds.push((s) => String(s.course_id) === this.schCourseFilter());
    if (this.schStatusFilter() === 'open') preds.push((s) => !!s.is_currently_open);
    if (this.schStatusFilter() === 'closed') preds.push((s) => !s.is_currently_open);
    return applyTableQuery(this.adminMasters()?.schedules ?? [], {
      predicates: preds,
      page: this.mSchPage(),
      pageSize: this.mSchPageSize(),
    });
  });

  pagedSeo = computed(() =>
    applyTableQuery(this.seoList(), {
      search: this.seoSearch(),
      searchFields: [(s) => s.route_path, (s) => s.meta_title],
      predicates: [this.trashPred(this.seoTrashFilter())],
      page: this.seoPage(),
      pageSize: this.seoPageSize(),
    })
  );

  pagedNotifications = computed(() => {
    const preds: ((n: any) => boolean)[] = [this.trashPred(this.notifTrashFilter())];
    if (this.notifCatFilter()) preds.push((n) => n.category === this.notifCatFilter());
    return applyTableQuery(this.notificationsList(), {
      search: this.notifSearch(),
      searchFields: [(n) => n.title, (n) => n.message, (n) => n.badge_text],
      predicates: preds,
      page: this.notifPage(),
      pageSize: this.notifPageSize(),
    });
  });

  icon(activeCol: string, dir: 'asc' | 'desc', col: string): string {
    return activeCol !== col ? '↕' : dir === 'asc' ? '↑' : '↓';
  }
  toggleDemoSort(col: string): void {
    if (this.demoSortKey() === col) this.demoSortDir.set(this.demoSortDir() === 'asc' ? 'desc' : 'asc');
    else { this.demoSortKey.set(col); this.demoSortDir.set('asc'); }
  }
  toggleModelSort(col: string): void {
    if (this.modelSortKey() === col) this.modelSortDir.set(this.modelSortDir() === 'asc' ? 'desc' : 'asc');
    else { this.modelSortKey.set(col); this.modelSortDir.set('asc'); }
  }
  togglePerfSort(col: string): void {
    if (this.perfSortKey() === col) this.perfSortDir.set(this.perfSortDir() === 'asc' ? 'desc' : 'asc');
    else { this.perfSortKey.set(col); this.perfSortDir.set('desc'); }
  }
  toggleUserSort(col: string): void {
    if (this.userSortBy === col) this.userSortDir = this.userSortDir === 'asc' ? 'desc' : 'asc';
    else { this.userSortBy = col; this.userSortDir = 'asc'; }
    this.loadRealUsers();
  }
  courseNameById(id: number): string {
    return this.adminMasters()?.courses.find((c: any) => c.id === id)?.code || String(id);
  }
  streamCodeById(id: number): string {
    return this.adminMasters()?.streams.find((s: any) => s.id === id)?.code || String(id);
  }

  async ngOnInit(): Promise<void> {
    this.route.queryParams.subscribe((params) => {
      const requested = (params['tab'] || '').trim() as AdminTab;
      const valid = this.adminTabs.some((t) => t.key === requested);
      const targetTab: AdminTab = valid ? requested : 'branding';
      if (this.activeTab() !== targetTab || !this.brandingForm.portal_name) {
        void this.switchTab(targetTab);
      }
    });
  }

  async switchTab(tab: AdminTab): Promise<void> {
    this.activeTab.set(tab);
    this.banner.set('');
    if (tab === 'branding') this.brandingForm = await this.api.getAdminBranding();
    if (tab === 'notifications') this.notificationsList.set(await this.api.getAdminNotifications());
    if (tab === 'accounts') {
      this.demoAccounts.set(await this.api.getAdminDemoAccounts());
      await this.loadRealUsers();
      if (!this.adminMasters()) {
        this.adminMasters.set(await this.api.getAllMastersAdmin(true));
      }
    }
    if (tab === 'rbac') await this.loadRbacMatrix();
    if (tab === 'models') {
      await this.loadModels();
      this.aiPhotoPolicyForm = await this.api.getAiPhotoPolicy();
      this.aiFlows.set(await this.api.getAdminAiFlows());
    }
    if (tab === 'rag') {
      await this.loadRagVectors();
      await this.loadAdminRules();
    }
    if (tab === 'applications') {
      if (!this.adminMasters()) {
        this.adminMasters.set(await this.api.getAllMastersAdmin(true));
      }
      await this.loadAdminApplications();
    }
    if (tab === 'flow') this.flowEntities.set(await this.api.getFlowEntities(true));
    if (tab === 'monitoring') await this.refreshMetrics();
    if (tab === 'ai-costs') await this.loadAiCosts();
    if (tab === 'janaadhaar') this.jaConfig = await this.api.getJanAadhaarConfig();
    if (tab === 'redis') await this.loadRedisSettings();
    if (tab === 'masters' || tab === 'dates') this.adminMasters.set(await this.api.getAllMastersAdmin(true));
    if (tab === 'seo') {
      this.seoList.set(await this.api.getSeoList());
      await this.loadStudentOtrs();
    }
  }

  async refreshMetrics(): Promise<void> {
    const [m] = await Promise.all([
      this.api.getMonitoringMetrics(this.actTrashFilter() !== 'active'),
      this.loadAiCosts(),
    ]);
    this.metrics.set(m);
  }

  async loadAiCosts(): Promise<void> {
    const res = await this.api.getAdminAiCosts({
      days: this.aiCostDays(),
      from_date: this.aiCostFromDate(),
      to_date: this.aiCostToDate(),
      search: this.aiCostSearch(),
      tier: this.aiCostTier(),
      model_filter: this.aiCostModelFilter(),
      sort_by: this.aiCostSortBy(),
      sort_dir: this.aiCostSortDir(),
      page: this.aiCostPage(),
      page_size: this.aiCostPageSize(),
      include_deleted: this.actTrashFilter() !== 'active',
    });
    this.aiCosts.set(res);
  }

  setAiCostDaysPreset(days: number): void {
    this.aiCostDays.set(days);
    this.aiCostFromDate.set('');
    this.aiCostToDate.set('');
    this.aiCostPage.set(1);
    this.loadAiCosts();
  }

  toggleAiCostSort(col: string): void {
    if (this.aiCostSortBy() === col) {
      this.aiCostSortDir.set(this.aiCostSortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.aiCostSortBy.set(col);
      this.aiCostSortDir.set('desc');
    }
    this.aiCostPage.set(1);
    this.loadAiCosts();
  }

  resetAiCostFilters(): void {
    this.aiCostDays.set(0);
    this.aiCostFromDate.set('');
    this.aiCostToDate.set('');
    this.aiCostSearch.set('');
    this.aiCostTier.set('');
    this.aiCostModelFilter.set('');
    this.aiCostSortBy.set('created_at');
    this.aiCostSortDir.set('desc');
    this.aiCostPage.set(1);
    this.loadAiCosts();
  }

  exportAiCostCsv(): void {
    const ac = this.aiCosts();
    if (!ac) return;
    const rows = ac.requests?.items || [];
    const header = ['Timestamp', 'Date', 'Step', 'Tier', 'Model', 'PromptTokens', 'CompletionTokens', 'TotalTokens', 'LatencyMs', 'ActualUSD', 'GoogleUSD', 'MetaUSD', 'MicrosoftUSD', 'AmazonUSD'];
    const lines = [header.join(',')];
    for (const r of rows) {
      lines.push([
        r.created_at || '',
        r.date || '',
        r.step_name || '',
        r.ai_tier || '',
        `"${String(r.model_used || '').replace(/"/g, '""')}"`,
        r.prompt_tokens ?? 0,
        r.completion_tokens ?? 0,
        r.total_tokens ?? 0,
        r.latency_ms ?? 0,
        r.actual_cost_usd ?? 0,
        r.google_cost_usd ?? 0,
        r.meta_cost_usd ?? 0,
        r.microsoft_cost_usd ?? 0,
        r.amazon_cost_usd ?? 0,
      ].join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-cost-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async loadRealUsers(): Promise<void> {
    const res = await this.api.getAdminUsers({
      search: this.userSearch,
      role: this.userRoleFilter,
      include_deleted: true,
      sort_by: this.userSortBy,
      sort_dir: this.userSortDir,
      page: this.userPage(),
      page_size: this.userPageSize(),
    });
    this.realUsers.set(res.items || []);
    this.userTotal.set(res.total || 0);
    this.userTotalPages.set(res.total_pages || 1);
  }

  async loadStudentOtrs(): Promise<void> {
    const res = await this.api.getAllStudentOtrs({ search: this.otrSearch, include_deleted: true, page: this.otrPage(), page_size: this.otrPageSize() });
    this.studentOtrs.set(res.items || []);
    this.otrTotal.set(res.total || 0);
    this.otrTotalPages.set(res.total_pages || 1);
  }

  exportUsersCsv(): void { exportRowsToCsv('portal_users.csv', this.filteredRealUsers(), ['email', 'full_name', 'role', 'is_active', 'is_deleted']); }
  exportOtrCsv(): void { exportRowsToCsv('student_otrs.csv', this.filteredOtrs(), ['otr_number', 'full_name', 'domicile_type', 'is_kyc_verified', 'is_deleted']); }

  // Branding
  async uploadBrandAsset(event: Event, kind: 'logo' | 'favicon'): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.brandAssetUploading.set(kind);
    try {
      const presign = await this.api.presignUpload(`BRAND_${kind.toUpperCase()}`, file.name, file.type || 'image/png');
      await this.api.uploadToPresignedUrl(presign.upload_url, file);
      if (kind === 'logo') this.brandingForm.logo_url = presign.download_url;
      else this.brandingForm.favicon_url = presign.download_url;
      this.banner.set(`Uploaded ${kind}: ${file.name}. Click Save to apply.`);
    } catch (err: any) {
      this.banner.set(err?.error?.detail || `Could not upload the ${kind}. Please try again.`);
    } finally {
      input.value = '';
      this.brandAssetUploading.set(null);
    }
  }
  async saveBranding(): Promise<void> {
    const res = await this.api.updateAdminBranding(this.brandingForm);
    await this.brandingSvc.loadBranding();
    this.banner.set(res.message);
  }
  async saveAiPhotoPolicy(): Promise<void> {
    const res = await this.api.updateAiPhotoPolicy(this.aiPhotoPolicyForm);
    await this.brandingSvc.loadBranding();
    this.banner.set(
      `${res.message}: AI Photo Check is ${res.ai_photo_check_enabled ? 'ON' : 'OFF'} (Provider: ${res.ai_photo_provider})`
    );
  }
  async resetBranding(): Promise<void> {
    const res = await this.api.resetAdminBranding();
    this.brandingForm = await this.api.getAdminBranding();
    await this.brandingSvc.loadBranding();
    this.banner.set(res.message);
  }

  // Demo Accounts CRUD + Soft Delete
  editDemoEntry(d: any): void { this.editingDemoId = d.id; this.demoForm = { ...d }; }
  resetDemoForm(): void { this.editingDemoId = null; this.demoForm = { label: '', description: '', role: 'student', email: '', password: '', badge_color: 'indigo', sort_order: 1, is_enabled: true }; }
  async saveDemoEntry(): Promise<void> {
    if (this.editingDemoId) await this.api.updateAdminDemoAccount(this.editingDemoId, this.demoForm);
    else await this.api.createAdminDemoAccount(this.demoForm);
    this.resetDemoForm();
    this.demoAccounts.set(await this.api.getAdminDemoAccounts());
    await this.loadRealUsers();
    this.banner.set('Demo account saved.');
  }
  async toggleDemoEntry(d: any): Promise<void> { await this.api.updateAdminDemoAccount(d.id, { ...d, is_enabled: !d.is_enabled }); this.demoAccounts.set(await this.api.getAdminDemoAccounts()); }
  async removeDemoEntry(id: number): Promise<void> { const r = await this.api.deleteAdminDemoAccount(id); this.demoAccounts.set(await this.api.getAdminDemoAccounts()); this.banner.set(r.message); }
  async restoreDemoEntry(id: number): Promise<void> { const r = await this.api.restoreAdminDemoAccount(id); this.demoAccounts.set(await this.api.getAdminDemoAccounts()); this.banner.set(r.message); }

  // Real Users CRUD + Soft Delete
  editRealUser(u: any): void { this.editingRealUserId = u.id; this.realUserForm = { full_name: u.full_name, email: u.email, password: '', role: u.role }; }
  resetRealUserForm(): void { this.editingRealUserId = null; this.realUserForm = { full_name: '', email: '', password: '', role: 'student' }; }
  async saveRealUser(): Promise<void> {
    if (this.editingRealUserId) {
      await this.api.updateAdminUser(this.editingRealUserId, { full_name: this.realUserForm.full_name, role: this.realUserForm.role, new_password: this.realUserForm.password || null });
      this.banner.set('Real user updated.');
    } else {
      await this.api.createAdminUser(this.realUserForm);
      this.banner.set('Real user created.');
    }
    this.resetRealUserForm();
    await this.loadRealUsers();
  }
  async toggleUserActive(u: any): Promise<void> { await this.api.updateAdminUser(u.id, { is_active: !u.is_active }); await this.loadRealUsers(); }
  async changeUserRole(u: any, r: string): Promise<void> { await this.api.updateAdminUser(u.id, { role: r }); await this.loadRealUsers(); }
  async resetUserPassword(u: any): Promise<void> { const pw = prompt(`New password for ${u.email}:`, 'Student@123'); if (pw) { await this.api.updateAdminUser(u.id, { new_password: pw }); this.banner.set('Password updated.'); } }
  async softDeleteRealUser(u: any): Promise<void> { try { const r = await this.api.deleteAdminUser(u.id); await this.loadRealUsers(); this.banner.set(r.message); } catch (e: any) { this.banner.set(e?.error?.detail || 'Cannot delete'); } }
  async restoreRealUser(u: any): Promise<void> { const r = await this.api.restoreAdminUser(u.id); await this.loadRealUsers(); this.banner.set(r.message); }

  async registerStudentOnBehalf(): Promise<void> {
    if (!this.adminRegForm.full_name?.trim() || !this.adminRegForm.email?.trim() || !this.adminRegForm.password?.trim()) {
      this.banner.set('Full Name, Email, and Password are required to register a student.');
      return;
    }
    this.adminRegBusy.set(true);
    try {
      const payload = { ...this.adminRegForm };
      const res = await this.api.registerStudentByAdmin(payload);
      this.banner.set(`${res.message}${res.otr_number ? ' · OTR: ' + res.otr_number : ''}`);
      this.adminRegForm.full_name = '';
      this.adminRegForm.email = '';
      this.adminRegForm.password = '';
      this.adminRegForm.mobile = '';
      this.adminRegForm.jan_aadhaar_id = '';
      this.adminRegForm.address_line1 = '';
      this.adminRegForm.pincode = '';
      await this.loadRealUsers();
    } catch (err: any) {
      this.banner.set(err?.error?.detail || 'Failed to register student.');
    } finally {
      this.adminRegBusy.set(false);
    }
  }

  // AI Models CRUD + Per-Flow Governance + Local Discovery
  async discoverOllamaModels(): Promise<void> {
    this.discoveringLocal.set(true);
    try {
      const res = await this.api.getAdminOllamaModels();
      this.ollamaDiscovery.set(res);
      this.banner.set(res.reachable ? `Found ${(res.models || []).length} installed local model(s).` : 'Local engine is not running on port 11434.');
    } finally {
      this.discoveringLocal.set(false);
    }
  }
  useDiscoveredLocalModel(modelName: string): void {
    this.editingModelId = null;
    this.modelForm = {
      provider: 'OLLAMA',
      model_alias: modelName,
      model_id: modelName,
      endpoint_url: 'http://127.0.0.1:11434',
      api_key: '',
      priority_order: 1,
      is_enabled: true,
    };
    this.banner.set(`Populated route form with local model "${modelName}". Click Save Model to add.`);
  }
  async saveAiFlow(flow: any): Promise<void> {
    const res = await this.api.updateAdminAiFlow(flow.flow_key, {
      engine_type: flow.engine_type,
      model_id: flow.model_id,
      timeout_ms: Number(flow.timeout_ms) || 12000,
      is_enabled: !!flow.is_enabled,
      notes: flow.notes || null,
    });
    this.aiFlows.set(await this.api.getAdminAiFlows());
    this.banner.set(res.message || `Updated flow ${flow.flow_key}.`);
  }
  async loadModels(): Promise<void> { this.aiModels.set(await this.api.getAiModels()); }
  editModel(m: any): void { this.editingModelId = m.id; this.modelForm = { ...m, api_key: '' }; }
  resetModelForm(): void { this.editingModelId = null; this.modelForm = { provider: 'OLLAMA', model_alias: '', model_id: '', endpoint_url: 'http://127.0.0.1:11434', api_key: '', priority_order: 2, is_enabled: true }; }
  async saveModel(): Promise<void> {
    if (this.editingModelId) await this.api.updateAiModel(this.editingModelId, this.modelForm);
    else await this.api.saveAiModel(this.modelForm);
    this.resetModelForm();
    await this.loadModels();
    this.banner.set('AI Model route saved.');
  }
  async toggleModel(m: any): Promise<void> { await this.api.updateAiModel(m.id, { ...m, is_enabled: !m.is_enabled }); await this.loadModels(); }
  async pingModel(id: number): Promise<void> { const res = await this.api.pingAiModel(id); this.banner.set(`${res.model_alias}: ${res.detail} (${res.latency_ms}ms)`); }
  async softDeleteModel(id: number): Promise<void> { const r = await this.api.deleteAiModel(id); await this.loadModels(); this.banner.set(r.message); }
  async restoreModel(id: number): Promise<void> { const r = await this.api.restoreAiModel(id); await this.loadModels(); this.banner.set(r.message); }

  // Flow & Audit CRUD + Soft Delete
  async loadTimeline(entityType: string, entityId: string): Promise<void> {
    this.selectedFlowEntity = { entity_type: entityType, entity_id: entityId };
    const res = await this.api.inspectFlow(entityType, entityId, true);
    this.flowSteps.set(res.steps || []);
    this.stepPage.set(1);
  }
  async addNoteToFlow(): Promise<void> {
    if (!this.selectedFlowEntity || !this.flowNoteInput.trim()) return;
    await this.api.addFlowNote(this.selectedFlowEntity.entity_type, this.selectedFlowEntity.entity_id, this.flowNoteInput);
    this.flowNoteInput = '';
    await this.loadTimeline(this.selectedFlowEntity.entity_type, this.selectedFlowEntity.entity_id);
    this.banner.set('Admin note added to flow.');
  }
  async softDeleteFlowApp(id: string): Promise<void> { const r = await this.api.deleteApplicationAdmin(id); this.flowEntities.set(await this.api.getFlowEntities(true)); this.banner.set(r.message); }
  async restoreFlowApp(id: string): Promise<void> { const r = await this.api.restoreApplicationAdmin(id); this.flowEntities.set(await this.api.getFlowEntities(true)); this.banner.set(r.message); }

  // Student Applications Admin CRUD + Approve/Reject
  async loadAdminApplications(): Promise<void> {
    const res = await this.api.getAdminApplications({
      search: this.adminAppSearch,
      status_filter: this.adminAppStatusFilter,
      domicile_type: this.adminAppDomicileFilter,
      include_deleted: this.adminAppTrashFilter() !== 'active',
      sort_by: this.adminAppSortBy,
      sort_dir: this.adminAppSortDir,
      page: this.adminAppPage(),
      page_size: this.adminAppPageSize(),
    });
    this.adminApplications.set(res.items || []);
    this.adminAppCostSummary.set(res.ai_costing_summary || null);
    this.adminAppTotal.set(res.total || 0);
    this.adminAppTotalPages.set(res.total_pages || 1);
  }

  async inspectAdminApplication(appId: string): Promise<void> {
    this.adminAppAiResult.set(null);
    const detail = await this.api.getAdminApplicationDetail(appId);
    this.selectedAdminApp.set(detail);
    this.adminAppDecisionRemarks = detail.application.review_remarks || '';
    this.adminAppEditing.set(false);
  }

  beginAdminApplicationEdit(detail: any): void {
    this.adminAppEditForm = {
      course_id: Number(detail.application.course.id),
      stream_id: Number(detail.application.stream.id),
      subject_ids: detail.subjects.map((subject: any) => Number(subject.subject_id)),
      document_ids: detail.documents.map((document: any) => String(document.id)),
      full_name: detail.profile.full_name || '',
      father_name: detail.profile.father_name || '',
      mother_name: detail.profile.mother_name || '',
      dob: detail.profile.dob || '',
      gender_id: Number(detail.profile.gender_id),
      domicile_type: detail.profile.domicile_type || 'OUT_OF_RAJASTHAN',
      category: detail.profile.category || '',
      mobile: detail.profile.mobile || '',
      address_line1: detail.profile.address_line1 || '',
      address_line2: detail.profile.address_line2 || '',
      state_id: Number(detail.profile.state_id),
      district_id: detail.profile.district_id ? Number(detail.profile.district_id) : null,
      district_name_other: detail.profile.district_name_other || '',
      pincode: detail.profile.pincode || '',
      bank_account_holder: detail.profile.bank_account_holder || '',
      bank_name: detail.profile.bank_name || '',
      bank_ifsc: detail.profile.bank_ifsc || '',
      remarks: '',
    };
    this.adminAppEditing.set(true);
  }

  adminEditSubjects(): any[] {
    const courseId = Number(this.adminAppEditForm.course_id);
    return (this.adminMasters()?.subjects ?? []).filter(
      (subject: any) => Number(subject.course_id) === courseId && subject.is_active && !subject.is_deleted
    );
  }

  adminEditStateIsRajasthan(): boolean {
    return this.adminMasters()?.states.find((state: any) => state.id === Number(this.adminAppEditForm.state_id))?.code === 'RJ';
  }

  onAdminEditStateChange(stateId: number): void {
    const state = this.adminMasters()?.states.find((item: any) => item.id === Number(stateId));
    if (state?.code === 'RJ') {
      const districts = this.adminMasters()?.rajasthan_districts ?? [];
      if (!districts.some((district: any) => district.id === Number(this.adminAppEditForm.district_id))) {
        this.adminAppEditForm.district_id = districts[0]?.id ?? null;
      }
      this.adminAppEditForm.district_name_other = '';
    } else {
      this.adminAppEditForm.district_id = null;
    }
  }

  onAdminEditCourseChange(courseId: number): void {
    this.adminAppEditForm.course_id = Number(courseId);
    this.adminAppEditForm.subject_ids = [];
  }

  toggleAdminEditSubject(subjectId: number): void {
    const selected = this.adminAppEditForm.subject_ids as number[];
    this.adminAppEditForm.subject_ids = selected.includes(subjectId)
      ? selected.filter((id) => id !== subjectId)
      : [...selected, subjectId];
  }

  toggleAdminEditDocument(documentId: string): void {
    const selected = this.adminAppEditForm.document_ids as string[];
    this.adminAppEditForm.document_ids = selected.includes(documentId)
      ? selected.filter((id) => id !== documentId)
      : [...selected, documentId];
  }

  async editAndResubmitAdminApplication(appId: string): Promise<void> {
    if (!String(this.adminAppEditForm.remarks || '').trim()) {
      this.banner.set('Enter an admin correction note before resubmitting.');
      return;
    }
    this.adminAppEditBusy.set(true);
    try {
      const result = await this.api.editAndResubmitAdminApplication(appId, this.adminAppEditForm);
      this.banner.set(`${result.message}. Updated fee: ₹${result.total_fee}.`);
      this.adminAppEditing.set(false);
      await this.loadAdminApplications();
      await this.inspectAdminApplication(appId);
    } catch (err: any) {
      this.banner.set(err?.error?.detail || 'Could not update and resubmit the application.');
    } finally {
      this.adminAppEditBusy.set(false);
    }
  }

  async runAdminAiInspect(appId: string): Promise<void> {
    this.adminInspectBusy.set(true);
    try {
      const res = await this.api.aiInspectAdminApplication(appId);
      this.adminAppAiResult.set(res);
      this.banner.set(`AI Inspection complete (${res.status}) in ${res.latency_ms} ms.`);
    } catch (err: any) {
      this.banner.set(err?.error?.detail || 'AI Inspection failed.');
    } finally {
      this.adminInspectBusy.set(false);
    }
  }

  async decideAdminApplication(appId: string, decision: 'APPROVED' | 'REJECTED', remarksInput?: string): Promise<void> {
    let remarks = remarksInput ?? '';
    if (decision === 'REJECTED' && !remarks.trim()) {
      const entered = prompt('Enter rejection remarks (mandatory):', '');
      if (!entered || !entered.trim()) return;
      remarks = entered.trim();
    }
    try {
      const r = await this.api.decideApplicationAdmin(appId, decision, remarks);
      this.banner.set(`Application ${r.application_no} -> ${r.status}${r.enrollment_no ? ' (' + r.enrollment_no + ')' : ''}`);
      await this.loadAdminApplications();
      if (this.selectedAdminApp()?.application?.id === appId) {
        await this.inspectAdminApplication(appId);
      }
    } catch (err: any) {
      this.banner.set(err?.error?.detail || 'Failed to update application decision.');
    }
  }

  async softDeleteAdminApplication(appId: string): Promise<void> {
    const r = await this.api.deleteApplicationAdmin(appId);
    this.banner.set(r.message);
    if (this.selectedAdminApp()?.application?.id === appId) this.selectedAdminApp.set(null);
    await this.loadAdminApplications();
  }

  async restoreAdminApplication(appId: string): Promise<void> {
    const r = await this.api.restoreApplicationAdmin(appId);
    this.banner.set(r.message);
    await this.loadAdminApplications();
  }

  exportAdminApplicationsCsv(): void {
    exportRowsToCsv('student-applications.csv', this.filteredAdminApplications(), [
      'application_no',
      'submission_mode',
      'otr_number',
      'full_name',
      'course_code',
      'stream_code',
      'domicile_type',
      'gender_label',
      'total_fee',
      'late_fee',
      'fee_window_status',
      'status',
      'enrollment_no',
      'submitted_at',
    ]);
  }
  exportAdminApplicationsExcel(): void {
    exportRowsToExcel('student-applications.xls', this.filteredAdminApplications(), [
      'application_no',
      'submission_mode',
      'otr_number',
      'full_name',
      'course_code',
      'course_name',
      'stream_code',
      'domicile_type',
      'gender_label',
      'total_fee',
      'late_fee',
      'fee_window_status',
      'status',
      'enrollment_no',
      'submitted_at',
    ]);
  }
  openCustomExportModal(): void {
    this.customExportModalOpen.set(true);
  }
  toggleExportField(key: string): void {
    const cur = this.selectedExportFields();
    if (cur.includes(key)) {
      this.selectedExportFields.set(cur.filter((k) => k !== key));
    } else {
      this.selectedExportFields.set([...cur, key]);
    }
  }
  selectAllExportFields(selectAll: boolean): void {
    this.selectedExportFields.set(selectAll ? this.availableExportColumns.map((c) => c.key) : []);
  }
  runCustomExport(fmt: 'csv' | 'excel'): void {
    const cols = this.selectedExportFields();
    if (!cols.length) {
      this.banner.set('Please select at least one field to export.');
      return;
    }
    const headersMap: Record<string, string> = {};
    for (const c of this.availableExportColumns) {
      headersMap[c.key] = c.label;
    }
    if (fmt === 'excel') {
      exportRowsToExcel('custom-student-applications.xls', this.filteredAdminApplications(), cols, headersMap);
    } else {
      exportRowsToCsv('custom-student-applications.csv', this.filteredAdminApplications(), cols);
    }
    this.customExportModalOpen.set(false);
    this.banner.set(`Exported ${this.filteredAdminApplications().length} rows (${cols.length} fields) as ${fmt.toUpperCase()}.`);
  }
  async archiveAuditStep(id: number, fromMon = false): Promise<void> { await this.api.deleteAuditEvent(id); if (fromMon) await this.refreshMetrics(); else if (this.selectedFlowEntity) await this.loadTimeline(this.selectedFlowEntity.entity_type, this.selectedFlowEntity.entity_id); }
  async restoreAuditStep(id: number, fromMon = false): Promise<void> { await this.api.restoreAuditEvent(id); if (fromMon) await this.refreshMetrics(); else if (this.selectedFlowEntity) await this.loadTimeline(this.selectedFlowEntity.entity_type, this.selectedFlowEntity.entity_id); }

  // Jan Aadhaar
  async saveJanAadhaar(): Promise<void> { const r = await this.api.updateJanAadhaarConfig({ ...this.jaConfig, api_key: this.jaApiKeyInput || null }); this.jaConfig = await this.api.getJanAadhaarConfig(); this.jaApiKeyInput = ''; this.banner.set(r.message); }
  async testJanAadhaarSync(): Promise<void> {
    const r = await this.api.testJanAadhaar(this.jaTestId || '8492017463');
    this.jaTestResult.set(r);
    this.banner.set(`Test Sync (${r.mode}): verified=${r.verified}`);
  }
  async testJanAadhaarSendOtp(): Promise<void> {
    this.jaTestResult.set(null);
    const r = await this.api.testAdminJanAadhaarSendOtp(this.jaTestId || '8492017463');
    if (r.otp_sent) {
      this.jaTestOtpPrompt.set(r.demo_otp ? `Sample OTP Generated: ${r.demo_otp} (${r.members?.length || 1} member(s))` : r.message);
      if (r.demo_otp) this.jaTestOtpInput = r.demo_otp;
    } else {
      this.jaTestOtpPrompt.set(r.error || 'Failed to send OTP');
    }
  }
  async testJanAadhaarVerifyOtp(): Promise<void> {
    const r = await this.api.testAdminJanAadhaarVerifyOtp(this.jaTestId || '8492017463', this.jaTestOtpInput);
    this.jaTestResult.set(r);
    this.banner.set(r.verified ? `OTP Verified (${r.mode}): ${r.profile?.full_name}` : (r.error || 'Verification failed'));
  }
  async resetJanAadhaar(): Promise<void> { const r = await this.api.resetJanAadhaarConfig(); this.jaConfig = await this.api.getJanAadhaarConfig(); this.jaTestOtpPrompt.set(''); this.jaTestResult.set(null); this.banner.set(r.message); }

  // Redis Cache System Settings
  async loadRedisSettings(): Promise<void> {
    const res = await this.api.getRedisConfig();
    this.redisForm = { ...res.config };
    this.redisRuntime.set(res.runtime);
    await this.refreshRedisKeys();
  }

  async saveRedisConfig(): Promise<void> {
    try {
      const payload = {
        ...this.redisForm,
        password: this.redisPasswordInput || null,
        clear_password: this.redisClearPassword,
      };
      const res = await this.api.updateRedisConfig(payload);
      this.redisForm = { ...res.config };
      this.redisRuntime.set(res.runtime);
      this.redisPasswordInput = '';
      this.redisClearPassword = false;
      this.banner.set(res.message);
      await this.refreshRedisKeys();
    } catch (err: any) {
      this.banner.set(err?.error?.detail || 'Failed to update Redis settings.');
    }
  }

  async testRedisConnectionBtn(): Promise<void> {
    const payload = {
      mode: this.redisForm.mode,
      host: this.redisForm.host,
      port: Number(this.redisForm.port),
      db_index: Number(this.redisForm.db_index),
      username: this.redisForm.username,
      password: this.redisPasswordInput || null,
      use_tls: this.redisForm.use_tls,
      connect_timeout_ms: Number(this.redisForm.connect_timeout_ms),
      socket_timeout_ms: Number(this.redisForm.socket_timeout_ms),
    };
    const res = await this.api.testRedisConfig(payload);
    this.redisTestResult.set(res);
    this.banner.set(res.reachable ? `Redis ping OK (${res.latency_ms} ms)` : `Redis ping failed: ${res.error}`);
  }

  async resetRedisDefaults(): Promise<void> {
    const res = await this.api.resetRedisConfig();
    this.redisForm = { ...res.config };
    this.redisRuntime.set(res.runtime);
    this.redisPasswordInput = '';
    this.redisClearPassword = false;
    this.redisTestResult.set(null);
    this.banner.set(res.message);
    await this.refreshRedisKeys();
  }

  async refreshRedisKeys(): Promise<void> {
    const res = await this.api.getRedisKeys(this.redisKeyPattern() || '*', 150);
    this.redisKeys.set(res.keys || []);
    if (res.runtime) this.redisRuntime.set(res.runtime);
  }

  async deleteSingleRedisKey(key: string): Promise<void> {
    const res = await this.api.deleteRedisKey(key);
    this.banner.set(res.message);
    await this.refreshRedisKeys();
  }

  async flushRedisMatching(): Promise<void> {
    const pat = (this.redisKeyPattern() || '*').trim() || '*';
    const res = await this.api.flushRedisKeys(pat);
    this.banner.set(res.message);
    await this.refreshRedisKeys();
  }

  // Masters CRUD + Soft Delete
  editCourse(c: any): void { this.editingCourseId = c.id; this.courseForm = { ...c }; }
  resetCourseForm(): void { this.editingCourseId = null; this.courseForm = { code: '', name: '', base_fee: 600, theory_subject_fee: 300, practical_subject_fee: 200 }; }
  async saveCourse(): Promise<void> { if (this.editingCourseId) await this.api.updateCourse(this.editingCourseId, this.courseForm); else await this.api.createCourse(this.courseForm); this.resetCourseForm(); this.adminMasters.set(await this.api.getAllMastersAdmin(true)); this.banner.set('Course saved.'); }

  editSubject(s: any): void { this.editingSubjectId = s.id; this.subjectForm = { ...s }; }
  resetSubjectForm(): void { this.editingSubjectId = null; this.subjectForm = { course_id: 1, code: '', name: '', subject_type: 'THEORY' }; }
  async saveSubject(): Promise<void> { if (this.editingSubjectId) await this.api.updateSubject(this.editingSubjectId, this.subjectForm); else await this.api.createSubject(this.subjectForm); this.resetSubjectForm(); this.adminMasters.set(await this.api.getAllMastersAdmin(true)); this.banner.set('Subject saved.'); }

  async saveStream(): Promise<void> { if (this.editingStreamId) await this.api.updateStream(this.editingStreamId, this.streamForm); else await this.api.createStream(this.streamForm); this.editingStreamId = null; this.streamForm = { code: '', label: '' }; this.adminMasters.set(await this.api.getAllMastersAdmin(true)); this.banner.set('Stream saved.'); }
  async saveGender(): Promise<void> { if (this.editingGenderId) await this.api.updateGender(this.editingGenderId, this.genderForm); else await this.api.createGender(this.genderForm); this.editingGenderId = null; this.genderForm = { code: '', label: '', is_fee_exempt: false }; this.adminMasters.set(await this.api.getAllMastersAdmin(true)); this.banner.set('Gender saved.'); }
  private toLocalDateStr(dt: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }
  private toLocalTimeStr(dt: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  }
  editSchedule(sch: any): void {
    const startDt = new Date(sch.open_date);
    const endDt = new Date(sch.close_date);
    const normDt = sch.normal_close_date ? new Date(sch.normal_close_date) : endDt;
    this.editingScheduleId = sch.id;
    this.scheduleForm = {
      course_id: sch.course_id,
      stream_id: sch.stream_id,
      start_date: this.toLocalDateStr(startDt),
      start_time: this.toLocalTimeStr(startDt),
      normal_close_date: this.toLocalDateStr(normDt),
      normal_close_time: this.toLocalTimeStr(normDt),
      end_date: this.toLocalDateStr(endDt),
      end_time: this.toLocalTimeStr(endDt),
      late_fee_type: sch.late_fee_type || 'FIXED',
      late_fee_amount: sch.late_fee_amount ?? 0,
      apply_late_fee_to_exempt: !!sch.apply_late_fee_to_exempt,
    };
  }
  resetScheduleForm(): void {
    this.editingScheduleId = null;
    this.scheduleForm = {
      course_id: 1,
      stream_id: 1,
      start_date: this.toLocalDateStr(new Date()),
      start_time: '09:00',
      normal_close_date: this.toLocalDateStr(new Date(Date.now() + 25 * 86400000)),
      normal_close_time: '23:59',
      end_date: this.toLocalDateStr(new Date(Date.now() + 30 * 86400000)),
      end_time: '23:59',
      late_fee_type: 'FIXED',
      late_fee_amount: 0,
      apply_late_fee_to_exempt: false,
    };
  }
  async saveSchedule(): Promise<void> {
    if (!this.scheduleForm.start_date || !this.scheduleForm.end_date) {
      this.banner.set('Please select both Start Date and End Date.');
      return;
    }
    const startIso = new Date(`${this.scheduleForm.start_date}T${this.scheduleForm.start_time || '00:00'}:00`).toISOString();
    const endIso = new Date(`${this.scheduleForm.end_date}T${this.scheduleForm.end_time || '23:59'}:00`).toISOString();
    const normIso = this.scheduleForm.normal_close_date
      ? new Date(`${this.scheduleForm.normal_close_date}T${this.scheduleForm.normal_close_time || '23:59'}:00`).toISOString()
      : endIso;
    if (new Date(endIso) <= new Date(startIso)) {
      this.banner.set('End Date & Time must be strictly after Start Date & Time.');
      return;
    }
    const payload = {
      course_id: Number(this.scheduleForm.course_id),
      stream_id: Number(this.scheduleForm.stream_id),
      academic_year: '2027-2028',
      open_date: startIso,
      normal_close_date: normIso,
      late_fee_start_date: normIso,
      close_date: endIso,
      late_fee_type: this.scheduleForm.late_fee_type || 'FIXED',
      late_fee_amount: Number(this.scheduleForm.late_fee_amount) || 0,
      apply_late_fee_to_exempt: !!this.scheduleForm.apply_late_fee_to_exempt,
    };
    if (this.editingScheduleId) await this.api.updateSchedule(this.editingScheduleId, payload);
    else await this.api.upsertSchedule(payload);
    this.resetScheduleForm();
    this.adminMasters.set(await this.api.getAllMastersAdmin(true));
    this.banner.set('Schedule & late fee settings saved.');
  }
  async saveDistrict(): Promise<void> { if (this.editingDistId) await this.api.updateRajasthanDistrict(this.editingDistId, { code: this.distCode, name: this.distName }); else await this.api.addRajasthanDistrict(this.distCode, this.distName); this.editingDistId = null; this.distCode = ''; this.distName = ''; this.adminMasters.set(await this.api.getAllMastersAdmin(true)); this.banner.set('District saved.'); }

  applyDocReqPreset(level: '10TH' | '12TH'): void {
    const courses = this.adminMasters()?.courses ?? [];
    if (level === '10TH') {
      const c = courses.find((x: any) => String(x.code || '').includes('10')) || courses[0];
      this.editingDocReqId = null;
      this.docReqForm = {
        course_id: c?.id ?? 1,
        doc_category: 'MARKSHEET_10TH_ELIGIBILITY',
        doc_label: 'Passed 8th / 9th or 10th Failed Marksheet',
        eligibility_rule_text: 'Mandatory for Secondary (10th): upload 8th Passed, 9th Passed, or 10th Failed marksheet / TC.',
        is_mandatory: true,
        allowed_formats: 'PDF,JPG,PNG',
        max_size_mb: 5,
        is_active: true,
      };
      this.docReqQualsCsv = '8TH_PASSED, 9TH_PASSED, 10TH_FAILED';
    } else {
      const c = courses.find((x: any) => String(x.code || '').includes('12')) || courses[0];
      this.editingDocReqId = null;
      this.docReqForm = {
        course_id: c?.id ?? 2,
        doc_category: 'MARKSHEET_12TH_ELIGIBILITY',
        doc_label: 'Passed 10th / 11th or 12th Failed Marksheet',
        eligibility_rule_text: 'Mandatory for Senior Secondary (12th): upload 10th Passed, 11th Passed, or 12th Failed marksheet.',
        is_mandatory: true,
        allowed_formats: 'PDF,JPG,PNG',
        max_size_mb: 5,
        is_active: true,
      };
      this.docReqQualsCsv = '10TH_PASSED, 11TH_PASSED, 12TH_FAILED';
    }
    this.banner.set(`Loaded ${level} supporting document rule preset. Click Add Rule to save.`);
  }

  editDocReq(req: any): void {
    this.editingDocReqId = req.id;
    this.docReqForm = {
      course_id: req.course_id,
      doc_category: req.doc_category,
      doc_label: req.doc_label,
      eligibility_rule_text: req.eligibility_rule_text,
      is_mandatory: !!req.is_mandatory,
      allowed_formats: req.allowed_formats || 'PDF,JPG,PNG',
      max_size_mb: req.max_size_mb || 5,
      is_active: req.is_active !== false,
    };
    this.docReqQualsCsv = (req.accepted_qualifications || []).join(', ');
  }

  resetDocReqForm(): void {
    this.editingDocReqId = null;
    const firstCourseId = this.adminMasters()?.courses?.[0]?.id ?? 1;
    this.docReqForm = {
      course_id: firstCourseId,
      doc_category: 'MARKSHEET_10TH_ELIGIBILITY',
      doc_label: '',
      eligibility_rule_text: '',
      is_mandatory: true,
      allowed_formats: 'PDF,JPG,PNG',
      max_size_mb: 5,
      is_active: true,
    };
    this.docReqQualsCsv = '';
  }

  async saveDocReq(): Promise<void> {
    if (!this.docReqForm.doc_category?.trim() || !this.docReqForm.doc_label?.trim()) {
      this.banner.set('Error: Document Category and Label are required.');
      return;
    }
    const payload = {
      ...this.docReqForm,
      doc_category: String(this.docReqForm.doc_category).trim().toUpperCase(),
      doc_label: String(this.docReqForm.doc_label).trim(),
      eligibility_rule_text: String(this.docReqForm.eligibility_rule_text || '').trim() || String(this.docReqForm.doc_label).trim(),
      accepted_qualifications: this.docReqQualsCsv
        .split(',')
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean),
    };
    if (this.editingDocReqId) {
      await this.api.updateAdminDocRequirement(this.editingDocReqId, payload);
    } else {
      await this.api.createAdminDocRequirement(payload);
    }
    this.resetDocReqForm();
    this.adminMasters.set(await this.api.getAllMastersAdmin(true));
    this.banner.set('Course supporting document requirement saved & synced to rules.');
  }

  async softDeleteMaster(kind: string, id: number): Promise<void> {
    if (kind === 'course') await this.api.deleteCourse(id);
    if (kind === 'subject') await this.api.deleteSubject(id);
    if (kind === 'stream') await this.api.deleteStream(id);
    if (kind === 'gender') await this.api.deleteGender(id);
    if (kind === 'schedule') await this.api.deleteSchedule(id);
    if (kind === 'district') await this.api.deleteRajasthanDistrict(id);
    if (kind === 'doc_req') await this.api.deleteAdminDocRequirement(id);
    this.adminMasters.set(await this.api.getAllMastersAdmin(true));
    this.banner.set(`${kind} moved to Trash (soft deleted).`);
  }
  async restoreMaster(kind: string, id: number): Promise<void> {
    if (kind === 'course') await this.api.restoreCourse(id);
    if (kind === 'subject') await this.api.restoreSubject(id);
    if (kind === 'stream') await this.api.restoreStream(id);
    if (kind === 'gender') await this.api.restoreGender(id);
    if (kind === 'schedule') await this.api.restoreSchedule(id);
    if (kind === 'district') await this.api.restoreRajasthanDistrict(id);
    if (kind === 'doc_req') await this.api.restoreAdminDocRequirement(id);
    this.adminMasters.set(await this.api.getAllMastersAdmin(true));
    this.banner.set(`${kind} restored.`);
  }

  // SEO & Student OTRs CRUD + Soft Delete
  async saveSeo(): Promise<void> { await this.api.saveSeo(this.seoForm); this.seoList.set(await this.api.getSeoList()); this.banner.set('SEO saved.'); }
  async softDeleteSeo(id: number): Promise<void> { const r = await this.api.deleteSeo(id); this.seoList.set(await this.api.getSeoList()); this.banner.set(r.message); }
  async restoreSeo(id: number): Promise<void> { const r = await this.api.restoreSeo(id); this.seoList.set(await this.api.getSeoList()); this.banner.set(r.message); }

  async editOtrName(p: any): Promise<void> { const n = prompt('Edit Student Full Name:', p.full_name); if (n) { await this.api.updateStudentOtrAdmin(p.id, { full_name: n }); await this.loadStudentOtrs(); this.banner.set('OTR updated.'); } }
  async softDeleteOtr(id: string): Promise<void> { const r = await this.api.deleteStudentOtrAdmin(id); await this.loadStudentOtrs(); this.banner.set(r.message); }
  async restoreOtr(id: string): Promise<void> { const r = await this.api.restoreStudentOtrAdmin(id); await this.loadStudentOtrs(); this.banner.set(r.message); }

  // Notifications CRUD + Soft Delete
  editNotification(n: any): void { this.editingNotifId = n.id; this.notifForm = { ...n }; }
  resetNotifForm(): void { this.editingNotifId = null; this.notifForm = { title: '', message: '', category: 'ADMISSION', badge_text: 'NEW', is_pinned: false, is_active: true }; }
  async saveNotification(): Promise<void> {
    if (this.editingNotifId) await this.api.updateAdminNotification(this.editingNotifId, this.notifForm);
    else await this.api.createAdminNotification(this.notifForm);
    this.resetNotifForm();
    this.notificationsList.set(await this.api.getAdminNotifications());
    this.banner.set('Notification saved.');
  }
  async softDeleteNotification(id: number): Promise<void> { const r = await this.api.deleteAdminNotification(id); this.notificationsList.set(await this.api.getAdminNotifications()); this.banner.set(r.message); }
  async restoreNotification(id: number): Promise<void> { const r = await this.api.restoreAdminNotification(id); this.notificationsList.set(await this.api.getAdminNotifications()); this.banner.set(r.message); }

  // RBAC Roles & Action Permissions Methods
  async loadRbacMatrix(): Promise<void> {
    const res = await this.api.getRbacMatrix(true);
    this.rbacRoles.set(res.roles || []);
    this.rbacPermissions.set(res.permissions || []);
    this.rbacMatrixMap.set(res.matrix || {});
    this.selectRbacRole(this.selectedRoleCode());
  }

  selectRbacRole(code: string): void {
    this.selectedRoleCode.set(code);
    const current = this.rbacMatrixMap()[code] || [];
    this.selectedRolePerms.set([...current]);
  }

  toggleRolePerm(code: string): void {
    const cur = this.selectedRolePerms();
    if (cur.includes(code)) this.selectedRolePerms.set(cur.filter((c) => c !== code));
    else this.selectedRolePerms.set([...cur, code]);
  }

  grantAllToSelectedRole(): void {
    this.selectedRolePerms.set(this.rbacPermissions().map((p) => p.code));
  }

  async saveSelectedRolePermissions(): Promise<void> {
    const res = await this.api.updateRolePermissions(this.selectedRoleCode(), this.selectedRolePerms());
    await this.loadRbacMatrix();
    this.banner.set(res.message);
  }

  async createCustomRole(): Promise<void> {
    if (!this.roleForm.label.trim()) return;
    const res = await this.api.createRbacRole({ ...this.roleForm, is_active: true });
    this.roleForm = { code: '', label: '', description: '' };
    await this.loadRbacMatrix();
    this.selectRbacRole(res.code);
    this.banner.set(res.message);
  }

  async softDeleteRole(id: number): Promise<void> {
    const r = await this.api.deleteRbacRole(id);
    await this.loadRbacMatrix();
    this.banner.set(r.message);
  }

  async restoreRole(id: number): Promise<void> {
    const r = await this.api.restoreRbacRole(id);
    await this.loadRbacMatrix();
    this.banner.set(r.message);
  }

  // RAG & Vectors Methods
  async loadRagVectors(): Promise<void> {
    const res = await this.api.getRagVectors({
      search: this.ragSearch,
      include_deleted: this.ragIncludeDeleted,
      page: this.ragPage(),
      page_size: this.ragPageSize(),
    });
    this.ragVectors.set(res.items || []);
    this.ragTotal.set(res.total || 0);
    this.ragTotalPages.set(res.total_pages || 1);
    this.ragDocVecCount.set(res.student_doc_vectors_count || 0);
  }

  async runAdminRagTest(): Promise<void> {
    if (!this.adminRagQuery.trim()) return;
    this.adminRagBusy.set(true);
    try {
      const res = await this.api.askRag({
        query: this.adminRagQuery.trim(),
        model_tier: this.adminRagTier,
        top_k: 4,
      });
      this.adminRagRes.set(res);
    } finally {
      this.adminRagBusy.set(false);
    }
  }

  async ingestVector(): Promise<void> {
    if (!this.ragIngestForm.title.trim() || !this.ragIngestForm.content.trim()) return;
    const res = await this.api.ingestRagVector(this.ragIngestForm);
    this.ragIngestForm = { source_type: 'POLICY_DOC', source_id: '', title: '', content: '' };
    await this.loadRagVectors();
    this.banner.set(res.message);
  }

  async softDeleteVector(id: string): Promise<void> {
    const res = await this.api.deleteRagVector(id);
    await this.loadRagVectors();
    this.banner.set(res.message);
  }

  async loadAdminRules(): Promise<void> {
    this.adminRules.set(await this.api.getAdminRules(this.rulesIncludeDeleted));
  }
  editAdminRule(r: any): void {
    this.editingRuleId = r.id;
    this.ruleForm = {
      rule_code: r.rule_code,
      category: r.category,
      title: r.title,
      description: r.description,
      is_enabled: !!r.is_enabled,
    };
    this.ruleFormConfigText = JSON.stringify(r.rule_config || {});
    this.rulePromptPreviewReady = false;
  }
  resetRuleForm(): void {
    this.editingRuleId = null;
    this.ruleForm = { rule_code: '', category: 'DOB', title: '', description: '', is_enabled: true };
    this.ruleFormConfigText = '{}';
    this.rulePromptPreviewReady = false;
  }
  async previewAdminRulePrompt(): Promise<void> {
    try {
      const result = await this.api.previewAdminRulePrompt(this.ruleForm.rule_code, this.ruleForm.description);
      this.ruleFormConfigText = JSON.stringify(result.rule_config, null, 2);
      this.rulePromptPreviewReady = true;
      this.banner.set('Rule prompt parsed. Review the deterministic settings before saving.');
    } catch (err: any) {
      this.rulePromptPreviewReady = false;
      this.banner.set(err?.error?.detail || 'This prompt could not be mapped to a supported deterministic rule.');
    }
  }
  async saveAdminRule(): Promise<void> {
    if (!this.rulePromptPreviewReady) {
      this.banner.set('Preview a supported rule prompt before saving.');
      return;
    }
    let parsedCfg: Record<string, any> = {};
    try {
      parsedCfg = this.ruleFormConfigText.trim() ? JSON.parse(this.ruleFormConfigText) : {};
    } catch {
      this.banner.set('Rule parameters must be valid JSON.');
      return;
    }
    const payload = { ...this.ruleForm, rule_config: parsedCfg };
    try {
      if (this.editingRuleId) {
        const res = await this.api.updateAdminRule(this.editingRuleId, payload);
        this.banner.set(res.message || 'Rule updated & synced.');
      } else {
        const res = await this.api.createAdminRule(payload);
        this.banner.set(res.message || 'Rule created & synced.');
      }
      this.resetRuleForm();
      await this.loadAdminRules();
      await this.loadRagVectors();
    } catch (err: any) {
      this.banner.set(err?.error?.detail || 'Failed to save rule.');
    }
  }
  async deleteAdminRule(id: number): Promise<void> {
    const res = await this.api.deleteAdminRule(id);
    await this.loadAdminRules();
    this.banner.set(res.message || 'Rule deleted.');
  }
  async restoreAdminRule(id: number): Promise<void> {
    const res = await this.api.restoreAdminRule(id);
    await this.loadAdminRules();
    await this.loadRagVectors();
    this.banner.set(res.message || 'Rule restored & re-synced.');
  }

  async restoreVector(id: string): Promise<void> {
    const res = await this.api.restoreRagVector(id);
    await this.loadRagVectors();
    this.banner.set(res.message);
  }
}
