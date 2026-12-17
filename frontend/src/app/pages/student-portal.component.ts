import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { ActionIconComponent } from '../core/action-icon.component';
import { resolveApiUrl } from '../core/api-config';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { BrandingService } from '../core/branding.service';
import { CourseDocumentRequirement, FeeBreakdown, MastersBootstrap } from '../core/models';
import { PaginationBarComponent } from '../core/pagination-bar.component';
import { SkeletonLoaderComponent } from '../core/skeleton-loader.component';
import { applyTableQuery, exportRowsToCsv } from '../core/table-utils';
import { ToastService } from '../core/toast.service';
import { validateIdNumberByType, validateJanAadhaarInput, validateOtrFormClient } from '../core/validators';
import { PhotoPrecheckResult, WebAiService } from '../core/web-ai.service';

type TabKey = 'personal' | 'address' | 'bank' | 'subjects' | 'documents' | 'preview';
type AdmissionFlowStep = {
  id: string;
  enTitle: string;
  hiTitle: string;
  enDescription: string;
  hiDescription: string;
  targetSection: 'otr' | 'form' | 'applications';
  targetTab?: TabKey;
};

@Component({
  selector: 'app-student-portal',
  standalone: true,
  imports: [CommonModule, FormsModule, PaginationBarComponent, ActionIconComponent, SkeletonLoaderComponent],
  styles: [`
    .student-split-active {
      --split-gutter-width: 14px;
    }

    .student-split-handle {
      display: none;
    }

    @media (min-width: 1024px) {
      .student-split-active {
        column-gap: 0;
        grid-template-columns:
          minmax(0, calc(var(--split-left) - 7px))
          var(--split-gutter-width)
          minmax(0, calc(100% - var(--split-left) - 7px));
      }

      .student-split-handle {
        display: flex;
        align-items: center;
        justify-content: center;
        align-self: stretch;
        min-height: 160px;
        cursor: col-resize;
        touch-action: none;
        user-select: none;
      }

      .student-split-handle::after {
        width: 4px;
        height: 48px;
        border-radius: 9999px;
        background: #cbd5e1;
        content: '';
        transition: background-color 120ms ease, height 120ms ease;
      }

      .student-split-handle:hover::after,
      .student-split-handle:focus-visible::after {
        height: 64px;
        background: #4f46e5;
      }
    }
  `],
  template: `
    @if (pageLoading()) {
      <app-skeleton-loader variant="portal" />
    } @else {
    <div class="space-y-6">
      <!-- Friendly Welcome & OTR Status Header -->
      <div class="bg-white rounded-2xl border-2 border-indigo-100 p-5 shadow-sm flex flex-wrap justify-between items-center gap-4">
        <div>
          <div class="text-xs font-bold uppercase tracking-wider text-indigo-600">
            Easy Student Form (10th &amp; 12th Admission)
          </div>
          <h2 class="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
            Your Registration ID (OTR):
            <span class="text-indigo-700 font-mono">{{ otrNumber() || 'Not Saved Yet' }}</span>
          </h2>
          <p class="text-xs sm:text-sm text-slate-600 mt-1">
            Follow the simple steps below from 1 to 6. You can edit any auto-filled box before submitting.
          </p>
        </div>

        @if (returnToApplyAiAfterOtr()) {
          <div class="p-4 rounded-xl border-2 border-indigo-200 bg-indigo-50 text-sm text-indigo-950">
            <strong>AI application setup:</strong> Complete and save your OTR profile here. You will return to Apply with AI to choose a course and stream.
          </div>
        }

        <div class="flex flex-wrap items-center gap-2 text-xs font-bold">
          <div class="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">
            Rajasthan Girls / Female Fee: &#8377;0 (FREE)
          </div>
          @if (autoFillStatus()) {
            <div class="px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800">
              {{ autoFillStatus() }}
            </div>
          }

          <button
            type="button"
            (click)="goToSection('apply-ai')"
            class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer"
          >
            {{ brandingSvc.branding().apply_ai_button_label || 'Apply with AI' }}
          </button>
          <button
            type="button"
            (click)="showAdmissionFlowModal.set(true)"
            class="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold cursor-pointer"
          >
            How Admission Works / प्रवेश प्रक्रिया
          </button>
        </div>
      </div>

      @if (activeSection() === 'apply-ai' && !otrNumber()) {
        <section class="rounded-2xl border-2 border-indigo-300 bg-indigo-50/70 p-5 shadow-sm space-y-3">
          <div>
            <div class="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">Apply with AI · Step 1: OTR Registration</div>
            <h3 class="mt-1 text-lg font-extrabold text-slate-900">Fill your OTR profile here, then continue your application</h3>
            <p class="mt-1 text-sm text-slate-700">
              Choose your domicile for Jan Aadhaar or identity-document assistance, then review and complete the editable OTR form below. Your saved profile will unlock the AI course-application workspace.
            </p>
          </div>
          <button
            type="button"
            (click)="startApplyAiOtrSetup()"
            class="rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-indigo-800 cursor-pointer"
          >
            Start OTR form with AI assistance &darr;
          </button>
          <button
            type="button"
            (click)="showAdmissionFlowModal.set(true)"
            class="ml-2 rounded-xl border border-indigo-300 bg-white px-4 py-2.5 text-sm font-bold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
          >
            Student Guide / विद्यार्थी मार्गदर्शिका
          </button>
        </section>
      }

      <!-- Existing OTR Returning Student Card (Skips Document Re-Upload!) -->
      @if ((activeSection() === 'form' || activeSection() === 'otr') && otrNumber()) {
        <div class="bg-emerald-50 rounded-2xl border-2 border-emerald-300 p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div class="flex items-center gap-4">
            @if (photoPreviewUrl()) {
              <img [src]="photoPreviewUrl()" alt="Saved Photo" class="w-16 h-16 rounded-xl object-cover border-2 border-emerald-500 bg-white" />
            }
            <div>
              <div class="text-xs font-extrabold uppercase text-emerald-800">
                ✓ Saved OTR Loaded — No Need to Re-Upload Documents!
              </div>
              <div class="text-base sm:text-lg font-extrabold text-slate-900">
                {{ form.full_name }} ({{ otrNumber() }})
              </div>
              <p class="text-xs sm:text-sm text-slate-700 mt-0.5">
                {{ documents().length }} saved document(s) ready to reuse. You can edit any detail below and click <strong>Update OTR</strong>, or apply directly for a new class/stream.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              (click)="openCourseApplicationFromOtr()"
              class="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold cursor-pointer"
            >
              Apply for Class / Course (Step 4) &rarr;
            </button>
            <button
              type="button"
              (click)="goToSection('otr')"
              class="px-4 py-2.5 rounded-xl bg-white border-2 border-emerald-600 text-emerald-800 hover:bg-emerald-100 text-xs sm:text-sm font-bold cursor-pointer"
            >
              Update in OTR Form
            </button>
            <button
              type="button"
              (click)="syncOtrPersonalDetails()"
              [disabled]="busy()"
              class="px-3 py-2.5 rounded-xl bg-white border border-indigo-400 text-indigo-800 hover:bg-indigo-50 text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              &#x21bb; Sync OTR Details
            </button>
          </div>
        </div>
      }

      <!-- GATE: IF STUDENT HAS NOT SUBMITTED OTR YET, BLOCK APPLICATION FILLING & PROMPT TO FILL OTR FIRST -->
      @if (activeSection() === 'form' && !otrNumber()) {
        <div class="bg-white rounded-2xl border-2 border-amber-400 p-6 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div class="space-y-1.5">
              <span class="inline-block px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-extrabold uppercase">
                OTR Required First
              </span>
              <h3 class="text-lg sm:text-xl font-extrabold text-slate-900">
                Please fill your OTR first to continue applications.
              </h3>
              <p class="text-xs sm:text-sm text-slate-600">
                You cannot submit a course application until your One-Time Registration (OTR) profile is saved. Choose Apply with AI for guided OTR setup using Jan Aadhaar or identity-document assistance, then continue to your course application.
              </p>
            </div>
            <div class="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                (click)="goToSection('apply-ai')"
                class="px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-extrabold cursor-pointer shadow-sm"
              >
                {{ brandingSvc.branding().apply_ai_button_label || 'Apply with AI' }} &rarr;
              </button>
              <button
                type="button"
                (click)="goToSection('otr')"
                class="px-4 py-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-bold cursor-pointer"
              >
                Fill OTR directly
              </button>
            </div>
          </div>
        </div>
      }

      @if (
          activeSection() === 'form' ||
        activeSection() === 'otr' ||
          activeSection() === 'applications' ||
          activeSection() === 'ai-helper' ||
        (activeSection() === 'apply-ai' && !otrNumber() && applyAiOtrSetupStarted())
      ) {
        <div
          id="apply-ai-otr-workspace"
          class="student-split-layout grid grid-cols-1 items-start gap-5"
          [class.student-split-active]="isOtrAiSplit()"
          [style.--split-left]="applyAiSplit() + '%'"
        >
          @if (
            activeSection() === 'otr' ||
            (activeSection() === 'apply-ai' && !otrNumber() && applyAiOtrSetupStarted())
          ) {
          <aside [ngClass]="'order-2 lg:order-1'" class="rounded-2xl border-2 border-indigo-200 bg-white shadow-sm overflow-hidden flex flex-col max-h-[78dvh]">
            <header class="bg-gradient-to-r from-indigo-700 to-slate-900 px-5 py-4 text-white flex flex-wrap items-center justify-between gap-3">
              <div>
                <div class="text-[10px] font-extrabold uppercase tracking-wider text-amber-300">OTR Setup Agent</div>
                <h3 class="text-base font-extrabold">Let's complete your registration together</h3>
                <p class="mt-1 text-[11px] text-indigo-100">Use the secure form on the right for personal numbers. The assistant can explain each step; Jan Aadhaar and ID-reading tools can prefill supported details.</p>
              </div>
              <label class="hidden sm:flex items-center gap-2 text-[10px] font-bold text-indigo-100">
                Chat / Form Split
                <input
                  type="range"
                  min="30"
                  max="70"
                  step="1"
                  [ngModel]="applyAiSplit()"
                  (ngModelChange)="setApplyAiSplit($event)"
                  aria-label="Adjust OTR chat and registration form sizes"
                  class="w-20 accent-amber-400"
                />
              </label>
              <button
                type="button"
                (click)="showAdmissionFlowModal.set(true)"
                class="rounded-lg border border-white/30 bg-white/10 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-white/20"
              >
                Student Guide / विद्यार्थी मार्गदर्शिका
              </button>
            </header>
            <div class="flex flex-wrap gap-2 border-b bg-indigo-50 p-3">
              <button type="button" (click)="selectOtrDomicile('RAJASTHAN')" class="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100">Rajasthan · Jan Aadhaar</button>
              <button type="button" (click)="selectOtrDomicile('OUT_OF_RAJASTHAN')" class="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100">Other state · ID document</button>
              <button type="button" (click)="sendChatPrompt('What documents and details are needed to complete OTR?')" [disabled]="ragBusy()" class="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50">What do I need?</button>
            </div>
            <div id="student-chat-scroll" class="flex-1 min-h-[220px] overflow-y-auto space-y-3 bg-slate-50 p-4">
              @for (msg of chatMessages(); track msg.id) {
                <div [class]="msg.role === 'user' ? 'flex justify-end' : 'flex items-start gap-2'">
                  @if (msg.role === 'assistant') {
                    <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-extrabold text-indigo-800">AI</span>
                  }
                  <div [class]="msg.role === 'user' ? 'max-w-[88%] rounded-2xl rounded-br-sm bg-indigo-600 px-3 py-2 text-xs text-white' : 'max-w-[90%] rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800'">
                    <div [innerHTML]="formatChatMessage(msg.content)"></div>
                    @if (msg.quick_replies?.length) {
                      <div class="mt-2 flex flex-wrap gap-1">
                        @for (reply of msg.quick_replies; track reply) {
                          <button type="button" (click)="sendChatPrompt(reply)" [disabled]="ragBusy()" class="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-1 text-[10px] font-bold text-indigo-700 disabled:opacity-50">{{ reply }}</button>
                        }
                      </div>
                    }
                  </div>
                </div>
              }
              @if (ragBusy()) {
                <div class="text-xs font-semibold text-slate-500 animate-pulse">Assistant is checking your question…</div>
              }
            </div>
            <div class="space-y-2 border-t bg-white p-3">
              <div class="flex flex-wrap gap-2">
                <select
                  [(ngModel)]="form.id_doc_type"
                  [disabled]="form.domicile_type !== 'OUT_OF_RAJASTHAN'"
                  aria-label="Identity document type"
                  class="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[11px] disabled:bg-slate-100"
                >
                  <option value="AADHAAR">Aadhaar</option>
                  <option value="PAN">PAN</option>
                  <option value="DL">Driving License</option>
                  <option value="ID_CARD">Other ID Card</option>
                </select>
                <label class="cursor-pointer rounded-lg bg-emerald-600 px-3 py-2 text-[11px] font-bold text-white hover:bg-emerald-700" [class.opacity-50]="busy() || form.domicile_type !== 'OUT_OF_RAJASTHAN'">
                  {{ busy() ? 'Reading document…' : '📎 Upload ID & fill form' }}
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                    [disabled]="busy() || form.domicile_type !== 'OUT_OF_RAJASTHAN'"
                    (change)="onOutStateFileSelected($event)"
                    class="sr-only"
                  />
                </label>
              </div>
              <div class="flex gap-2">
                <input [(ngModel)]="ragQuery" (keyup.enter)="sendOtrAiMessage()" placeholder="Say e.g. “I am from Delhi” or ask how to complete OTR…" class="min-w-0 flex-1 rounded-xl border-2 border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none" />
                <button type="button" (click)="sendOtrAiMessage()" [disabled]="ragBusy() || busy() || !ragQuery.trim()" class="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">Ask</button>
              </div>
              <p class="text-[10px] text-slate-500">Do not type ID numbers, OTPs, or bank details into chat. Upload your ID here for secure extraction.</p>
            </div>
          </aside>
          }
          @if (isOtrAiSplit()) {
            <div
              class="student-split-handle order-3 lg:order-2"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize chat and OTR form panels"
              aria-valuemin="30"
              aria-valuemax="70"
              [attr.aria-valuenow]="applyAiSplit()"
              tabindex="0"
              (pointerdown)="startApplyAiSplitDrag($event)"
              (pointermove)="moveApplyAiSplitDrag($event)"
              (pointerup)="endApplyAiSplitDrag($event)"
              (pointercancel)="endApplyAiSplitDrag($event)"
              (keydown)="adjustApplyAiSplitByKeyboard($event)"
            ></div>
          }
          <div
            [ngClass]="isOtrAiSplit() ? 'order-1 lg:order-3' : ''"
            class="space-y-4"
          >

      <!-- Simple Box A: Choose Your State & Auto-Fill Details (In OTR Details or optional Re-Fetch) -->
      @if (
        activeSection() === 'otr' ||
        (activeSection() === 'apply-ai' && !otrNumber() && applyAiOtrSetupStarted()) ||
        (activeSection() === 'form' && !!otrNumber() && showAutoFillPanel())
      ) {
      <div id="apply-ai-otr-assist" class="bg-white rounded-2xl border-2 border-slate-200 p-5 shadow-sm space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-base sm:text-lg font-extrabold text-slate-900">
              Quick Auto-Fill: Are you from Rajasthan? (क्या आप राजस्थान से हैं?)
            </h3>
            <p class="text-xs sm:text-sm text-slate-600">
              Select Yes or No below so your form fills automatically.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              (click)="form.domicile_type = 'RAJASTHAN'; onDomicileChange()"
              [class]="form.domicile_type === 'RAJASTHAN' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-800 border-slate-300'"
              class="px-4 py-2.5 rounded-xl border-2 text-xs sm:text-sm font-bold cursor-pointer transition"
            >
              YES — From Rajasthan (Jan Aadhaar)
            </button>
            <button
              type="button"
              (click)="form.domicile_type = 'OUT_OF_RAJASTHAN'; onDomicileChange()"
              [class]="form.domicile_type === 'OUT_OF_RAJASTHAN' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-800 border-slate-300'"
              class="px-4 py-2.5 rounded-xl border-2 text-xs sm:text-sm font-bold cursor-pointer transition"
            >
              NO — Other State (Aadhaar / PAN / DL / ID)
            </button>
            @if (activeSection() === 'form' && !otrNumber() && !autoFillDone()) {
              <button
                type="button"
                (click)="skipQuickAutoFill()"
                class="px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
              >
                Continue to Form &rarr;
              </button>
            }
          </div>
        </div>

        @if (form.domicile_type === 'RAJASTHAN') {
          <div class="space-y-3 bg-indigo-50 p-4 rounded-xl border border-indigo-200">
            @if (janAadhaarSamples().length > 0) {
              <div class="p-3 rounded-xl bg-white border border-indigo-200 space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span class="font-extrabold text-indigo-900">
                    Sample Jan Aadhaar Numbers (Mock Data JSON — Click or Select Any):
                  </span>
                  <select
                    [(ngModel)]="jaSelectedSampleId"
                    (ngModelChange)="onPickSampleJanAadhaar($event)"
                    class="px-3 py-1.5 border border-indigo-300 rounded-lg bg-indigo-50/50 font-semibold text-xs"
                  >
                    <option value="">-- Choose Sample Jan Aadhaar --</option>
                    @for (s of janAadhaarSamples(); track s.jan_id) {
                      <option [value]="s.jan_id">{{ s.jan_id }} — {{ s.primary_name }} ({{ s.gender }})</option>
                    }
                  </select>
                </div>
                <div class="flex flex-wrap gap-1.5 text-[11px]">
                  @for (s of janAadhaarSamples().slice(0, 5); track s.jan_id) {
                    <button
                      type="button"
                      (click)="onPickSampleJanAadhaar(s.jan_id)"
                      [class]="form.jan_aadhaar_id === s.jan_id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'"
                      class="px-2.5 py-1 rounded-full font-bold border cursor-pointer"
                    >
                      {{ s.jan_id }} ({{ s.primary_name }})
                    </button>
                  }
                </div>
              </div>
            }

            <div class="grid md:grid-cols-3 gap-4 items-start">
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">Enter Jan Aadhaar Number (जन आधार नंबर) *</label>
                <input
                  [(ngModel)]="form.jan_aadhaar_id"
                  (ngModelChange)="resetJanAadhaarOtpStep()"
                  maxlength="10"
                  inputmode="numeric"
                  placeholder="10 digits e.g. 8492017463"
                  [class]="janAadhaarError() ? 'border-rose-500' : 'border-slate-300'"
                  class="w-full px-3.5 py-2.5 bg-white border-2 rounded-xl text-sm font-mono"
                />
                @if (janAadhaarError()) {
                  <p class="text-[11px] font-bold text-rose-700 mt-1">{{ janAadhaarError() }}</p>
                } @else {
                  <p class="text-[11px] text-emerald-700 font-semibold mt-1">Valid 10-digit Jan Aadhaar format ✓</p>
                }
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">Upload Jan Aadhaar Photo/PDF (Optional Auto-Read)</label>
                <input type="file" accept="image/*,.pdf" (change)="onJanAadhaarFileSelected($event)" class="text-xs w-full bg-white p-2 rounded-xl border border-slate-300" />
              </div>
              <div class="pt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  (click)="sendJanAadhaarOtp()"
                  [disabled]="busy() || !!janAadhaarError()"
                  class="flex-1 px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold cursor-pointer disabled:opacity-50"
                >
                  {{ busy() ? 'Sending OTP...' : 'Send OTP (ओटीपी भेजें)' }}
                </button>
              </div>
            </div>

            @if (jaOtpSent()) {
              <div class="p-4 rounded-xl bg-white border-2 border-emerald-400 space-y-3 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="font-extrabold text-emerald-900">
                    Step 2: Enter OTP &amp; Click Submit OTP to Auto-Fill Your OTR Details
                  </div>
                  @if (jaDemoOtpShown()) {
                    <span class="px-3 py-1 rounded-full bg-amber-100 border border-amber-400 text-amber-950 font-mono font-extrabold text-xs">
                      OTP: {{ jaDemoOtpShown() }}
                    </span>
                  }
                </div>

                @if (jaMembers().length > 0) {
                  <div>
                    <label class="block font-bold text-slate-700 mb-1">Select Family Member ({{ jaMembers().length }} found):</label>
                    <select [(ngModel)]="jaSelectedMemberId" class="w-full sm:w-80 px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 font-semibold">
                      @for (mem of jaMembers(); track mem.MEMBER_ID) {
                        <option [ngValue]="mem.MEMBER_ID">{{ mem.NAME_EN }} ({{ mem.MEMBER_TYPE }} · ID {{ mem.MEMBER_ID }})</option>
                      }
                    </select>
                  </div>
                }

                <div class="flex flex-wrap items-center gap-2">
                  <input
                    [(ngModel)]="jaOtpInput"
                    maxlength="8"
                    placeholder="Enter 6-digit OTP"
                    class="w-44 px-3.5 py-2 border-2 border-indigo-400 rounded-xl font-mono text-sm bg-white"
                  />
                  <button
                    type="button"
                    (click)="submitJanAadhaarOtp()"
                    [disabled]="busy() || !jaOtpInput.trim()"
                    class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    {{ busy() ? 'Verifying OTP...' : 'Submit OTP & Fill Data ✓' }}
                  </button>
                </div>
              </div>
            }
          </div>
        } @else if (form.domicile_type === 'OUT_OF_RAJASTHAN') {
          <div class="grid md:grid-cols-4 gap-3 items-end bg-amber-50 p-4 rounded-xl border border-amber-200">
            <div>
              <label class="block text-xs font-bold text-slate-800 mb-1">Select ID Card Type *</label>
              <select [(ngModel)]="form.id_doc_type" class="w-full px-3 py-2.5 bg-white border-2 border-slate-300 rounded-xl text-sm">
                <option value="">-- Select ID Card Type --</option>
                <option value="AADHAAR">Aadhaar Card (आधार कार्ड)</option>
                <option value="PAN">PAN Card (पैन कार्ड)</option>
                <option value="DL">Driving License</option>
                <option value="ID_CARD">School / Voter ID Card</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-800 mb-1">Upload ID Photo or PDF (Max 5 MB)</label>
              <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" (change)="onOutStateFileSelected($event)" class="text-xs w-full bg-white p-2 rounded-xl border border-slate-300" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-800 mb-1">ID Number (Optional Hint)</label>
              <input
                [(ngModel)]="ocrHintText"
                placeholder="e.g. ABCDE1234F"
                class="w-full px-3 py-2.5 bg-white border-2 border-slate-300 rounded-xl text-sm"
              />
            </div>
            <button
              type="button"
              (click)="parseOutStateDoc()"
              [disabled]="busy()"
              class="px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold cursor-pointer disabled:opacity-50"
            >
              {{ busy() ? 'Reading ID...' : 'Read My ID Card (ऑटो भरें)' }}
            </button>
          </div>
        }
      </div>
      }

      <!-- Compact Auto-Fill Summary Bar (when completed for new student) -->
      @if (activeSection() === 'form' && !otrNumber() && autoFillDone() && !showAutoFillPanel()) {
        <div class="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-bold text-indigo-900">
            &#10003; Domicile Selected: {{ form.domicile_type === 'RAJASTHAN' ? 'Rajasthan (Jan Aadhaar)' : 'Out of Rajasthan (' + form.id_doc_type + ')' }}
          </span>
          <button
            type="button"
            (click)="showAutoFillPanel.set(true)"
            class="px-3 py-1 rounded-lg bg-white border border-indigo-300 text-indigo-700 font-bold hover:bg-indigo-100 cursor-pointer"
          >
            Re-Open Quick Auto-Fill
          </button>
        </div>
      }

      <!-- 6-Step Simple Progress Bar, Color Legend & Tabs (Shown after OTR saved OR directly on Step 4 Course/Subjects view) -->
      @if (activeSection() === 'form' && (!!otrNumber() || activeTab() === 'subjects')) {
      <div class="bg-white rounded-2xl border-2 border-slate-200 shadow-sm overflow-hidden">
        @if (currentCourseStreamApplication(); as lockedApplication) {
          <div class="p-6 space-y-4">
            <div class="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-950">
              <h3 class="font-extrabold">Application Submitted — Locked for Review</h3>
              <p class="mt-1 text-sm">
                Application {{ lockedApplication.application_no }} is {{ lockedApplication.status }}. This form can no longer be edited.
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                (click)="startNewApplication()"
                class="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700"
              >
                Start New Application
              </button>
              <button
                type="button"
                (click)="downloadApplicationForm(lockedApplication.id, lockedApplication.application_no)"
                class="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50"
              >
                Download Application PDF
              </button>
            </div>
          </div>
        } @else {
        <!-- Overall Progress Bar & Percentage Header -->
        <div class="px-5 py-4 bg-slate-900 text-white space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2.5">
              <span class="text-xs sm:text-sm font-extrabold tracking-wide uppercase text-amber-300">
                Form Completion Progress
              </span>
              <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold"
                [class]="completionPercent() === 100 ? 'bg-emerald-500 text-white' : completionPercent() >= 50 ? 'bg-indigo-500 text-white' : 'bg-amber-400 text-slate-950'"
              >
                {{ completionPercent() }}% Complete ({{ completedCount() }} / 6 Steps Done)
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
              @if (draftSaving()) {
                <span class="text-amber-300 animate-pulse">Saving step to database...</span>
              } @else if (lastSavedAt()) {
                <span class="text-emerald-300">&#10003; Saved in DB ({{ lastSavedAt() }})</span>
              } @else {
                <span class="text-slate-300">Auto-saves step-by-step to database</span>
              }
            </div>
          </div>

          <!-- Animated Progress Bar -->
          <div class="w-full h-3 bg-slate-700 rounded-full overflow-hidden border border-slate-600">
            <div
              class="h-full transition-all duration-500 rounded-full"
              [class]="completionPercent() === 100 ? 'bg-emerald-500' : completionPercent() >= 50 ? 'bg-gradient-to-r from-indigo-500 via-sky-400 to-emerald-400' : 'bg-gradient-to-r from-amber-400 to-indigo-500'"
              [style.width.%]="completionPercent()"
            ></div>
          </div>

          <!-- Easy Color Guide -->
          <div class="flex flex-wrap items-center gap-4 text-[11px] pt-0.5 text-slate-200">
            <span class="flex items-center gap-1.5">
              <span class="w-3 h-3 rounded-full bg-emerald-400 inline-block border border-emerald-200"></span>
              <strong>Green</strong> = Step Completed &amp; Saved
            </span>
            <span class="flex items-center gap-1.5">
              <span class="w-3 h-3 rounded-full bg-indigo-500 inline-block border border-indigo-200"></span>
              <strong>Blue</strong> = Active Step Now
            </span>
            <span class="flex items-center gap-1.5">
              <span class="w-3 h-3 rounded-full bg-amber-400 inline-block border border-amber-200"></span>
              <strong>Amber</strong> = Not Completed Yet
            </span>
          </div>
        </div>

        <!-- Color-Coded 6-Step Tabs -->
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border-b border-slate-200 bg-slate-100">
          @for (t of (isOtrLocked() ? lockedTabs : tabs); track t.key) {
            <button
              type="button"
              (click)="selectTab(t.key)"
              [class]="getTabButtonClass(t.key)"
              class="px-3 py-3 text-xs sm:text-sm transition cursor-pointer text-center border-r border-slate-200 last:border-r-0 flex flex-col items-center justify-center gap-1"
            >
              <span class="leading-tight">{{ t.label }}</span>
              <span
                class="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide"
                [class]="getTabBadgeClass(t.key)"
              >
                {{ activeTab() === t.key ? 'Current' : (isTabCompleted(t.key) ? '✓ Done' : 'Pending') }}
              </span>
            </button>
          }
        </div>

        <div class="p-6 space-y-6">
          <!-- STEP 1: PERSONAL DETAILS & PHOTO -->
          @if (activeTab() === 'personal') {
            <div class="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="font-bold text-indigo-950">
                Personal details come from your Master OTR ({{ otrNumber() }}). To change them, update in OTR Form first and click Sync OTR Details.
              </span>
              <div class="flex flex-wrap gap-2">
                <button type="button" (click)="goToSection('otr')" class="px-3 py-1.5 rounded-lg bg-white border border-indigo-400 text-indigo-800 font-bold cursor-pointer">
                  Update in OTR Form &rarr;
                </button>
                <button type="button" (click)="syncOtrPersonalDetails()" [disabled]="busy()" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold cursor-pointer disabled:opacity-50">
                  &#x21bb; Sync OTR Details
                </button>
              </div>
            </div>
            <div class="grid md:grid-cols-3 gap-6">
              <div class="border-2 border-indigo-200 rounded-2xl p-4 bg-indigo-50/40 space-y-3 text-center">
                <div class="flex items-center justify-between gap-2">
                  <div class="text-sm font-extrabold text-slate-900">Your Photo (अपना फोटो) *</div>
                  <span
                    class="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase"
                    [class]="isAiPhotoCheckEnabled() ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-200 text-slate-700'"
                  >
                    {{ isAiPhotoCheckEnabled() ? 'AI Check: ON' : 'AI Check: OFF' }}
                  </span>
                </div>
                <p class="text-xs text-slate-600">
                  {{ isAiPhotoCheckEnabled()
                    ? 'Upload a clear passport photo. AI will check what is in the picture and ask you to confirm.'
                    : 'Upload a clear passport photo or click the button below.' }}
                </p>
                <div class="text-[11px] font-bold text-indigo-800 bg-white/80 px-2.5 py-1 rounded-lg border border-indigo-200">
                  Allowed: JPG, JPEG, PNG, WEBP &middot; Max 2 MB &middot; Allowed once
                </div>

                @if (pendingPhotoDraft(); as draft) {
                  <!-- AI Inspection & User Confirmation Card -->
                  <div class="p-3 rounded-2xl bg-white border-2 text-left space-y-2.5 shadow-sm"
                    [class]="draft.aiInspection.is_valid_profile_photo ? 'border-emerald-400' : 'border-amber-400'"
                  >
                    <div class="flex items-center gap-3">
                      <img [src]="draft.previewObjectUrl" alt="Pending Photo Preview" class="w-20 h-20 object-cover rounded-xl border border-slate-300 shrink-0" />
                      <div class="min-w-0 space-y-1">
                        <span
                          class="inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase"
                          [class]="draft.aiInspection.is_valid_profile_photo ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'"
                        >
                          {{ draft.aiInspection.is_valid_profile_photo ? 'Valid Student Photo' : 'Not a Valid Portrait' }}
                        </span>
                        <div class="text-[11px] font-bold text-slate-800">
                          Detected: <span class="font-mono text-indigo-700">{{ draft.aiInspection.detected_subject }}</span>
                          ({{ (draft.aiInspection.confidence * 100) | number:'1.0-0' }}%)
                        </div>
                        <div class="text-[10px] text-slate-500 truncate">
                          Engine: {{ draft.aiInspection.model_used }} &middot; Brightness {{ draft.localCheck.brightness }}
                        </div>
                      </div>
                    </div>

                    <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 space-y-1">
                      <div class="font-extrabold text-slate-900">What AI sees in this pic:</div>
                      <p class="leading-snug">{{ draft.aiInspection.whats_in_pic }}</p>
                      @if (draft.aiInspection.issues?.length) {
                        <ul class="list-disc pl-4 text-rose-700 font-semibold text-[11px]">
                          @for (iss of draft.aiInspection.issues; track iss) {
                            <li>{{ iss }}</li>
                          }
                        </ul>
                      }
                      @if (!draft.localCheck.passed) {
                        <p class="text-[11px] font-semibold text-amber-700">{{ draft.localCheck.hint }}</p>
                      }
                    </div>

                    <div class="text-xs font-extrabold text-indigo-900">
                      Is this your official student profile photo?
                    </div>

                    @if (draft.aiInspection.strict_block && !draft.aiInspection.is_valid_profile_photo) {
                      <div class="p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-bold text-rose-700">
                        Blocked by Admin Strict Policy: Please upload a valid student passport portrait photo.
                      </div>
                    }

                    <div class="flex flex-col gap-1.5">
                      <button
                        type="button"
                        (click)="confirmPendingPhoto()"
                        [disabled]="busy() || (draft.aiInspection.strict_block && !draft.aiInspection.is_valid_profile_photo)"
                        class="w-full px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                      >
                        Yes, Use This Student Profile Photo &check;
                      </button>
                      <button
                        type="button"
                        (click)="cancelPendingPhoto()"
                        class="w-full px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                      >
                        No, Choose Another Photo
                      </button>
                    </div>
                  </div>
                } @else {
                  @if (photoPreviewUrl()) {
                    <img [src]="photoPreviewUrl()" alt="Student Photo" class="w-36 h-36 object-cover rounded-2xl border-2 border-indigo-400 mx-auto" />
                  } @else {
                    <div class="w-36 h-36 rounded-2xl border-2 border-dashed border-slate-400 flex items-center justify-center text-xs text-slate-500 mx-auto p-3 bg-white">
                      Photo Required Here
                    </div>
                  }
                }

                @if (photoInspecting()) {
                  <div class="p-2.5 rounded-xl bg-indigo-100 border border-indigo-300 text-indigo-900 text-xs font-bold animate-pulse">
                    AI is inspecting what is in your photo...
                  </div>
                }

                @if (photoProgress(); as pp) {
                  <div class="p-3 rounded-xl bg-white border border-indigo-200 text-left space-y-2 shadow-xs">
                    <div class="flex items-center justify-between text-[11px] font-extrabold text-indigo-900">
                      <span>{{ pp.stepLabel }}</span>
                      <span class="font-mono text-indigo-700">{{ pp.percent }}% &middot; {{ pp.elapsedSec }}</span>
                    </div>
                    <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        class="h-full bg-indigo-600 transition-all duration-200"
                        [style.width.%]="pp.percent"
                      ></div>
                    </div>
                    <div class="space-y-1 text-[10px]">
                      @for (st of pp.steps; track st.key) {
                        <div class="flex items-center justify-between gap-2">
                          <span [class]="st.status === 'done' ? 'text-emerald-700 font-bold' : st.status === 'running' ? 'text-indigo-700 font-bold' : st.status === 'error' ? 'text-rose-700 font-bold' : 'text-slate-400'">
                            {{ st.status === 'done' ? '✓' : st.status === 'running' ? '⟳' : st.status === 'error' ? '✗' : '•' }} {{ st.label }}
                          </span>
                          @if (st.timeMs !== undefined) {
                            <span class="font-mono text-slate-500">{{ st.timeMs }} ms</span>
                          }
                        </div>
                      }
                    </div>
                  </div>
                }

                <div class="space-y-2">
                  @if (hasPhotoAlreadyUploaded()) {
                    <div class="p-2 rounded-xl bg-emerald-50 border border-emerald-300 text-[11px] font-bold text-emerald-800">
                      ✓ Student Photo already uploaded (Allowed once)
                    </div>
                  }
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    capture="user"
                    [disabled]="photoInspecting() || hasPhotoAlreadyUploaded()"
                    (change)="onPhotoFileSelected($event)"
                    class="text-xs w-full bg-white p-2 rounded-xl border border-slate-300 disabled:opacity-50"
                  />
                  <button
                    type="button"
                    (click)="captureSyntheticDemoPhoto()"
                    [disabled]="photoInspecting() || hasPhotoAlreadyUploaded()"
                    class="w-full px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                  >
                    Take Photo / Use Sample Photo
                  </button>
                </div>

                @if (photoCheck() && !pendingPhotoDraft()) {
                  <div class="text-xs p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                    {{ photoCheck()!.passed ? 'Photo confirmed and ready ✓' : 'Photo uploaded — please verify clarity' }}
                  </div>
                }
              </div>

              <div class="md:col-span-2 grid sm:grid-cols-2 gap-4">
                <div>
                  <label class="block text-xs font-bold text-slate-800 mb-1">Student Full Name (छात्र का पूरा नाम) *</label>
                  <input [(ngModel)]="form.full_name" [disabled]="!!otrNumber()" placeholder="Enter your full name" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
                  @if (fieldErr('full_name')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('full_name') }}</p> }
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-800 mb-1">Father's Name (पिता का नाम)</label>
                  <input [(ngModel)]="form.father_name" [disabled]="!!otrNumber()" placeholder="Enter father's name" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
                  @if (fieldErr('father_name')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('father_name') }}</p> }
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-800 mb-1">Mother's Name (माता का नाम)</label>
                  <input [(ngModel)]="form.mother_name" [disabled]="!!otrNumber()" placeholder="Enter mother's name" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
                  @if (fieldErr('mother_name')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('mother_name') }}</p> }
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-800 mb-1">Date of Birth (जन्म तिथि) *</label>
                  <input type="date" [(ngModel)]="form.dob" [disabled]="!!otrNumber()" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
                  @if (fieldErr('dob')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('dob') }}</p> }
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-800 mb-1">Gender (लिंग) * — Rajasthan Girls Pay ₹0</label>
                  <select
                    [(ngModel)]="form.gender_id"
                    [disabled]="!!otrNumber()"
                    (ngModelChange)="recalculateFee()"
                    class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm bg-white disabled:bg-slate-100"
                  >
                    <option [ngValue]="null">-- Select Gender --</option>
                    @for (g of masters()?.genders ?? []; track g.id) {
                      <option [ngValue]="g.id">{{ g.label }}</option>
                    }
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-800 mb-1">Category (वर्ग)</label>
                  <select [(ngModel)]="form.category" [disabled]="!!otrNumber()" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm bg-white disabled:bg-slate-100">
                    <option value="">-- Select Category --</option>
                    <option value="GENERAL">GENERAL</option>
                    <option value="OBC">OBC</option>
                    <option value="SC">SC</option>
                    <option value="ST">ST</option>
                    <option value="EWS">EWS</option>
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-800 mb-1">Mobile Number (मोबाइल नंबर)</label>
                  <input [(ngModel)]="form.mobile" [disabled]="!!otrNumber()" maxlength="10" inputmode="numeric" placeholder="10-digit mobile (6-9 start)" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
                  @if (fieldErr('mobile')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('mobile') }}</p> }
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-800 mb-1">ID Card Number ({{ form.id_doc_type }})</label>
                  <input
                    [(ngModel)]="form.id_doc_number"
                    [disabled]="!!otrNumber()"
                    [placeholder]="form.id_doc_number_masked ? 'Saved: ' + form.id_doc_number_masked + ' (type to change)' : 'Enter ID number'"
                    class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm uppercase disabled:bg-slate-100"
                  />
                  @if (fieldErr('id_doc_number')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('id_doc_number') }}</p> }
                </div>

                <!-- Sync or Update OTR Details directly from Personal Details -->
                <div class="sm:col-span-2 pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span class="text-xs text-slate-600 font-semibold">
                    Sync or save your One-Time Registration (OTR) details directly:
                  </span>
                  <div class="flex flex-wrap gap-2">
                    <button
                      type="button"
                      (click)="syncOtrPersonalDetails()"
                      [disabled]="busy()"
                      class="px-3.5 py-2 rounded-xl border-2 border-indigo-600 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      &#x21bb; Sync OTR Details
                    </button>
                    <button
                      type="button"
                      (click)="saveOtrMaster()"
                      [disabled]="busy()"
                      class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      {{ otrNumber() ? 'Update OTR Details' : 'Save OTR Details' }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          }

          <!-- STEP 2: ADDRESS -->
          @if (activeTab() === 'address') {
            <div class="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="font-bold text-indigo-950">
                Address details are synced from your Master OTR. Edit in OTR Form first, then click Sync OTR Details.
              </span>
              <div class="flex flex-wrap gap-2">
                <button type="button" (click)="goToSection('otr')" class="px-3 py-1.5 rounded-lg bg-white border border-indigo-400 text-indigo-800 font-bold cursor-pointer">
                  Update in OTR Form &rarr;
                </button>
                <button type="button" (click)="syncOtrPersonalDetails()" [disabled]="busy()" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold cursor-pointer disabled:opacity-50">
                  &#x21bb; Sync OTR Details
                </button>
              </div>
            </div>
            <div class="grid sm:grid-cols-2 gap-4">
              <div class="sm:col-span-2">
                <label class="block text-xs font-bold text-slate-800 mb-1">House / Village / Street Address (पता) *</label>
                <input [(ngModel)]="form.address_line1" [disabled]="!!otrNumber()" placeholder="House No, Village or Street (min 5 chars)" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
                @if (fieldErr('address_line1')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('address_line1') }}</p> }
              </div>
              <div class="sm:col-span-2">
                <label class="block text-xs font-bold text-slate-800 mb-1">Landmark / Post Office (Optional)</label>
                <input [(ngModel)]="form.address_line2" [disabled]="!!otrNumber()" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">State (राज्य) *</label>
                <select [(ngModel)]="form.state_id" [disabled]="!!otrNumber()" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm bg-white disabled:bg-slate-100">
                  <option [ngValue]="null">-- Select State --</option>
                  @for (s of masters()?.states ?? []; track s.id) {
                    <option [ngValue]="s.id">{{ s.name }} ({{ s.code }})</option>
                  }
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">
                  District (जिला) *
                  @if (isRajasthanStateSelected()) {
                    <span class="text-indigo-600">(Rajasthan Districts List)</span>
                  }
                </label>
                @if (isRajasthanStateSelected()) {
                  <select [(ngModel)]="form.district_id" [disabled]="!!otrNumber()" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm bg-white disabled:bg-slate-100">
                    <option [ngValue]="null">-- Choose Your Rajasthan District --</option>
                    @for (d of filteredRajasthanDistricts(); track d.id) {
                      <option [ngValue]="d.id">{{ d.name }}</option>
                    }
                  </select>
                } @else {
                  <input
                    [(ngModel)]="form.district_name_other"
                    [disabled]="!!otrNumber()"
                    placeholder="Type your District name"
                    class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100"
                  />
                }
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">Pin Code (पिन कोड) *</label>
                <input [(ngModel)]="form.pincode" [disabled]="!!otrNumber()" maxlength="6" inputmode="numeric" placeholder="6-digit Pincode" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
                @if (fieldErr('pincode')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('pincode') }}</p> }
              </div>
            </div>
          }

          <!-- STEP 3: BANK DETAILS -->
          @if (activeTab() === 'bank') {
            <div class="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="font-bold text-indigo-950">
                Bank details are synced from your Master OTR. Edit in OTR Form first, then click Sync OTR Details.
              </span>
              <div class="flex flex-wrap gap-2">
                <button type="button" (click)="goToSection('otr')" class="px-3 py-1.5 rounded-lg bg-white border border-indigo-400 text-indigo-800 font-bold cursor-pointer">
                  Update in OTR Form &rarr;
                </button>
                <button type="button" (click)="syncOtrPersonalDetails()" [disabled]="busy()" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold cursor-pointer disabled:opacity-50">
                  &#x21bb; Sync OTR Details
                </button>
              </div>
            </div>
            <div class="grid sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">Account Holder Name (खाताधारक का नाम)</label>
                <input [(ngModel)]="form.bank_account_holder" [disabled]="!!otrNumber()" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">Bank Name (बैंक का नाम)</label>
                <input [(ngModel)]="form.bank_name" [disabled]="!!otrNumber()" placeholder="e.g. State Bank of India" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100" />
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">IFSC Code (11 characters on passbook)</label>
                <input [(ngModel)]="form.bank_ifsc" [disabled]="!!otrNumber()" maxlength="11" placeholder="e.g. SBIN0001234" class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm uppercase disabled:bg-slate-100" />
                @if (fieldErr('bank_ifsc')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('bank_ifsc') }}</p> }
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-800 mb-1">Bank Account Number (खाता संख्या)</label>
                <input
                  [(ngModel)]="form.bank_account_number"
                  [disabled]="!!otrNumber()"
                  maxlength="18"
                  inputmode="numeric"
                  [placeholder]="form.bank_account_masked ? 'Saved: ' + form.bank_account_masked + ' (type to change)' : '9 to 18 digits'"
                  class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm disabled:bg-slate-100"
                />
                @if (fieldErr('bank_account_number')) { <p class="text-[11px] font-bold text-rose-700 mt-1">{{ fieldErr('bank_account_number') }}</p> }
              </div>
            </div>
          }

          <!-- STEP 4: COURSE, STREAM & SUBJECTS + FEE CALCULATOR -->
          @if (activeTab() === 'subjects') {
            <div class="grid lg:grid-cols-3 gap-6">
              <div class="lg:col-span-2 space-y-4">
                <div class="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label class="block text-xs font-bold text-slate-800 mb-1">Choose Class / Course (कक्षा चुनें) *</label>
                    <select
                      [ngModel]="selectedCourseId"
                      (ngModelChange)="changeSelectedCourse($event)"
                      [disabled]="!!currentCourseStreamApplication()"
                      class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm bg-white"
                    >
                      <option [ngValue]="null">-- Select Class / Course --</option>
                      @for (c of masters()?.courses ?? []; track c.id) {
                        <option [ngValue]="c.id">{{ c.name }}</option>
                      }
                    </select>
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-slate-800 mb-1">Choose Exam Stream (स्ट्रीम चुनें) *</label>
                    <select
                      [ngModel]="selectedStreamId"
                      (ngModelChange)="changeSelectedStream($event)"
                      [disabled]="!!currentCourseStreamApplication()"
                      class="w-full px-3.5 py-2.5 border-2 border-slate-300 rounded-xl text-sm bg-white"
                    >
                      <option [ngValue]="null">-- Select Exam Stream --</option>
                      @for (st of masters()?.streams ?? []; track st.id) {
                        <option [ngValue]="st.id">{{ st.label }}</option>
                      }
                    </select>
                  </div>
                </div>

                @if (currentSchedule(); as sch) {
                  <div
                    class="p-3.5 rounded-xl text-xs sm:text-sm border-2 flex flex-wrap justify-between items-center gap-2 font-semibold"
                    [class]="!sch.is_currently_open ? 'bg-rose-50 border-rose-300 text-rose-800' : sch.fee_window_status === 'LATE_FEE_WINDOW' ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-emerald-50 border-emerald-300 text-emerald-900'"
                  >
                    <div class="space-y-0.5">
                      <div>
                        Form Schedule: {{ sch.open_date | date:'dd MMM y' }} to {{ sch.close_date | date:'dd MMM y' }}
                        @if (sch.normal_close_date) {
                          <span class="text-xs opacity-85"> &middot; Normal Fee Deadline: {{ sch.normal_close_date | date:'dd MMM y' }}</span>
                        }
                      </div>
                      @if ((sch.late_fee_amount ?? 0) > 0) {
                        <div class="text-[11px]">
                          Late Fee Policy: &#8377;{{ sch.late_fee_amount }} ({{ sch.late_fee_type === 'PER_DAY' ? 'per day' : 'fixed' }}) after normal deadline
                        </div>
                      }
                    </div>
                    <span class="px-2.5 py-1 rounded-full text-xs font-extrabold uppercase bg-white border">
                      {{ !sch.is_currently_open ? 'FORM CLOSED' : sch.fee_window_status === 'LATE_FEE_WINDOW' ? 'OPEN (LATE FEE)' : 'FORM IS OPEN' }}
                    </span>
                  </div>
                }

                @if (selectedCourseId && applyAiDocumentRequirements().length) {
                  <div class="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 space-y-2 text-xs">
                    <div class="font-extrabold text-indigo-950">Required Supporting Documents for This Course:</div>
                    <div class="grid sm:grid-cols-2 gap-2">
                      @for (req of applyAiDocumentRequirements(); track req.id) {
                        <div class="p-2.5 rounded-lg bg-white border border-indigo-100 flex items-center justify-between gap-2">
                          <div class="min-w-0">
                            <div class="font-bold text-slate-900">{{ req.doc_label }}</div>
                            <div class="text-[11px] text-slate-600">{{ req.eligibility_rule_text }}</div>
                          </div>
                          <span
                            class="px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0"
                            [class]="hasApplyAiRequiredDocument(req) ? 'bg-emerald-100 text-emerald-800' : req.is_mandatory ? 'bg-rose-100 text-rose-800' : 'bg-sky-100 text-sky-800'"
                          >
                            {{ hasApplyAiRequiredDocument(req) ? 'Uploaded ✓' : req.is_mandatory ? 'Mandatory' : 'Optional' }}
                          </span>
                        </div>
                      }
                    </div>
                  </div>
                }

                <div>
                  <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div class="text-sm font-extrabold text-slate-900">Tick Your Subjects (अपने विषय चुनें):</div>
                    <div class="flex flex-wrap gap-2 text-xs">
                      <input
                        [ngModel]="subjectSearch()"
                        (ngModelChange)="subjectSearch.set($event)"
                        placeholder="Search subject..."
                        class="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                      />
                      <select
                        [ngModel]="subjectTypeFilter()"
                        (ngModelChange)="subjectTypeFilter.set($event)"
                        class="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">All Types</option>
                        <option value="THEORY">Theory Only</option>
                        <option value="PRACTICAL">Practical Only</option>
                        <option value="BOTH">Theory + Practical</option>
                      </select>
                      <select
                        [ngModel]="subjectSortKey()"
                        (ngModelChange)="subjectSortKey.set($event)"
                        class="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="name">Sort: Name A-Z</option>
                        <option value="code">Sort: Code</option>
                      </select>
                    </div>
                  </div>
                  <div class="grid sm:grid-cols-2 gap-3">
                    @for (sub of filteredSubjects(); track sub.id) {
                      <label class="flex items-center justify-between p-3.5 rounded-xl border-2 border-slate-200 hover:border-indigo-500 cursor-pointer bg-slate-50">
                        <div class="flex items-center gap-3">
                          <input
                            type="checkbox"
                            [checked]="selectedSubjectIds().includes(sub.id)"
                            (change)="toggleSubject(sub.id)"
                            [disabled]="!!currentCourseStreamApplication()"
                            class="h-5 w-5 accent-indigo-600 disabled:cursor-not-allowed"
                          />
                          <div>
                            <div class="text-sm font-bold text-slate-900">{{ sub.name }}</div>
                            <div class="text-xs text-slate-500">{{ sub.code }}</div>
                          </div>
                        </div>
                        <span
                          class="px-2.5 py-1 rounded-full text-[11px] font-bold"
                          [class]="sub.subject_type === 'BOTH' ? 'bg-purple-100 text-purple-800' : sub.subject_type === 'PRACTICAL' ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'"
                        >
                          {{ sub.subject_type === 'BOTH' ? 'Theory + Practical' : sub.subject_type }}
                        </span>
                      </label>
                    } @empty {
                      <div class="sm:col-span-2 p-5 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-center text-xs font-bold text-slate-600">
                        {{ selectedCourseId ? 'No subjects match the current filter.' : 'Please select a Class / Course above to view and choose subjects.' }}
                      </div>
                    }
                  </div>
                </div>
              </div>

              <!-- Simple Fee Summary Box -->
              <div class="bg-slate-900 text-white rounded-2xl p-5 space-y-3 h-fit">
                <div class="text-sm font-extrabold text-amber-300">Your Exam Fee Summary</div>
                @if (feeBreakdown(); as fee) {
                  @if (fee.is_exempt) {
                    <div class="p-3.5 rounded-xl bg-emerald-500/20 border border-emerald-400 text-emerald-200 text-xs sm:text-sm font-bold">
                      Rajasthan Girls / Female Students: &#8377;0 (100% Free! केवल राजस्थान की लड़कियों के लिए कोई फीस नहीं)
                    </div>
                  } @else if (isOutOfRajasthanFemale()) {
                    <div class="p-3 rounded-xl bg-amber-500/20 border border-amber-400 text-amber-200 text-xs font-semibold">
                      Out-of-Rajasthan Female: Regular fee applies (Free ₹0 is only for Rajasthan domicile females).
                    </div>
                  }
                  <div class="space-y-2 text-xs sm:text-sm pt-2">
                    <div class="text-slate-300">
                      Selected subjects: {{ fee.items.length }}
                      <span class="block text-[10px] text-slate-400">Theory + Practical subjects count in both categories.</span>
                    </div>
                    <div class="flex justify-between">
                      <span class="text-slate-300">Course Base Fee</span>
                      <span>&#8377;{{ fee.base_fee }}</span>
                    </div>
                    <div class="flex justify-between">
                      <span class="text-slate-300">Theory Fee ({{ countSubjectsForFeeType(fee.items, 'THEORY') }} subjects)</span>
                      <span>&#8377;{{ fee.theory_fee_total }}</span>
                    </div>
                    <div class="flex justify-between">
                      <span class="text-slate-300">Practical Fee ({{ countSubjectsForFeeType(fee.items, 'PRACTICAL') }} subjects)</span>
                      <span>&#8377;{{ fee.practical_fee_total }}</span>
                    </div>
                    @if (fee.items.length) {
                      <div class="space-y-1 border-t border-slate-700 pt-2">
                        <div class="font-semibold text-slate-200">Subject-wise charges</div>
                        @for (item of fee.items; track item.subject_id) {
                          <div class="flex justify-between gap-2 text-[11px]">
                            <span class="truncate text-slate-300">{{ item.name }} ({{ item.subject_type }})</span>
                            <span class="shrink-0">&#8377;{{ item.fee_charged }}</span>
                          </div>
                        }
                      </div>
                    }
                    @if ((fee.late_fee ?? 0) > 0) {
                      <div class="flex justify-between text-amber-300 font-bold">
                        <span>Late Fee Applied</span>
                        <span>+ &#8377;{{ fee.late_fee }}</span>
                      </div>
                    }
                    <div class="text-[11px] pt-1 flex items-center justify-between">
                      <span class="text-slate-400">Fee Window</span>
                      <span
                        class="px-2 py-0.5 rounded font-bold"
                        [class]="fee.fee_window_status === 'LATE_FEE_WINDOW' ? 'bg-amber-500/20 text-amber-200' : fee.fee_window_status === 'CLOSED' ? 'bg-rose-500/20 text-rose-200' : 'bg-emerald-500/20 text-emerald-200'"
                      >
                        {{ fee.fee_window_status === 'LATE_FEE_WINDOW' ? 'Late Fee Window' : fee.fee_window_status === 'CLOSED' ? 'Window Closed' : 'Normal Fee Window' }}
                      </span>
                    </div>
                    <div class="border-t border-slate-700 pt-2.5 mt-2 flex justify-between text-lg font-extrabold text-amber-300">
                      <span>Total Fee</span>
                      <span>&#8377;{{ fee.grand_total }}</span>
                    </div>
                  </div>
                } @else {
                  <p class="text-xs text-slate-300">Please tick at least 1 subject to see your total fee.</p>
                }
              </div>
            </div>
          }

          <!-- STEP 5: DOCUMENTS -->
          @if (activeTab() === 'documents') {
            <div class="space-y-4">
              <div class="flex flex-wrap justify-between items-center gap-3 bg-indigo-50 p-4 rounded-xl border border-indigo-200">
                <div>
                  <h4 class="text-sm font-extrabold text-slate-900">
                    Your Saved Documents (आपके दस्तावेज़)
                    @if (otrNumber() && allCombinedDocuments().length > 0) {
                      <span class="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs">✓ Synced from OTR (No Re-Upload Needed)</span>
                    }
                  </h4>
                  <p class="text-xs text-slate-600">Documents uploaded in OTR &amp; Draft sync automatically here and reuse across every new form.</p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    (click)="syncDocumentsFromOtr()"
                    [disabled]="docsSyncing() || !!currentCourseStreamApplication()"
                    class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {{ docsSyncing() ? 'Syncing...' : '↻ Sync from OTR' }}
                  </button>
                  <select [(ngModel)]="extraDocCategory" [disabled]="!!currentCourseStreamApplication()" class="px-3 py-2 border-2 border-slate-300 rounded-xl text-xs bg-white font-semibold disabled:bg-slate-100">
                    <option value="MARKSHEET" [disabled]="hasDocCategory('MARKSHEET')">Previous Marksheet {{ hasDocCategory('MARKSHEET') ? '(Uploaded ✓)' : '(मार्कशीट)' }}</option>
                    <option value="MARKSHEET_10TH_ELIGIBILITY" [disabled]="hasDocCategory('MARKSHEET_10TH_ELIGIBILITY')">10th Eligibility Marksheet (8th/9th/10th Fail) {{ hasDocCategory('MARKSHEET_10TH_ELIGIBILITY') ? '(Uploaded ✓)' : '' }}</option>
                    <option value="MARKSHEET_12TH_ELIGIBILITY" [disabled]="hasDocCategory('MARKSHEET_12TH_ELIGIBILITY')">12th Eligibility Marksheet (10th/11th/12th Fail) {{ hasDocCategory('MARKSHEET_12TH_ELIGIBILITY') ? '(Uploaded ✓)' : '' }}</option>
                    <option value="MARKSHEET_DIPLOMA_ELIGIBILITY" [disabled]="hasDocCategory('MARKSHEET_DIPLOMA_ELIGIBILITY')">Diploma Eligibility Marksheet (10th/12th Pass) {{ hasDocCategory('MARKSHEET_DIPLOMA_ELIGIBILITY') ? '(Uploaded ✓)' : '' }}</option>
                    <option value="CASTE_CERT" [disabled]="hasDocCategory('CASTE_CERT')">Caste Certificate {{ hasDocCategory('CASTE_CERT') ? '(Uploaded ✓)' : '' }}</option>
                    <option value="TC_MIGRATION" [disabled]="hasDocCategory('TC_MIGRATION')">Transfer / Migration Certificate {{ hasDocCategory('TC_MIGRATION') ? '(Uploaded ✓)' : '' }}</option>
                    <option value="JAN_AADHAAR" [disabled]="hasDocCategory('JAN_AADHAAR')">Jan Aadhaar {{ hasDocCategory('JAN_AADHAAR') ? '(Uploaded ✓)' : '' }}</option>
                    <option value="AADHAAR" [disabled]="hasDocCategory('AADHAAR')">Aadhaar Card {{ hasDocCategory('AADHAAR') ? '(Uploaded ✓)' : '' }}</option>
                    <option value="PAN" [disabled]="hasDocCategory('PAN')">PAN Card {{ hasDocCategory('PAN') ? '(Uploaded ✓)' : '' }}</option>
                    <option value="DL" [disabled]="hasDocCategory('DL')">Driving License {{ hasDocCategory('DL') ? '(Uploaded ✓)' : '' }}</option>
                  </select>
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                    [disabled]="hasDocCategory(extraDocCategory) || !!currentCourseStreamApplication()"
                    (change)="uploadSupportingDoc($event, extraDocCategory)"
                    class="text-xs bg-white p-2 rounded-xl border border-slate-300 disabled:opacity-50"
                  />
                </div>
                <div class="w-full text-[11px] font-bold text-indigo-900">
                  Validation: PDF, JPG, PNG, WEBP only &middot; Max 5 MB per file &middot; Each document type is allowed once.
                  @if (hasDocCategory(extraDocCategory)) {
                    <span class="ml-2 text-amber-800">({{ extraDocCategory }} already uploaded — pick another type.)</span>
                  }
                </div>
              </div>

              @if (applyAiDocumentRequirements().length) {
                <div class="rounded-xl border-2 border-indigo-200 bg-white p-3.5 space-y-2 text-xs">
                  <div class="font-extrabold text-indigo-950">Course Supporting Document Checklist:</div>
                  <div class="grid sm:grid-cols-2 gap-2">
                    @for (req of applyAiDocumentRequirements(); track req.id) {
                      <div class="p-2.5 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                        <div class="min-w-0">
                          <div class="font-bold text-slate-900">{{ req.doc_label }}</div>
                          <div class="text-[11px] text-slate-600">{{ req.eligibility_rule_text }}</div>
                        </div>
                        @if (hasApplyAiRequiredDocument(req)) {
                          <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold shrink-0">Uploaded ✓</span>
                        } @else {
                          <button
                            type="button"
                            (click)="extraDocCategory = req.doc_category"
                            class="px-2 py-1 rounded-lg text-[10px] font-extrabold shrink-0 cursor-pointer"
                            [class]="req.is_mandatory ? 'bg-rose-100 text-rose-800 hover:bg-rose-200' : 'bg-sky-100 text-sky-800 hover:bg-sky-200'"
                          >
                            {{ req.is_mandatory ? 'Select to Upload (Mandatory)' : 'Select (Optional)' }}
                          </button>
                        }
                      </div>
                    }
                  </div>
                </div>
              }

              <div class="flex flex-wrap gap-2 text-xs">
                <input
                  [ngModel]="docSearch()"
                  (ngModelChange)="docSearch.set($event); docPage.set(1)"
                  placeholder="Search document file name..."
                  class="px-3 py-1.5 border border-slate-300 rounded-lg"
                />
                <select
                  [ngModel]="docCategoryFilter()"
                  (ngModelChange)="docCategoryFilter.set($event); docPage.set(1)"
                  class="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">All Categories</option>
                  <option value="LIVE_PHOTO">Live Photo</option>
                  <option value="JAN_AADHAAR">Jan Aadhaar</option>
                  <option value="MARKSHEET">Marksheet</option>
                  <option value="PAN">PAN</option>
                  <option value="AADHAAR">Aadhaar</option>
                  <option value="DL">Driving License</option>
                </select>
                <select
                  [ngModel]="docSortKey()"
                  (ngModelChange)="docSortKey.set($event)"
                  class="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="created_at">Sort: Newest</option>
                  <option value="file_name">Sort: File Name</option>
                  <option value="doc_category">Sort: Category</option>
                </select>
              </div>

              <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                @for (d of pagedDocuments().items; track d.storage_key || d.id) {
                  <div class="p-4 rounded-xl border-2 border-slate-200 bg-white flex flex-col justify-between gap-2">
                    <div>
                      <span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[11px] font-bold">{{ d.doc_category }}</span>
                      <div class="text-sm font-bold text-slate-900 mt-1 truncate">{{ d.file_name }}</div>
                      <div class="text-xs font-semibold" [class]="d.is_draft_pending ? 'text-amber-700' : 'text-emerald-700'">
                        {{ d.is_draft_pending ? 'Saved in Draft ✓' : 'Saved ✓' }}
                      </div>
                    </div>
                    <div class="flex items-center justify-between gap-2 pt-1">
                      <span class="text-[11px] text-slate-500">Presigned Vault File</span>
                      <div class="flex gap-1.5">
                        @if (d.presigned_url) {
                          <button
                            type="button"
                            (click)="openDocPopup(d)"
                            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold cursor-pointer"
                            title="Open Document Preview Popup"
                          >
                            <app-action-icon kind="view" tooltip="Open Document Popup" />
                            <span>Preview</span>
                          </button>
                        }
                        @if (d.doc_category !== 'LIVE_PHOTO') {
                          <button
                            type="button"
                            (click)="removeOtrDocument(d)"
                            [disabled]="currentCourseStreamApplication() || isDeletingOtrDocuments() || removingDocumentKey() === d.storage_key"
                            [title]="currentCourseStreamApplication() ? 'This submitted application is read-only' : 'Delete this OTR document'"
                            class="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {{ removingDocumentKey() === d.storage_key ? 'Deleting...' : 'Delete' }}
                          </button>
                        }
                      </div>
                    </div>
                  </div>
                } @empty {
                  <div class="col-span-full text-xs text-slate-500 p-6 border-2 border-dashed rounded-xl text-center">
                    No matching documents found.
                  </div>
                }
              </div>

              <app-pagination-bar
                [total]="pagedDocuments().total"
                [page]="pagedDocuments().page"
                [pageSize]="pagedDocuments().pageSize"
                [totalPages]="pagedDocuments().totalPages"
                (pageChange)="docPage.set($event)"
                (pageSizeChange)="docPageSize.set($event); docPage.set(1)"
              />
            </div>
          }

          <!-- STEP 6: CHECK & SUBMIT -->
          @if (activeTab() === 'preview') {
            <div class="space-y-5">
              <!-- Readiness Verification Checklist (All 5 Prior Steps Checked Before Submit) -->
              <div
                class="p-4 rounded-2xl border-2 space-y-3"
                [class]="isAllReadyToSubmit() ? 'bg-emerald-50 border-emerald-300' : 'bg-amber-50 border-amber-300'"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div class="text-sm font-extrabold" [class]="isAllReadyToSubmit() ? 'text-emerald-900' : 'text-amber-900'">
                      {{ isAllReadyToSubmit()
                        ? '✓ Student Preview Complete — Ready to Send for Human Review'
                        : 'Please Complete All Pending Steps Before Submitting' }}
                    </div>
                    <p class="text-xs text-slate-700 mt-0.5">
                      System checks every tab, attached OTR documents, and open form window before allowing submission.
                    </p>
                  </div>
                  <span
                    class="px-3 py-1 rounded-full text-xs font-extrabold uppercase"
                    [class]="isAllReadyToSubmit() ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'"
                  >
                    {{ isAllReadyToSubmit() ? 'All Checks Passed ✓' : 'Action Required' }}
                  </span>
                </div>

                <div class="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                  @for (chk of readinessChecklist(); track chk.tab) {
                    <div
                      class="p-3 rounded-xl border flex flex-col justify-between gap-2"
                      [class]="chk.complete ? 'bg-white border-emerald-300' : 'bg-white border-rose-300'"
                    >
                      <div class="flex items-start justify-between gap-1.5">
                        <span class="font-bold text-slate-900">{{ chk.label }}</span>
                        <span
                          class="px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0"
                          [class]="chk.complete ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'"
                        >
                          {{ chk.complete ? '✓ OK' : '✗ Missing' }}
                        </span>
                      </div>
                      <div class="text-[11px] text-slate-600 leading-snug">{{ chk.detail }}</div>
                      @if (!chk.complete) {
                        <button
                          type="button"
                          (click)="selectTab(chk.tab)"
                          class="w-full py-1 px-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Fix in Step &rarr;
                        </button>
                      }
                    </div>
                  }
                </div>
              </div>

              <!-- Consolidated Profile & Application Summary -->
              <div class="grid md:grid-cols-2 gap-4 text-sm bg-slate-50 p-5 rounded-2xl border-2 border-slate-200">
                <div><strong>Student Name:</strong> {{ form.full_name || 'Not entered' }}</div>
                <div><strong>Domicile Group:</strong> {{ form.domicile_type === 'RAJASTHAN' ? 'Rajasthan' : 'Out of Rajasthan' }}</div>
                <div><strong>Date of Birth:</strong> {{ form.dob || 'Not entered' }}</div>
                <div><strong>Gender:</strong> {{ selectedGenderLabel() }}</div>
                <div><strong>Address:</strong> {{ form.address_line1 || 'Not entered' }}, Pin: {{ form.pincode || '-' }}</div>
                <div><strong>Bank:</strong> {{ form.bank_name || 'Not entered' }} ({{ form.bank_ifsc || '-' }})</div>
                <div><strong>Course &amp; Stream:</strong> {{ selectedCourseLabel() }} / {{ selectedStreamLabel() }}</div>
                <div>
                  <strong>Subjects &amp; Fee:</strong> {{ selectedSubjectIds().length }} subject(s) &middot;
                  <span class="font-extrabold text-indigo-700">&#8377;{{ feeBreakdown()?.grand_total ?? 0 }}</span>
                  @if ((feeBreakdown()?.late_fee ?? 0) > 0) {
                    <span class="ml-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">
                      Includes &#8377;{{ feeBreakdown()?.late_fee }} Late Fee
                    </span>
                  }
                  @if (feeBreakdown()?.is_exempt) {
                    <span class="ml-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">FREE</span>
                  }
                </div>
              </div>

              <!-- Validate with AI Section (Local AI + Verification Rules) -->
              <div class="bg-white rounded-2xl border-2 border-indigo-300 p-4 space-y-3 shadow-xs">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 class="text-sm font-extrabold text-slate-900">Smart Pre-Submission AI Validation</h4>
                    <p class="text-xs text-slate-600">
                      Run an instant AI check across your OTR identity, domicile rules, address, bank details, and fee window before confirming consent.
                    </p>
                  </div>
                  @if (!currentCourseStreamApplication()) {
                    <button
                      type="button"
                      (click)="runPreviewValidateWithAi()"
                      [disabled]="previewAiBusy()"
                      class="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
                    >
                      {{ previewAiBusy() ? 'Validating with AI...' : '✨ Validate with AI' }}
                    </button>
                  }
                </div>

                @if (previewAiResult(); as aiRes) {
                  <div
                    class="p-4 rounded-xl border-2 space-y-3"
                    [class]="aiRes.status === 'PASS' ? 'bg-emerald-50/70 border-emerald-300' : 'bg-amber-50/80 border-amber-300'"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex items-center gap-2">
                        <span
                          class="px-2.5 py-1 rounded-full text-xs font-extrabold uppercase"
                          [class]="aiRes.status === 'PASS' ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'"
                        >
                          {{ aiRes.status === 'PASS' ? 'AI Validation: PASS ✓' : 'AI Validation: NEEDS ATTENTION' }}
                        </span>
                        <span class="text-xs text-slate-600 font-semibold">
                          Score: {{ aiRes.passed_checks ?? 0 }} / {{ aiRes.total_checks ?? 0 }} checks passed
                        </span>
                      </div>
                      <span class="text-[11px] text-slate-500 font-semibold">
                        Checked in {{ aiRes.latency_ms ?? 0 }} ms
                      </span>
                    </div>

                    @if (aiRes.ai_summary) {
                      <div class="p-3 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm text-slate-800 whitespace-pre-line">
                        {{ aiRes.ai_summary }}
                      </div>
                    }

                    @if (aiRes.checks?.length) {
                      <div class="grid sm:grid-cols-2 gap-2 text-xs">
                        @for (c of aiRes.checks; track c.code) {
                          <div
                            class="p-2.5 rounded-lg border bg-white flex items-start justify-between gap-2"
                            [class]="c.passed ? 'border-emerald-200' : 'border-rose-300'"
                          >
                            <div>
                              <div class="font-bold text-slate-900">{{ c.label }}</div>
                              <div class="text-[11px] text-slate-600">{{ c.detail }}</div>
                            </div>
                            <span
                              class="px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0"
                              [class]="c.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'"
                            >
                              {{ c.passed ? 'PASS' : 'FIX' }}
                            </span>
                          </div>
                        }
                      </div>
                    }

                    @if (aiRes.suggestions?.length) {
                      <div class="text-xs text-amber-950 bg-white/80 p-3 rounded-lg border border-amber-200 space-y-1">
                        <div class="font-extrabold">Recommended Corrections Before Submit:</div>
                        <ul class="list-disc pl-4 space-y-0.5">
                          @for (s of aiRes.suggestions; track s) {
                            <li>{{ s }}</li>
                          }
                        </ul>
                      </div>
                    }
                  </div>
                }
                @if (previewAiBusy()) {
                  <div role="status" aria-live="polite" class="rounded-xl border border-indigo-200 bg-indigo-50 p-3 space-y-2">
                    <div class="flex items-center gap-2 text-xs font-bold text-indigo-900">
                      <span class="h-4 w-4 rounded-full border-2 border-indigo-300 border-t-indigo-700 animate-spin"></span>
                      <span>AI validation is running</span>
                    </div>
                    <ol class="space-y-1 text-[11px] text-indigo-900">
                      @for (step of previewAiProgress(); track $index) {
                        <li class="flex items-start gap-1.5"><span class="font-extrabold">✓</span><span>{{ step.message }}</span></li>
                      } @empty {
                        <li>Connecting to the validation service...</li>
                      }
                    </ol>
                    <div class="h-1.5 rounded-full bg-indigo-100 overflow-hidden">
                      <div class="h-full w-1/3 rounded-full bg-indigo-600 animate-pulse"></div>
                    </div>
                  </div>
                }
              </div>

              <!-- Synced Documents Links (Opens in Popup Preview) -->
              <div class="bg-white rounded-2xl border-2 border-indigo-200 p-4 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 class="text-sm font-extrabold text-slate-900">
                      Attached OTR &amp; Application Documents ({{ allCombinedDocuments().length }})
                    </h4>
                    <p class="text-xs text-slate-600">Click any document link below to verify it in a preview popup before final submission.</p>
                  </div>
                  @if (!isOtrLocked()) {
                    <button
                      type="button"
                      (click)="syncDocumentsFromOtr()"
                      [disabled]="docsSyncing()"
                      class="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold cursor-pointer"
                    >
                      {{ docsSyncing() ? 'Syncing...' : '↻ Sync OTR Docs' }}
                    </button>
                  }
                </div>

                @if (allCombinedDocuments().length > 0) {
                  <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    @for (doc of allCombinedDocuments(); track doc.storage_key || doc.id) {
                      <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                        <div class="min-w-0">
                          <span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-extrabold">
                            {{ doc.doc_category }}
                          </span>
                          <div class="text-xs font-bold text-slate-900 truncate mt-1">{{ doc.file_name }}</div>
                          <div class="text-[11px] font-semibold" [class]="doc.is_draft_pending ? 'text-amber-700' : 'text-emerald-700'">
                            {{ doc.is_draft_pending ? 'Draft Synced ✓' : 'OTR Vault ✓' }}
                          </div>
                        </div>
                        @if (doc.presigned_url) {
                          <button
                            type="button"
                            (click)="openDocPopup(doc)"
                            class="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                          >
                            View Link
                          </button>
                        }
                      </div>
                    }
                  </div>
                } @else {
                  <div class="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 flex items-center justify-between gap-2">
                    <span>No documents synced yet. Upload or sync your photo/ID in Step 1 or Step 5.</span>
                    <button type="button" (click)="selectTab('documents')" class="px-3 py-1 rounded-lg bg-rose-600 text-white cursor-pointer">
                      Go to Step 5 &rarr;
                    </button>
                  </div>
                }
              </div>

              <!-- Student Consent / Declaration Checkbox (Triggers Basic Verification Check Prompt) -->
              @if (!currentCourseStreamApplication()) {
                <label
                  class="flex items-start gap-3 p-4 rounded-2xl border-2 cursor-pointer transition"
                  [class]="consentChecked() ? 'bg-emerald-50 border-emerald-500' : 'bg-indigo-50/50 border-indigo-300'"
                >
                  <input
                    type="checkbox"
                    [checked]="consentChecked()"
                    (click)="onConsentCheckboxClick($event)"
                    class="mt-0.5 h-5 w-5 accent-emerald-600 shrink-0 cursor-pointer"
                  />
                  <div class="text-xs sm:text-sm text-slate-900 space-y-1">
                    <div class="font-extrabold">
                      Student Consent &amp; Declaration — I checked my preview and submit this form for verification (आवेदन सत्यापन हेतु जमा करें) *
                    </div>
                    <p class="text-xs text-slate-700 leading-relaxed">
                      I confirm that my Personal, Domicile, Address, Bank, Course/Subject, Fee, and Document details are true. I understand this application will be locked after submission and reviewed by a human operator.
                    </p>
                  </div>
                </label>
              } @else {
                <div class="p-4 rounded-2xl border-2 border-emerald-300 bg-emerald-50 text-xs font-bold text-emerald-900">
                  Student Consent &amp; Declaration: {{ consentChecked() ? 'Confirmed and saved' : 'Recorded at submission' }}.
                </div>
              }

              @if (isOtrLocked() || currentCourseStreamApplication()) {
                <div class="p-3.5 rounded-xl bg-amber-50 border-2 border-amber-300 text-xs font-bold text-amber-950 space-y-1">
                  @if (isOtrLocked()) {
                    <div>
                      Application <span class="font-mono">{{ otrLockedAppNo() || 'submitted' }}</span> is read-only. You can update your OTR profile in OTR Details; the submitted application will keep its original details.
                    </div>
                  }
                  @if (currentCourseStreamApplication(); as lockedCurrentApp) {
                    <div>
                      This application (<span class="font-mono">{{ lockedCurrentApp.application_no }}</span> &mdash; {{ lockedCurrentApp.status }}) is read-only. To apply for a different course or stream, use Start New Application above.
                    </div>
                  }
                </div>
              }

              <div class="flex flex-wrap items-center gap-3">
                @if (!isOtrLocked()) {
                <button
                  type="button"
                  (click)="saveOtrMaster()"
                  [disabled]="busy() || isOtrLocked()"
                  class="px-6 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold cursor-pointer disabled:opacity-50"
                >
                  {{ isOtrLocked() ? '1. OTR Locked (Under Review)' : otrNumber() ? '1. Update Saved OTR Details (OTR अपडेट करें)' : '1. Save My Profile (OTR सेव करें)' }}
                </button>
                }
                @if (!currentCourseStreamApplication()) {
                <section class="w-full rounded-xl border-2 border-indigo-200 bg-indigo-50 p-3.5 space-y-2" aria-label="CAPTCHA security check">
                  <div class="flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2 text-xs font-extrabold text-indigo-950">
                      <svg aria-hidden="true" class="h-4 w-4 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="4" y="10" width="16" height="11" rx="2" />
                        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                      </svg>
                      CAPTCHA Security Check
                    </div>
                    <button type="button" (click)="refreshSubmissionCaptcha()" [disabled]="captchaLoading()" class="text-xs font-bold text-indigo-700 underline disabled:opacity-50">
                      {{ captchaLoading() ? 'Refreshing…' : 'Refresh code' }}
                    </button>
                  </div>
                  <div class="flex flex-wrap items-center gap-3">
                    <span class="rounded-lg border border-indigo-200 bg-white px-3 py-2 font-mono text-sm font-bold text-slate-900" aria-live="polite">
                      {{ submissionCaptcha()?.question || (captchaLoading() ? 'Loading security code…' : 'Security code unavailable') }}
                    </span>
                    <label class="sr-only" for="classic-application-captcha">CAPTCHA answer</label>
                    <input
                      id="classic-application-captcha"
                      inputmode="numeric"
                      autocomplete="off"
                      maxlength="3"
                      [ngModel]="captchaAnswer()"
                      (ngModelChange)="captchaAnswer.set($event)"
                      [disabled]="captchaLoading() || !submissionCaptcha()"
                      placeholder="Answer"
                      class="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <p class="text-[10px] text-slate-600">Solve the question to unlock final submission. The code expires after 5 minutes.</p>
                </section>
                <button
                  type="button"
                  (click)="openSubmitConfirmModal()"
                  [disabled]="busy() || !otrNumber() || !isAllReadyToSubmit() || !consentChecked() || previewAiResult()?.status !== 'PASS' || !submissionCaptcha() || !captchaAnswer().trim() || !!currentCourseStreamApplication()"
                  class="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-50"
                >
                  {{ !otrNumber() ? '2. Save OTR First to Submit' : currentCourseStreamApplication() ? '2. Already Submitted (Locked)' : '2. Submit Application Form for Verification (आवेदन सत्यापन हेतु जमा करें)' }}
                </button>
                } @else {
                  <span class="text-xs font-bold text-amber-800">This application is already submitted and locked.</span>
                }
                @if (isOtrLocked()) {
                  <span class="text-xs font-semibold text-slate-600">OTR is locked; this submission uses your saved profile for a different course or stream.</span>
                }
              </div>
            </div>
          }

          <!-- Easy Previous / Save Step / Save & Next Buttons at Bottom of Every Tab -->
          @if (!isOtrLocked() || isLockedApplicationTab(activeTab())) {
          <div class="pt-4 border-t border-slate-200 flex flex-wrap justify-between items-center gap-3">
            <button
              type="button"
              (click)="prevTab()"
              [disabled]="activeTab() === 'personal' || draftSaving()"
              class="px-4 py-2.5 rounded-xl border-2 border-slate-300 text-xs sm:text-sm font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
            >
              &larr; Previous Step
            </button>

            <div class="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                (click)="saveCurrentStepExplicitly()"
                [disabled]="draftSaving() || busy()"
                class="px-4 py-2.5 rounded-xl border-2 border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs sm:text-sm font-bold disabled:opacity-40 cursor-pointer"
              >
                {{ draftSaving() ? 'Saving...' : 'Save This Step (DB)' }}
              </button>
              <button
                type="button"
                (click)="nextTab()"
                [disabled]="activeTab() === 'preview' || draftSaving()"
                class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold disabled:opacity-40 cursor-pointer"
              >
                Save &amp; Next Step &rarr;
              </button>
            </div>
          </div>
          }
        </div>
        }
      </div>
      }

      <!-- Dedicated OTR Details View (Left Menu: OTR Details) -->
      @if (activeSection() === 'otr' || (activeSection() === 'apply-ai' && !otrNumber() && applyAiOtrSetupStarted())) {
        <div id="student-otr-profile-form" class="bg-white rounded-2xl border-2 border-indigo-200 p-6 shadow-sm space-y-6">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <div class="text-xs font-extrabold uppercase tracking-wider text-indigo-600">
                One-Time Registration (OTR) Master Profile
              </div>
              <h3 class="text-lg font-extrabold text-slate-900">
                OTR ID: <span class="font-mono text-indigo-700">{{ otrNumber() || 'Not Saved Yet' }}</span>
              </h3>
              <p class="text-xs text-slate-600 mt-0.5">
                {{ activeSection() === 'apply-ai' ? 'Use Jan Aadhaar verification or upload your identity document above, then review and edit your personal, address, bank, and photo details before saving.' : 'Sync from Jan Aadhaar / saved OTR or update your permanent Personal, Address &amp; Bank details here.' }}
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              @if (otrNumber()) {
                <button
                  type="button"
                  (click)="printOtrDetails()"
                  class="px-3.5 py-2 rounded-xl border-2 border-emerald-200 bg-white hover:bg-emerald-50 text-emerald-800 text-xs font-bold cursor-pointer"
                >
                  Print OTR Details
                </button>
                <button
                  type="button"
                  (click)="downloadOtrDetailsPdf()"
                  class="px-3.5 py-2 rounded-xl border-2 border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-800 text-xs font-bold cursor-pointer"
                >
                  Download OTR PDF
                </button>
                <button
                  type="button"
                  (click)="downloadOtrQrCard()"
                  class="px-3.5 py-2 rounded-xl border-2 border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-800 text-xs font-bold cursor-pointer"
                >
                  Download OTR QR Card
                </button>
              }
              @if (lockedApplications().length > 0) {
                <button
                  type="button"
                  (click)="startNewApplication()"
                  class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                >
                  Start New Application
                </button>
              }
              <button
                type="button"
                (click)="syncOtrPersonalDetails()"
                [disabled]="busy()"
                class="px-3.5 py-2 rounded-xl border-2 border-indigo-600 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                &#x21bb; Sync OTR Details
              </button>
              <button
                type="button"
                (click)="saveOtrMaster()"
                [disabled]="busy()"
                class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {{ otrNumber() ? 'Update OTR Details' : 'Save OTR Details' }}
              </button>
              @if (activeSection() !== 'apply-ai') {
                <button
                  type="button"
                  (click)="goToSection('form')"
                  class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  Go to Student's Applications &rarr;
                </button>
              }
            </div>
          </div>

          @if (otrNumber()) {
            <section class="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4">
              <h4 class="text-sm font-extrabold text-slate-900">Printable OTR Summary</h4>
              <dl class="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
                <div><dt class="font-bold text-slate-500">OTR Number</dt><dd class="font-mono font-bold text-indigo-800">{{ otrNumber() }}</dd></div>
                <div><dt class="font-bold text-slate-500">Student Name</dt><dd class="font-semibold">{{ form.full_name || '—' }}</dd></div>
                <div><dt class="font-bold text-slate-500">Date of Birth</dt><dd>{{ form.dob || '—' }}</dd></div>
                <div><dt class="font-bold text-slate-500">Domicile</dt><dd>{{ form.domicile_type || '—' }}</dd></div>
                <div><dt class="font-bold text-slate-500">Mobile</dt><dd>{{ form.mobile || '—' }}</dd></div>
                <div><dt class="font-bold text-slate-500">Address</dt><dd>{{ form.address_line1 }}{{ form.address_line2 ? ', ' + form.address_line2 : '' }}</dd></div>
              </dl>
              <p class="mt-3 text-[11px] text-slate-600">The downloadable OTR PDF includes a QR code containing only your OTR number.</p>
            </section>
          }

          @if (isOtrLocked()) {
            <div class="p-3.5 rounded-xl bg-amber-50 border-2 border-amber-300 text-xs font-bold text-amber-950">
              Application <span class="font-mono">{{ otrLockedAppNo() || 'submitted' }}</span> remains locked for review. Your OTR profile can still be updated; those changes will not alter the submitted application.
            </div>
          }

          <div class="grid md:grid-cols-3 gap-5">
            <div class="border-2 border-indigo-100 rounded-2xl p-4 bg-indigo-50/40 text-center space-y-3">
              <div class="text-xs font-extrabold text-slate-900">Saved Student Photo</div>
              @if (pendingPhotoDraft(); as draft) {
                <div class="p-3 rounded-2xl bg-white border-2 text-left space-y-2.5 shadow-sm"
                  [class]="draft.aiInspection.is_valid_profile_photo ? 'border-emerald-400' : 'border-amber-400'"
                >
                  <div class="flex items-center gap-3">
                    <img [src]="draft.previewObjectUrl" alt="Pending Photo Preview" class="w-20 h-20 object-cover rounded-xl border border-slate-300 shrink-0" />
                    <div class="min-w-0 space-y-1">
                      <span
                        class="inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase"
                        [class]="draft.aiInspection.is_valid_profile_photo ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'"
                      >
                        {{ draft.aiInspection.is_valid_profile_photo ? 'Valid Student Photo' : 'Not a Valid Portrait' }}
                      </span>
                      <div class="text-[11px] font-bold text-slate-800">
                        Detected: <span class="font-mono text-indigo-700">{{ draft.aiInspection.detected_subject }}</span>
                        ({{ (draft.aiInspection.confidence * 100) | number:'1.0-0' }}%)
                      </div>
                    </div>
                  </div>
                  <div class="p-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 space-y-1">
                    <div class="font-extrabold">What AI sees in this pic:</div>
                    <p class="leading-snug">{{ draft.aiInspection.whats_in_pic }}</p>
                  </div>
                  <div class="text-xs font-extrabold text-indigo-900">Is this your official student profile photo?</div>
                  <div class="flex flex-col gap-1.5">
                    <button
                      type="button"
                      (click)="confirmPendingPhoto()"
                      [disabled]="busy() || (draft.aiInspection.strict_block && !draft.aiInspection.is_valid_profile_photo)"
                      class="w-full px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      Yes, Use This Student Profile Photo &check;
                    </button>
                    <button
                      type="button"
                      (click)="cancelPendingPhoto()"
                      class="w-full px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
                    >
                      No, Choose Another Photo
                    </button>
                  </div>
                </div>
              } @else {
                @if (photoPreviewUrl()) {
                  <img
                    [src]="photoPreviewUrl()"
                    (click)="openPhotoPopup()"
                    alt="OTR Photo"
                    title="Click to preview photo in popup"
                    class="w-32 h-32 object-cover rounded-2xl border-2 border-indigo-400 mx-auto cursor-pointer hover:opacity-90"
                  />
                } @else {
                  <div class="w-32 h-32 rounded-2xl border-2 border-dashed border-slate-400 flex items-center justify-center text-xs text-slate-500 mx-auto bg-white">
                    No Photo Yet
                  </div>
                }
              }

              @if (photoProgress(); as pp) {
                <div class="p-3 rounded-xl bg-white border border-indigo-200 text-left space-y-2 shadow-xs">
                  <div class="flex items-center justify-between text-[11px] font-extrabold text-indigo-900">
                    <span>{{ pp.stepLabel }}</span>
                    <span class="font-mono text-indigo-700">{{ pp.percent }}% &middot; {{ pp.elapsedSec }}</span>
                  </div>
                  <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                    <div class="h-full bg-indigo-600 transition-all duration-200" [style.width.%]="pp.percent"></div>
                  </div>
                  <div class="space-y-1 text-[10px]">
                    @for (st of pp.steps; track st.key) {
                      <div class="flex items-center justify-between gap-2">
                        <span [class]="st.status === 'done' ? 'text-emerald-700 font-bold' : st.status === 'running' ? 'text-indigo-700 font-bold' : st.status === 'error' ? 'text-rose-700 font-bold' : 'text-slate-400'">
                          {{ st.status === 'done' ? '✓' : st.status === 'running' ? '⟳' : st.status === 'error' ? '✗' : '•' }} {{ st.label }}
                        </span>
                        @if (st.timeMs !== undefined) {
                          <span class="font-mono text-slate-500">{{ st.timeMs }} ms</span>
                        }
                      </div>
                    }
                  </div>
                </div>
              }

              <div class="text-[11px] font-bold text-indigo-900 bg-white px-2.5 py-1.5 rounded-lg border border-indigo-200">
                Allowed: JPG, JPEG, PNG, WEBP &middot; Max 2 MB &middot; Allowed once
              </div>
              @if (hasPhotoAlreadyUploaded()) {
                <div class="p-2 rounded-xl bg-emerald-50 border border-emerald-300 text-[11px] font-bold text-emerald-800">
                  ✓ Student Photo uploaded (Allowed once). Click photo above to view in popup.
                </div>
              }
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                capture="user"
                [disabled]="photoInspecting() || hasPhotoAlreadyUploaded()"
                (change)="onPhotoFileSelected($event)"
                class="text-xs w-full bg-white p-2 rounded-xl border border-slate-300 disabled:opacity-50"
              />
              <button
                type="button"
                (click)="captureSyntheticDemoPhoto()"
                [disabled]="photoInspecting() || hasPhotoAlreadyUploaded()"
                class="w-full px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Take Photo / Use Sample Photo
              </button>
            </div>

            <div class="md:col-span-2 grid sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label class="block font-bold text-slate-800 mb-1">Full Name *</label>
                <input [(ngModel)]="form.full_name" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Father's Name</label>
                <input [(ngModel)]="form.father_name" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Mother's Name</label>
                <input [(ngModel)]="form.mother_name" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Date of Birth *</label>
                <input type="date" [(ngModel)]="form.dob" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Gender * (Rajasthan Female ₹0 Fee)</label>
                <select [(ngModel)]="form.gender_id" (ngModelChange)="recalculateFee()" class="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  <option [ngValue]="null">-- Select Gender --</option>
                  @for (g of masters()?.genders ?? []; track g.id) {
                    <option [ngValue]="g.id">{{ g.label }}</option>
                  }
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Category</label>
                <select [(ngModel)]="form.category" class="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  <option value="">-- Select Category --</option>
                  <option value="GENERAL">GENERAL</option>
                  <option value="OBC">OBC</option>
                  <option value="SC">SC</option>
                  <option value="ST">ST</option>
                  <option value="EWS">EWS</option>
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Mobile</label>
                <input [(ngModel)]="form.mobile" maxlength="10" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">ID Number ({{ form.id_doc_type || 'ID' }})</label>
                <input [(ngModel)]="form.id_doc_number" [placeholder]="form.id_doc_number_masked || 'Enter ID'" class="w-full px-3 py-2 border border-slate-300 rounded-lg uppercase" />
              </div>
              <div class="sm:col-span-2">
                <label class="block font-bold text-slate-800 mb-1">Address Line 1 *</label>
                <input [(ngModel)]="form.address_line1" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">State *</label>
                <select [(ngModel)]="form.state_id" class="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                  <option [ngValue]="null">-- Select State --</option>
                  @for (s of masters()?.states ?? []; track s.id) {
                    <option [ngValue]="s.id">{{ s.name }} ({{ s.code }})</option>
                  }
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">District *</label>
                @if (isRajasthanStateSelected()) {
                  <select [(ngModel)]="form.district_id" class="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    <option [ngValue]="null">-- Choose Rajasthan District --</option>
                    @for (d of filteredRajasthanDistricts(); track d.id) {
                      <option [ngValue]="d.id">{{ d.name }}</option>
                    }
                  </select>
                } @else {
                  <input [(ngModel)]="form.district_name_other" placeholder="Type District" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                }
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Pincode *</label>
                <input [(ngModel)]="form.pincode" maxlength="6" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Account Holder</label>
                <input [(ngModel)]="form.bank_account_holder" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Bank IFSC</label>
                <input [(ngModel)]="form.bank_ifsc" maxlength="11" class="w-full px-3 py-2 border border-slate-300 rounded-lg uppercase" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Bank Name</label>
                <input [(ngModel)]="form.bank_name" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-bold text-slate-800 mb-1">Bank Account Number</label>
                <input [(ngModel)]="form.bank_account_number" [placeholder]="form.bank_account_masked || 'Account Number'" class="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
            </div>
          </div>

          <!-- Saved & Uploaded OTR Documents Section with Popup Viewer + Upload Progress -->
          <div class="border-2 border-indigo-100 rounded-2xl p-4 bg-slate-50 space-y-3 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 class="text-sm font-extrabold text-slate-900">Uploaded OTR Documents ({{ allCombinedDocuments().length }})</h4>
                <p class="text-slate-600">You can update OTR documents at any time. Submitted applications keep their original evidence and remain unchanged.</p>
                @if (isOtrLocked()) {
                  <p class="text-[11px] font-bold text-amber-800">Changes here apply to future applications; submitted applications retain their saved details and evidence.</p>
                }
                <p class="text-[11px] text-slate-500">The required profile photo cannot be deleted here.</p>
                <p class="text-[11px] font-bold text-indigo-800 mt-0.5">
                  Allowed: PDF, JPG, PNG, WEBP &middot; Max 5 MB per file &middot; Each document type allowed once
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  (click)="requestDeleteAllOtrDocuments()"
                  [disabled]="isDeletingOtrDocuments() || !deletableOtrDocuments().length"
                  title="Delete all removable OTR documents"
                  class="px-3 py-2 rounded-xl border border-rose-300 bg-rose-50 text-rose-700 font-bold hover:bg-rose-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Delete All Documents
                </button>
                <select [(ngModel)]="extraDocCategory" class="px-2.5 py-2 border border-slate-300 rounded-xl bg-white font-semibold">
                  <option value="MARKSHEET" [disabled]="hasDocCategory('MARKSHEET')">Previous Marksheet {{ hasDocCategory('MARKSHEET') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="MARKSHEET_10TH_ELIGIBILITY" [disabled]="hasDocCategory('MARKSHEET_10TH_ELIGIBILITY')">10th Eligibility Marksheet (8th/9th/10th Fail) {{ hasDocCategory('MARKSHEET_10TH_ELIGIBILITY') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="MARKSHEET_12TH_ELIGIBILITY" [disabled]="hasDocCategory('MARKSHEET_12TH_ELIGIBILITY')">12th Eligibility Marksheet (10th/11th/12th Fail) {{ hasDocCategory('MARKSHEET_12TH_ELIGIBILITY') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="MARKSHEET_DIPLOMA_ELIGIBILITY" [disabled]="hasDocCategory('MARKSHEET_DIPLOMA_ELIGIBILITY')">Diploma Eligibility Marksheet (10th/12th Pass) {{ hasDocCategory('MARKSHEET_DIPLOMA_ELIGIBILITY') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="TC_MIGRATION" [disabled]="hasDocCategory('TC_MIGRATION')">Transfer / Migration Certificate {{ hasDocCategory('TC_MIGRATION') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="JAN_AADHAAR" [disabled]="hasDocCategory('JAN_AADHAAR')">Jan Aadhaar {{ hasDocCategory('JAN_AADHAAR') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="AADHAAR" [disabled]="hasDocCategory('AADHAAR')">Aadhaar Card {{ hasDocCategory('AADHAAR') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="PAN" [disabled]="hasDocCategory('PAN')">PAN Card {{ hasDocCategory('PAN') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="DL" [disabled]="hasDocCategory('DL')">Driving License {{ hasDocCategory('DL') ? '(Uploaded ✓)' : '' }}</option>
                  <option value="CASTE_CERT" [disabled]="hasDocCategory('CASTE_CERT')">Caste Certificate {{ hasDocCategory('CASTE_CERT') ? '(Uploaded ✓)' : '' }}</option>
                </select>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                  [disabled]="hasDocCategory(extraDocCategory)"
                  (change)="uploadSupportingDoc($event, extraDocCategory, true)"
                  class="text-xs bg-white p-1.5 rounded-xl border border-slate-300 disabled:opacity-50"
                />
                <button type="button" (click)="syncDocumentsFromOtr()" [disabled]="docsSyncing()" class="px-3 py-2 rounded-xl bg-indigo-600 text-white font-bold cursor-pointer">
                  {{ docsSyncing() ? 'Syncing...' : '↻ Sync Docs' }}
                </button>
              </div>
            </div>
            @if (hasDocCategory(extraDocCategory)) {
              <div class="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-bold text-[11px]">
                {{ extraDocCategory }} is already uploaded (each document type is allowed once). Choose another type to upload.
              </div>
            }

            @if (docUploadProgress(); as dp) {
              <div class="p-3 rounded-xl bg-white border border-indigo-200 space-y-1.5">
                <div class="flex justify-between font-bold text-indigo-900">
                  <span>{{ dp.stepLabel }}</span>
                  <span class="font-mono">{{ dp.percent }}% &middot; {{ dp.elapsedSec }}</span>
                </div>
                <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div class="h-full bg-emerald-600 transition-all duration-200" [style.width.%]="dp.percent"></div>
                </div>
              </div>
            }

            <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              @for (doc of allCombinedDocuments(); track doc.storage_key || doc.id) {
                <div class="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-extrabold">{{ doc.doc_category }}</span>
                    <div class="font-bold text-slate-900 truncate mt-1">{{ doc.file_name }}</div>
                    <div class="text-[11px] text-emerald-700 font-semibold">
                      {{ doc.is_draft_pending ? 'Draft Synced ✓' : 'OTR Vault ✓' }}
                      @if (doc.file_size_bytes) {
                        <span class="text-slate-500 font-normal"> &middot; {{ formatBytes(doc.file_size_bytes) }}</span>
                      }
                    </div>
                  </div>
                  <div class="flex shrink-0 flex-col gap-1">
                    @if (doc.presigned_url) {
                      <button
                        type="button"
                        (click)="openDocPopup(doc)"
                        class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer"
                      >
                        View
                      </button>
                    }
                    @if (doc.doc_category !== 'LIVE_PHOTO') {
                      <button
                        type="button"
                        (click)="removeOtrDocument(doc, true)"
                        [disabled]="isDeletingOtrDocuments() || removingDocumentKey() === doc.storage_key"
                        title="Delete this OTR document"
                        class="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer disabled:opacity-50"
                      >
                        {{ removingDocumentKey() === doc.storage_key ? 'Deleting...' : 'Delete' }}
                      </button>
                    }
                  </div>
                </div>
              } @empty {
                <div class="col-span-full text-center text-slate-500 p-4 border-2 border-dashed rounded-xl bg-white">
                  No documents uploaded yet. Upload your photo or ID above.
                </div>
              }
            </div>
          </div>
        </div>
      }
          </div>
        </div>
      }

      <!-- Student Drafts and Submitted Applications -->
      @if (activeSection() === 'applications') {
      <div class="bg-white rounded-2xl border-2 border-slate-200 p-5 shadow-sm space-y-3">
        <div class="flex flex-wrap justify-between items-center gap-3">
          <div class="flex items-center gap-3">
            <div>
              <h3 class="text-base font-extrabold text-slate-900">My Forms &amp; Applications</h3>
              <p class="text-xs text-slate-600">View saved drafts, incomplete forms, and all submitted applications and their status.</p>
            </div>
            <button
              type="button"
              (click)="goToSection('form')"
              class="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold cursor-pointer"
            >
              &larr; Back to Student's Applications
            </button>
            @if (lockedApplications().length > 0) {
              <button
                type="button"
                (click)="startNewApplication()"
                class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
              >
                Start New Application
              </button>
            }
          </div>
          <div class="flex flex-wrap gap-2 text-xs">
            <input
              [ngModel]="appSearch()"
              (ngModelChange)="appSearch.set($event); appPage.set(1)"
              placeholder="Search Form No / Class / ENR..."
              class="px-3 py-1.5 border border-slate-300 rounded-lg"
            />
            <select
              [ngModel]="appStatusFilter()"
              (ngModelChange)="appStatusFilter.set($event); appPage.set(1)"
              class="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">All Statuses</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="DRAFT">Draft</option>
              <option value="UNDER_REVIEW">Under Review</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
            <select
              [ngModel]="appStreamFilter()"
              (ngModelChange)="appStreamFilter.set($event); appPage.set(1)"
              class="px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">All Streams</option>
              @for (st of masters()?.streams ?? []; track st.id) {
                <option [value]="st.code">{{ st.code }}</option>
              }
            </select>
            <button
              type="button"
              (click)="appSearch.set(''); appStatusFilter.set(''); appStreamFilter.set(''); appPage.set(1)"
              class="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold cursor-pointer"
            >
              Reset
            </button>
            <button
              type="button"
              (click)="exportMyAppsCsv()"
              class="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer"
            >
              Export CSV
            </button>
          </div>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs sm:text-sm">
            <thead class="bg-slate-100 text-slate-700 uppercase text-xs">
              <tr>
                <th class="p-3">
                  Form No / Draft
                </th>
                <th (click)="toggleAppSort('course_name')" class="p-3 cursor-pointer hover:text-indigo-700 select-none">
                  Class / Stream {{ appSortIcon('course_name') }}
                </th>
                <th (click)="toggleAppSort('total_fee')" class="p-3 cursor-pointer hover:text-indigo-700 select-none">
                  Fee {{ appSortIcon('total_fee') }}
                </th>
                <th (click)="toggleAppSort('status')" class="p-3 cursor-pointer hover:text-indigo-700 select-none">
                  Status {{ appSortIcon('status') }}
                </th>
                <th class="p-3">Enrollment No</th>
                <th class="p-3">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
              @for (app of pagedApplications().items; track app.id) {
                <tr>
                  <td class="p-3 font-mono font-bold">
                    @if (app.is_step_draft) {
                      <span class="text-indigo-700">Saved Draft</span>
                    } @else {
                      <button
                        type="button"
                        (click)="openApplicationPreview(app)"
                        class="text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer"
                        [attr.aria-label]="'Preview application ' + app.application_no"
                      >
                        {{ app.application_no }}
                      </button>
                    }
                  </td>
                  <td class="p-3">{{ app.course_name }} ({{ app.stream_code }})</td>
                  <td class="p-3">{{ app.is_step_draft || app.total_fee == null ? '—' : '₹' + app.total_fee }}</td>
                  <td class="p-3">
                    <span
                      class="px-2.5 py-1 rounded-full font-bold text-xs"
                      [class]="app.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : app.status === 'REJECTED' ? 'bg-rose-100 text-rose-800' : app.status === 'IN_PROGRESS' ? 'bg-indigo-100 text-indigo-800' : app.status === 'DRAFT' ? 'bg-slate-100 text-slate-800' : 'bg-amber-100 text-amber-800'"
                    >
                      {{ app.is_step_draft ? 'IN PROGRESS · ' + app.completion_percent + '%' : app.status }}
                    </span>
                  </td>
                  <td class="p-3 font-mono font-bold text-indigo-700">{{ app.is_step_draft ? 'Not submitted' : app.enrollment_no || 'Waiting for Approval' }}</td>
                  <td class="p-3">
                    @if (app.is_step_draft) {
                      <button type="button" (click)="resumeInProgressDraft()" class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer">
                        Continue ({{ app.completion_percent }}%)
                      </button>
                    } @else {
                      <div class="flex items-center gap-1">
                        <app-action-icon kind="download" tooltip="Download Application Form PDF" (pressed)="downloadApplicationForm(app.id, app.application_no)" />
                        <app-action-icon kind="download" tooltip="Download Enrollment Receipt PDF" (pressed)="downloadReceipt(app.id, app.application_no)" />
                      </div>
                    }
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="6" class="p-4 text-center text-slate-400">No forms match these filters. Start an application to save a draft here.</td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        <app-pagination-bar
          [total]="pagedApplications().total"
          [page]="pagedApplications().page"
          [pageSize]="pagedApplications().pageSize"
          [totalPages]="pagedApplications().totalPages"
          (pageChange)="appPage.set($event)"
          (pageSizeChange)="appPageSize.set($event); appPage.set(1)"
        />
      </div>
      }

      <!-- Conversational Student Admission Chat Assistant -->
      @if (activeSection() === 'ai-helper' && auth.hasPermission('rag:query')) {
        <div class="bg-white rounded-2xl border-2 border-indigo-200 shadow-sm overflow-hidden flex flex-col max-h-[82dvh]">
          <!-- Chat Header -->
          <div class="px-5 py-3.5 bg-gradient-to-r from-indigo-700 to-slate-900 text-white flex flex-wrap justify-between items-center gap-3">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 rounded-full bg-amber-400 text-slate-950 font-extrabold flex items-center justify-center text-sm shadow">
                AI
              </div>
              <div>
                <h3 class="text-sm sm:text-base font-extrabold leading-tight">
                  Student Admission Chat Support (प्रवेश सहायता चैट)
                </h3>
                <p class="text-[11px] text-indigo-100">
                  Ask in simple words about your profile, address, forms, fees, or type your DOB to check open courses.
                </p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                (click)="goToSection('form')"
                class="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer"
              >
                &larr; Back to Form
              </button>
              <button
                type="button"
                (click)="resetStudentChat()"
                class="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer"
              >
                Clear Chat
              </button>
              <select [(ngModel)]="ragTier" title="Assistant Speed" class="px-2.5 py-1.5 rounded-lg bg-slate-800 text-white border border-slate-600 font-semibold">
                <option value="AUTO">Auto Smart Assistant</option>
                <option value="SLM">Fast Assistant</option>
                <option value="LLM">Detailed Assistant</option>
              </select>
            </div>
          </div>

          <!-- Quick DOB Course Eligibility Bar -->
          <div class="px-5 py-2.5 bg-indigo-50/70 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-bold text-indigo-900">Quick DOB Course Finder:</span>
              <input
                type="date"
                [(ngModel)]="chatDobInput"
                class="px-2.5 py-1 border border-indigo-200 rounded-lg bg-white font-semibold"
              />
              <button
                type="button"
                (click)="checkOpenCoursesByDob()"
                [disabled]="ragBusy()"
                class="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                Check Open Courses for My DOB
              </button>
            </div>
            <div class="text-[11px] text-slate-600">
              Your account info is private &amp; protected.
            </div>
          </div>

          <!-- Chat History Scroll Area -->
          <div id="student-chat-scroll" class="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50 space-y-4 min-h-[280px]">
            @for (msg of chatMessages(); track msg.id) {
              @if (msg.role === 'user') {
                <div class="flex justify-end">
                  <div class="max-w-[85%] sm:max-w-[70%] bg-indigo-600 text-white px-4 py-2.5 rounded-2xl rounded-br-sm shadow-xs text-xs sm:text-sm leading-relaxed">
                    <div class="font-semibold">{{ msg.content }}</div>
                    <div class="text-[10px] text-indigo-200 text-right mt-1">{{ msg.time }}</div>
                  </div>
                </div>
              } @else {
                <div class="flex items-start gap-2.5">
                  <div class="w-7 h-7 rounded-full bg-indigo-100 text-indigo-700 font-extrabold flex items-center justify-center text-[11px] shrink-0 mt-0.5">
                    AI
                  </div>
                  <div class="max-w-[90%] sm:max-w-[78%] bg-white border border-slate-200 px-4 py-3 rounded-2xl rounded-bl-sm shadow-xs space-y-2.5">
                    <div class="text-xs sm:text-sm text-slate-800 leading-relaxed space-y-1" [innerHTML]="formatChatMessage(msg.content)"></div>

                    @if (msg.quick_replies?.length) {
                      <div class="flex flex-wrap gap-1.5 pt-1">
                        @for (qr of msg.quick_replies; track qr) {
                          <button
                            type="button"
                            (click)="sendChatPrompt(qr)"
                            [disabled]="ragBusy()"
                            class="px-2.5 py-1 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold border border-indigo-200 cursor-pointer disabled:opacity-50"
                          >
                            {{ qr }}
                          </button>
                        }
                      </div>
                    }

                    @if (msg.meta) {
                      <details class="pt-1 border-t border-slate-100 text-[11px] text-slate-500">
                        <summary class="cursor-pointer font-semibold hover:text-slate-700">Technical Details ({{ msg.meta.latency_ms }} ms)</summary>
                        <div class="mt-1.5 space-y-1">
                          <div>Model: {{ msg.meta.model_used }} · Intent: {{ msg.meta.intent }}</div>
                          @if (msg.meta.citations?.length) {
                            <div class="space-y-1">
                              @for (c of msg.meta.citations; track c.chunk_id) {
                                <div class="p-1.5 rounded bg-slate-50 border flex justify-between gap-2">
                                  <span>[{{ c.source_type }}] {{ c.title }}</span>
                                  <span class="font-mono">{{ c.score }}</span>
                                </div>
                              }
                            </div>
                          }
                        </div>
                      </details>
                    }
                    <div class="text-[10px] text-slate-400">{{ msg.time }}</div>
                  </div>
                </div>
              }
            }

            @if (ragBusy()) {
              <div class="flex items-center gap-2.5">
                <div class="w-7 h-7 rounded-full bg-indigo-100 text-indigo-700 font-extrabold flex items-center justify-center text-[11px]">AI</div>
                <div class="bg-white border border-slate-200 px-4 py-2.5 rounded-2xl text-xs text-slate-500 font-semibold animate-pulse">
                  Checking your account &amp; admission details...
                </div>
              </div>
            }
          </div>

          <!-- Starter Suggestions & Message Input -->
          <div class="p-3.5 bg-white border-t border-slate-200 space-y-2.5">
            <div class="flex flex-wrap gap-1.5 text-[11px]">
              @for (q of ragQuickQuestions; track q) {
                <button
                  type="button"
                  (click)="sendChatPrompt(q)"
                  [disabled]="ragBusy()"
                  class="px-3 py-1 rounded-full bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 font-semibold border border-slate-200 cursor-pointer disabled:opacity-50"
                >
                  {{ q }}
                </button>
              }
            </div>
            <div class="flex gap-2">
              <input
                [(ngModel)]="ragQuery"
                (keyup.enter)="askStudentRag()"
                placeholder="Type your question here... (e.g. 'What is my address?' or 'My DOB is 15/06/2009, open courses for me?')"
                class="flex-1 min-w-[200px] px-4 py-2.5 border-2 border-slate-300 focus:border-indigo-500 outline-none rounded-xl text-xs sm:text-sm"
              />
              <button
                type="button"
                (click)="askStudentRag()"
                [disabled]="ragBusy() || !ragQuery.trim()"
                class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50 shrink-0"
              >
                Send
              </button>
            </div>
          </div>
        </div>
      }

      <!-- APPLY WITH AI: OTR-ONLY CONVERSATIONAL COURSE APPLICATION & VALIDATION FLOW -->
      @if (activeSection() === 'apply-ai' && otrNumber()) {
          @if (currentCourseStreamApplication(); as lockedApplication) {
            <section class="bg-white rounded-2xl border-2 border-amber-300 p-5 shadow-sm space-y-4">
              <div>
                <h3 class="text-lg font-extrabold text-slate-900">Application Submitted — Locked for Review</h3>
                <p class="text-sm text-slate-600">
                  Application {{ lockedApplication.application_no }} is {{ lockedApplication.status }}. This form can no longer be edited.
                </p>
              </div>
              <button
                type="button"
                (click)="downloadApplicationForm(lockedApplication.id, lockedApplication.application_no)"
                class="rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-800"
              >
                Download Application PDF
              </button>
              <button
                type="button"
                (click)="startNewApplication()"
                class="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700"
              >
                Start New Application
              </button>
            </section>
          } @else {
          @if (isOtrLocked()) {
            <section class="bg-white rounded-2xl border-2 border-amber-300 p-5 shadow-sm space-y-4">
              <div>
                <h3 class="text-lg font-extrabold text-slate-900">Submitted applications stay read-only</h3>
                <p class="text-sm text-slate-600">Your OTR profile and submitted applications cannot be changed. You may still apply to another open course and stream below.</p>
              </div>
              @for (app of lockedApplications(); track app.id) {
                <div class="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border bg-slate-50">
                  <div class="text-sm">
                    <div class="font-bold">{{ app.application_no }} · {{ app.course_name }} ({{ app.stream_code }})</div>
                    <div class="text-xs text-slate-600">Status: {{ app.status }} · Enrollment: {{ app.enrollment_no || 'Waiting for Approval' }}</div>
                  </div>
                  <div class="flex gap-2">
                    <button type="button" (click)="openApplicationPreview(app)" class="px-3 py-2 rounded-lg border bg-white text-xs font-bold cursor-pointer">Preview</button>
                    <button type="button" (click)="downloadApplicationForm(app.id, app.application_no)" class="px-3 py-2 rounded-lg border bg-white text-xs font-bold cursor-pointer">Application PDF</button>
                    <button type="button" (click)="downloadReceipt(app.id, app.application_no)" class="px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer">Receipt PDF</button>
                  </div>
                </div>
              } @empty {
                <p class="text-sm text-slate-600">View submitted forms from My Submitted Forms.</p>
              }
              @if (lockedApplications().length > 0) {
                <button
                  type="button"
                  (click)="startNewApplication()"
                  class="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700"
                >
                  Start New Application
                </button>
              }
              <button type="button" (click)="goToSection('applications')" class="text-indigo-700 text-sm font-bold hover:underline">Open My Submitted Forms</button>
            </section>
          }
          <div
            id="apply-ai-chat-form-workspace"
            class="student-split-layout grid grid-cols-1 gap-5 items-start"
            [class.student-split-active]="true"
            [style.--split-left]="applyAiSplit() + '%'"
          >
            <!-- LEFT (7 cols): Interactive AI Counselor Chat + Course Suggestions -->
            <div [ngClass]="'order-2 lg:order-1'" class="bg-white rounded-2xl border-2 border-indigo-200 shadow-sm overflow-hidden flex flex-col max-h-[82dvh]">
              <div class="px-5 py-3.5 bg-gradient-to-r from-indigo-700 to-slate-900 text-white flex flex-wrap justify-between items-center gap-2">
                <div>
                  <div class="text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
                    Apply with AI · OTR {{ otrNumber() }}
                  </div>
                  <h3 class="text-sm sm:text-base font-extrabold">
                    Interactive Course Application &amp; Rule Validation Chat
                  </h3>
                </div>
                <div class="flex gap-2 text-xs">
                  <label class="hidden sm:flex items-center gap-2 text-[10px] font-bold text-indigo-100">
                    Split
                    <input
                      type="range"
                      min="30"
                      max="70"
                      step="1"
                      [ngModel]="applyAiSplit()"
                      (ngModelChange)="setApplyAiSplit($event)"
                      aria-label="Adjust chat and application form panel sizes"
                      class="w-20 accent-amber-400"
                    />
                  </label>
                  <button
                    type="button"
                    (click)="showAdmissionFlowModal.set(true)"
                    class="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer"
                  >
                    Student Guide / विद्यार्थी मार्गदर्शिका
                  </button>
                  <button
                    type="button"
                    (click)="openInClassicFormFromAi()"
                    class="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer"
                  >
                    Continue in Classic Form &rarr;
                  </button>
                  <button
                    type="button"
                    (click)="initApplyWithAiFlow(true)"
                    class="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>
              </div>

              <!-- Quick Suggested Courses Bar -->
              @if (applyAiSuggestedCourses().length) {
                <div class="px-4 py-2.5 bg-indigo-50/70 border-b border-indigo-100 flex flex-wrap items-center gap-2 text-xs">
                  <span class="font-bold text-indigo-900">Available for You:</span>
                  @for (sc of applyAiSuggestedCourses(); track sc.course_id) {
                    @if (sc.open_streams?.length) {
                      <button
                        type="button"
                        (click)="applyAiPickCourse(sc)"
                        [disabled]="!!currentCourseStreamApplication()"
                        [class]="selectedCourseId === sc.course_id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-100'"
                        class="px-2.5 py-1 rounded-full font-bold border cursor-pointer transition disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {{ sc.course_code }} ({{ sc.eligible_by_age ? 'Eligible' : 'Age ' + sc.min_age + '+' }})
                      </button>
                    }
                  }
                </div>
              }

              <!-- Chat Bubbles -->
              <div id="apply-ai-chat-scroll" class="flex-1 overflow-y-auto p-4 bg-slate-50 space-y-3.5 min-h-[280px]">
                @for (m of applyAiMessages(); track m.id) {
                  @if (m.role === 'user') {
                    <div class="flex justify-end">
                      <div class="max-w-[85%] bg-indigo-600 text-white px-4 py-2 rounded-2xl rounded-br-sm text-xs sm:text-sm font-semibold">
                        {{ m.content }}
                      </div>
                    </div>
                  } @else {
                    <div class="flex items-start gap-2.5">
                      <div class="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 font-extrabold flex items-center justify-center text-[11px] shrink-0 mt-0.5">AI</div>
                      <div class="max-w-[92%] bg-white border border-slate-200 px-4 py-3 rounded-2xl rounded-bl-sm shadow-xs space-y-2">
                        <div class="text-xs sm:text-sm text-slate-800 leading-relaxed space-y-1" [innerHTML]="formatChatMessage(m.content)"></div>
                        @if (m.quick_replies?.length) {
                          <div class="flex flex-wrap gap-1.5 pt-1">
                            @for (qr of m.quick_replies; track qr) {
                              <button
                                type="button"
                                (click)="sendApplyAiMessage(qr)"
                                [disabled]="applyAiBusy() || !!currentCourseStreamApplication()"
                                class="px-2.5 py-1 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold border border-indigo-200 cursor-pointer disabled:opacity-50"
                              >
                                {{ qr }}
                              </button>
                            }
                          </div>
                        }
                      </div>
                    </div>
                    }
                  }

                @if (applyAiBusy()) {
                  <div class="flex items-center gap-2 text-xs text-slate-500 font-semibold animate-pulse">
                    <span>AI is validating rules, schedules, and fee calculations...</span>
                  </div>
                }
              </div>

              <!-- Chat Input -->
              <div class="p-3 bg-white border-t border-slate-200 space-y-2">
                <div class="flex flex-wrap gap-2">
                  <select
                    [(ngModel)]="applyAiChatDocCategory"
                    aria-label="Supporting document type"
                    [disabled]="!!currentCourseStreamApplication()"
                    class="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[11px]"
                  >
                    @for (requirement of applyAiDocumentRequirements(); track requirement.id) {
                      <option [value]="requirement.doc_category" [disabled]="hasApplyAiRequiredDocument(requirement)">
                        {{ requirement.doc_label }}{{ requirement.is_mandatory ? ' · Required' : ' · Optional' }}
                      </option>
                    }
                    <option value="MARKSHEET" [disabled]="hasDocCategory('MARKSHEET')">Previous Marksheet</option>
                    <option value="CASTE_CERT" [disabled]="hasDocCategory('CASTE_CERT')">Caste Certificate</option>
                    <option value="JAN_AADHAAR" [disabled]="hasDocCategory('JAN_AADHAAR')">Jan Aadhaar</option>
                    <option value="AADHAAR" [disabled]="hasDocCategory('AADHAAR')">Aadhaar Card</option>
                    <option value="PAN" [disabled]="hasDocCategory('PAN')">PAN Card</option>
                    <option value="DL" [disabled]="hasDocCategory('DL')">Driving License</option>
                    <option value="ID_CARD" [disabled]="hasDocCategory('ID_CARD')">Other ID Card</option>
                  </select>
                  <label class="cursor-pointer rounded-lg bg-emerald-600 px-3 py-2 text-[11px] font-bold text-white hover:bg-emerald-700"                   [class.opacity-50]="docUploadProgress()?.active || hasApplyAiChatDocCategory() || !!currentCourseStreamApplication()">
                    {{ docUploadProgress()?.active ? 'Uploading…' : '📎 Attach document' }}
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                      [disabled]="docUploadProgress()?.active || hasApplyAiChatDocCategory() || !!currentCourseStreamApplication()"
                      (change)="uploadApplyAiChatDocument($event)"
                      class="sr-only"
                    />
                  </label>
                </div>
                <p class="text-[10px] text-slate-500">PDF, JPG, PNG, or WEBP · max 5 MB · uploaded files are saved in your OTR vault for reuse.</p>
                <button
                  type="button"
                  (click)="askApplyAiRequiredDocuments()"
                  [disabled]="applyAiBusy() || !!currentCourseStreamApplication()"
                  class="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100 disabled:opacity-50"
                >
                  Ask AI about required documents &amp; upload
                </button>
                <div class="flex gap-2">
                  <input
                    [(ngModel)]="applyAiInput"
                    (keyup.enter)="sendApplyAiMessage()"
                    [disabled]="!!currentCourseStreamApplication()"
                    placeholder="Type e.g. 'Select SRSEC-12', 'Stream ODE-1', 'Select all subjects', or ask any rule question..."
                    class="flex-1 min-w-[180px] px-3.5 py-2 border-2 border-slate-300 focus:border-indigo-500 outline-none rounded-xl text-xs sm:text-sm"
                  />
                  <button
                    type="button"
                    (click)="sendApplyAiMessage()"
                    [disabled]="applyAiBusy() || !applyAiInput.trim() || !!currentCourseStreamApplication()"
                    class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    Send
                  </button>
                </div>
                <p class="text-[10px] text-slate-500">
                  This chat selects courses and subjects. Use Review / Edit OTR for Jan Aadhaar and OTP; select a document type and attach a file to upload it.
                </p>
              </div>
            </div>

            <div
              class="student-split-handle order-3 lg:order-2"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize chat and application form panels"
              aria-valuemin="30"
              aria-valuemax="70"
              [attr.aria-valuenow]="applyAiSplit()"
              tabindex="0"
              (pointerdown)="startApplyAiSplitDrag($event)"
              (pointermove)="moveApplyAiSplitDrag($event)"
              (pointerup)="endApplyAiSplitDrag($event)"
              (pointercancel)="endApplyAiSplitDrag($event)"
              (keydown)="adjustApplyAiSplitByKeyboard($event)"
            ></div>

            <!-- RIGHT (5 cols): Live Synced Course Form, Validation Checklist & Submit -->
            <div [ngClass]="'order-1 lg:order-3'" class="bg-white rounded-2xl border-2 border-slate-200 p-5 shadow-sm space-y-4">
              <div class="flex items-center justify-between border-b pb-2.5">
                <div>
                  <span class="text-[10px] font-extrabold uppercase text-emerald-700">Simple 3-step application</span>
                  <h4 class="font-extrabold text-slate-900 text-sm">Choose course, stream &amp; subjects</h4>
                </div>
                <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                  {{ allCombinedDocuments().length }} Doc(s) Reused
                </span>
              </div>
              <p class="text-xs text-slate-600">Your saved OTR details and documents are reused. Choose an open course, select its open stream, then choose your subjects.</p>
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3">
                <span class="text-[11px] text-indigo-950">{{ isOtrLocked() ? 'You can update OTR Details at any time; submitted applications keep their original profile snapshot.' : 'OTR profile is editable until you submit an application for review.' }}</span>
                <button type="button" (click)="goToSection('otr')" class="px-3 py-1.5 rounded-lg border border-indigo-200 bg-white text-indigo-800 text-[11px] font-bold cursor-pointer">
                  Review / Edit OTR
                </button>
              </div>

              <div class="grid sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label class="block font-bold text-slate-700 mb-1">1. Course / Class</label>
                  <select
                    [(ngModel)]="selectedCourseId"
                    (ngModelChange)="onApplyAiCourseSelect()"
                    [disabled]="!openApplyAiCourses().length || !!currentCourseStreamApplication()"
                    class="w-full px-3 py-2 border rounded-lg bg-white font-semibold disabled:bg-slate-100"
                  >
                    <option [ngValue]="null">Select an open course</option>
                    @for (c of openApplyAiCourses(); track c.id) {
                      <option [ngValue]="c.id">{{ c.code }} — {{ c.name }}</option>
                    }
                  </select>
                </div>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">2. Open Admission Stream</label>
                  <select
                    [(ngModel)]="selectedStreamId"
                    (ngModelChange)="onApplyAiStreamSelect()"
                    [disabled]="!openApplyAiStreams().length || !!currentCourseStreamApplication()"
                    class="w-full px-3 py-2 border rounded-lg bg-white font-semibold disabled:bg-slate-100"
                  >
                    @for (s of openApplyAiStreams(); track s.id) {
                      <option [ngValue]="s.id">{{ s.label }}</option>
                    } @empty {
                      <option [ngValue]="null">No open streams for this course</option>
                    }
                  </select>
                </div>
              </div>

              @if (!openApplyAiCourses().length) {
                <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  No age-eligible courses have an open application window right now. You can still ask the assistant about future dates.
                </div>
              }

              <div class="space-y-1.5 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="font-bold text-slate-700">3. Subjects ({{ selectedSubjectIds().length }} selected)</div>
                  <div class="flex gap-2">
                    <button type="button" (click)="selectAllApplyAiSubjects()" [disabled]="!courseSubjects().length || !!currentCourseStreamApplication()" class="text-indigo-700 hover:underline font-bold disabled:opacity-40">Select all</button>
                    <button type="button" (click)="clearApplyAiSubjects()" [disabled]="!selectedSubjectIds().length || !!currentCourseStreamApplication()" class="text-slate-600 hover:underline font-bold disabled:opacity-40">Clear</button>
                  </div>
                </div>
                <div class="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  @for (sub of courseSubjects(); track sub.id) {
                    <label class="flex items-center justify-between gap-2 p-2 rounded-lg border cursor-pointer hover:bg-slate-50" [class.bg-indigo-50]="selectedSubjectIds().includes(sub.id)" [class.border-indigo-300]="selectedSubjectIds().includes(sub.id)">
                      <span class="flex items-center gap-2 font-semibold">
                        <input
                          type="checkbox"
                          [checked]="selectedSubjectIds().includes(sub.id)"
                          (change)="onApplyAiToggleSubject(sub.id)"
                          [disabled]="!!currentCourseStreamApplication()"
                          class="w-4 h-4"
                        />
                        {{ sub.code }} — {{ sub.name }}
                      </span>
                      <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">{{ sub.subject_type }}</span>
                    </label>
                  }
                </div>
              </div>

              <section id="apply-ai-documents" class="rounded-xl border-2 border-indigo-200 bg-indigo-50/60 p-3 space-y-3">
                <div>
                  <h5 class="text-xs font-extrabold text-indigo-950">Documents &amp; Upload</h5>
                  <p class="text-[11px] text-slate-700">Existing OTR documents are reused. Upload mandatory documents; optional documents may be skipped. Supported files are PDF, JPG, PNG, or WEBP (max 5 MB).</p>
                </div>

                @if (applyAiDocumentRequirements().length) {
                  <div class="space-y-2">
                    @for (requirement of applyAiDocumentRequirements(); track requirement.id) {
                      <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-white p-2.5">
                        <div class="min-w-0">
                          <div class="text-xs font-bold text-slate-900">{{ requirement.doc_label }}</div>
                          <div class="text-[10px] text-slate-600">
                            {{ requirement.doc_category }} · {{ requirement.is_mandatory ? 'Required' : 'Optional' }} · {{ requirement.allowed_formats }} · max {{ requirement.max_size_mb }} MB
                          </div>
                          @if (requirement.eligibility_rule_text) {
                            <div class="text-[10px] text-slate-500">{{ requirement.eligibility_rule_text }}</div>
                          }
                        </div>
                        @if (hasApplyAiRequiredDocument(requirement)) {
                          <span class="rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-extrabold text-emerald-800">Uploaded / reused ✓</span>
                        } @else if (!requirement.is_mandatory && isApplyAiDocumentSkipped(requirement)) {
                          <div class="flex items-center gap-2">
                            <span class="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-extrabold text-slate-600">Skipped · Optional</span>
                            <button type="button" (click)="skipApplyAiDocument(requirement, false)" [disabled]="!!currentCourseStreamApplication()" class="text-[10px] font-bold text-indigo-700 hover:underline disabled:opacity-50">Undo</button>
                          </div>
                        } @else {
                          <div class="flex items-center gap-2">
                            <label class="cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700">
                              Upload
                              <input
                                type="file"
                                accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                                [disabled]="docUploadProgress()?.active || !!currentCourseStreamApplication()"
                                (change)="uploadSupportingDoc($event, requirement.doc_category)"
                                class="sr-only"
                              />
                            </label>
                            @if (!requirement.is_mandatory) {
                              <button type="button" (click)="skipApplyAiDocument(requirement, true)" [disabled]="!!currentCourseStreamApplication()" class="text-[10px] font-bold text-slate-600 hover:underline disabled:opacity-50">Skip</button>
                            }
                          </div>
                        }
                      </div>
                    }
                  </div>
                } @else {
                  <p class="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] text-slate-700">
                    @if (selectedCourseId) {
                      No additional document requirements are configured for this course.
                    } @else {
                      Select a course to see its required documents.
                    }
                  </p>
                }

                <div class="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
                  <div class="min-w-36 flex-1">
                    <label class="mb-1 block text-[10px] font-bold text-slate-700">Other supporting document</label>
                    <select [(ngModel)]="extraDocCategory" [disabled]="!!currentCourseStreamApplication()" class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs disabled:bg-slate-100">
                      <option value="MARKSHEET" [disabled]="hasDocCategory('MARKSHEET')">Previous Marksheet</option>
                      <option value="CASTE_CERT" [disabled]="hasDocCategory('CASTE_CERT')">Caste Certificate</option>
                      <option value="JAN_AADHAAR" [disabled]="hasDocCategory('JAN_AADHAAR')">Jan Aadhaar</option>
                      <option value="AADHAAR" [disabled]="hasDocCategory('AADHAAR')">Aadhaar Card</option>
                      <option value="PAN" [disabled]="hasDocCategory('PAN')">PAN Card</option>
                      <option value="DL" [disabled]="hasDocCategory('DL')">Driving License</option>
                    </select>
                  </div>
                  <label class="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50">
                    Choose file
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                      [disabled]="hasDocCategory(extraDocCategory) || docUploadProgress()?.active || !!currentCourseStreamApplication()"
                      (change)="uploadSupportingDoc($event, extraDocCategory)"
                      class="sr-only"
                    />
                  </label>
                </div>

                @if (docUploadProgress(); as progress) {
                  @if (progress.active || progress.percent === 100) {
                    <div class="text-[11px] font-semibold text-indigo-900" role="status" aria-live="polite">
                      {{ progress.stepLabel }} <span class="text-slate-500">({{ progress.elapsedSec }})</span>
                    </div>
                  }
                }

                @if (allCombinedDocuments().length) {
                  <div class="max-h-24 space-y-1 overflow-y-auto">
                    @for (doc of allCombinedDocuments(); track doc.storage_key || doc.id) {
                      <div class="flex justify-between gap-2 text-[10px] text-slate-700">
                        <span class="truncate">{{ doc.file_name }}</span>
                        <span class="shrink-0 font-bold">{{ doc.doc_category }}</span>
                      </div>
                    }
                  </div>
                }
              </section>

              <!-- Live Fee Box -->
              @if (feeBreakdown(); as fb) {
                <div class="p-3 rounded-xl border text-xs space-y-1" [class]="fb.is_exempt ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-slate-50 border-slate-200 text-slate-800'">
                  <div class="flex justify-between font-bold text-sm">
                    <span>Total Admission Fee</span>
                    <span class="font-mono">{{ fb.is_exempt && fb.grand_total === 0 ? '₹0.00 (FREE)' : '₹' + fb.grand_total }}</span>
                  </div>
                  @if (fb.is_exempt) {
                    <div class="text-[11px]">{{ fb.exemption_reason || '100% Free for Rajasthan Domicile Female Student' }}</div>
                  }
                  <div class="space-y-1 border-t border-slate-200 pt-2 text-[11px]">
                    <div class="flex justify-between gap-2">
                      <span>Selected subjects</span>
                      <span>{{ fb.items.length }}</span>
                    </div>
                    <div class="flex justify-between gap-2">
                      <span>Theory ({{ countSubjectsForFeeType(fb.items, 'THEORY') }} subjects)</span>
                      <span>₹{{ fb.theory_fee_total }}</span>
                    </div>
                    <div class="flex justify-between gap-2">
                      <span>Practical ({{ countSubjectsForFeeType(fb.items, 'PRACTICAL') }} subjects)</span>
                      <span>₹{{ fb.practical_fee_total }}</span>
                    </div>
                    <div class="flex justify-between gap-2">
                      <span>Course base fee</span>
                      <span>₹{{ fb.base_fee }}</span>
                    </div>
                    @if (fb.items.length) {
                      <div class="space-y-1 border-t border-slate-200 pt-2">
                        <div class="font-semibold">Subject-wise charges</div>
                        @for (item of fb.items; track item.subject_id) {
                          <div class="flex justify-between gap-2">
                            <span class="truncate">{{ item.name }} <span class="text-slate-500">({{ item.subject_type }})</span></span>
                            <span class="shrink-0">₹{{ item.fee_charged }}</span>
                          </div>
                        }
                      </div>
                    }
                  </div>
                  @if ((fb.late_fee ?? 0) > 0) {
                    <div class="flex justify-between border-t border-slate-200 pt-1 font-semibold text-amber-800">
                      <span>Late Fee</span>
                      <span>+ ₹{{ fb.late_fee }}</span>
                    </div>
                  }
                  <div class="flex justify-between border-t border-slate-200 pt-1 text-[11px]">
                    <span>Fee window</span>
                    <span>{{ fb.fee_window_status === 'LATE_FEE_WINDOW' ? 'Late fee window' : fb.fee_window_status === 'CLOSED' ? 'Closed' : 'Normal fee window' }}</span>
                  </div>
                </div>
              }

              <!-- Live Validation Checks -->
              @if (applyAiValidation(); as val) {
                <div class="space-y-1 text-[11px]">
                  <div class="font-bold uppercase text-slate-500">All Rules &amp; Validations</div>
                  @for (chk of val.checks; track chk.key) {
                    <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border" [class]="chk.ok ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'">
                      <span class="font-bold">{{ chk.ok ? '✓' : '✗' }} {{ chk.label }}</span>
                      <span class="truncate max-w-[140px]" [title]="chk.detail">{{ chk.detail }}</span>
                    </div>
                  }
                </div>
              }

              <div class="p-3 rounded-xl border border-indigo-200 bg-indigo-50 space-y-2">
                <div>
                  <div class="font-bold text-xs text-indigo-950">Smart Pre-Submission AI Validation</div>
                  <p class="text-[11px] text-indigo-800">Run the final check before submitting. All checks must pass.</p>
                </div>
                <button
                  type="button"
                  (click)="runPreviewValidateWithAi()"
                  [disabled]="previewAiBusy() || applyAiBusy() || !!currentCourseStreamApplication()"
                  class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {{ previewAiBusy() ? 'Checking...' : 'Validate form with AI' }}
                </button>
                @if (previewAiBusy()) {
                  <div role="status" aria-live="polite" class="rounded-lg border border-indigo-200 bg-white p-2.5 space-y-1.5">
                    <div class="flex items-center gap-2 text-[11px] font-bold text-indigo-900">
                      <span class="h-3.5 w-3.5 rounded-full border-2 border-indigo-300 border-t-indigo-700 animate-spin"></span>
                      <span>Live validation progress</span>
                    </div>
                    <ol class="space-y-1 text-[10px] text-indigo-900">
                      @for (step of previewAiProgress(); track $index) {
                        <li class="flex items-start gap-1.5"><span class="font-extrabold">✓</span><span>{{ step.message }}</span></li>
                      } @empty {
                        <li>Connecting to the validation service...</li>
                      }
                    </ol>
                  </div>
                }
                @if (previewAiResult(); as aiResult) {
                  <p class="text-xs font-bold" [class]="aiResult.status === 'PASS' ? 'text-emerald-800' : 'text-rose-800'">
                    {{ aiResult.status === 'PASS' ? 'All AI checks passed.' : 'AI checks need attention before submission.' }}
                    ({{ aiResult.passed_count ?? 0 }}/{{ aiResult.total_count ?? 0 }})
                  </p>
                }
              </div>

              <!-- Consent & Submit -->
              @if (!currentCourseStreamApplication()) {
                <label class="flex items-start gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                  <input type="checkbox" [ngModel]="consentChecked()" (ngModelChange)="onApplyAiConsentChange($event)" class="w-4 h-4 mt-0.5" />
                  <span><strong>Student Consent &amp; Declaration — I checked the preview and submit this form for verification (आवेदन सत्यापन हेतु जमा करें) *</strong><br />I confirm that my OTR details, documents, course, and selected subjects are correct. This application will be locked after submission.</span>
                </label>
                <section class="rounded-xl border-2 border-indigo-200 bg-indigo-50 p-3.5 space-y-2" aria-label="CAPTCHA security check">
                  <div class="flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2 text-xs font-extrabold text-indigo-950">
                      <svg aria-hidden="true" class="h-4 w-4 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="4" y="10" width="16" height="11" rx="2" />
                        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                      </svg>
                      CAPTCHA Security Check
                    </div>
                    <button type="button" (click)="refreshSubmissionCaptcha()" [disabled]="captchaLoading()" class="text-xs font-bold text-indigo-700 underline disabled:opacity-50">
                      {{ captchaLoading() ? 'Refreshing…' : 'Refresh code' }}
                    </button>
                  </div>
                  <div class="flex flex-wrap items-center gap-3">
                    <span class="rounded-lg border border-indigo-200 bg-white px-3 py-2 font-mono text-sm font-bold text-slate-900" aria-live="polite">
                      {{ submissionCaptcha()?.question || (captchaLoading() ? 'Loading security code…' : 'Security code unavailable') }}
                    </span>
                    <label class="sr-only" for="ai-application-captcha">CAPTCHA answer</label>
                    <input
                      id="ai-application-captcha"
                      inputmode="numeric"
                      autocomplete="off"
                      maxlength="3"
                      [ngModel]="captchaAnswer()"
                      (ngModelChange)="captchaAnswer.set($event)"
                      [disabled]="captchaLoading() || !submissionCaptcha()"
                      placeholder="Answer"
                      class="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <p class="text-[10px] text-slate-600">Solve the question to unlock final submission. The code expires after 5 minutes.</p>
                </section>
              } @else {
                <div class="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-900">
                  Student consent was recorded at submission. This application is read-only during verification.
                </div>
              }

              <button
                type="button"
                (click)="submitCourseFromApplyAi()"
                [disabled]="busy() || previewAiBusy() || !consentChecked() || previewAiResult()?.status !== 'PASS' || !(applyAiValidation()?.ready_without_consent) || !submissionCaptcha() || !captchaAnswer().trim() || !!currentCourseStreamApplication()"
                class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
              >
                {{ currentCourseStreamApplication() ? 'Already Submitted' : busy() ? 'Submitting for Verification...' : previewAiResult()?.status !== 'PASS' ? 'Run AI Check to Continue' : 'Submit Application Form for Verification' }}
              </button>
            </div>
          </div>
          }
      }
      @if (showAdmissionFlowModal()) {
        <div class="fixed inset-0 z-[10001] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4" (click)="showAdmissionFlowModal.set(false)">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="admission-flow-title"
            class="bg-white rounded-2xl border-2 border-indigo-300 shadow-2xl max-w-3xl w-full overflow-hidden"
            (click)="$event.stopPropagation()"
          >
            <header class="px-5 py-4 bg-slate-900 text-white flex items-start justify-between gap-3">
              <div>
                <div class="text-[10px] font-extrabold uppercase tracking-wider text-amber-300">Student Guide / विद्यार्थी मार्गदर्शिका</div>
                <h3 id="admission-flow-title" class="text-lg font-extrabold">
                  {{ admissionFlowLanguage() === 'en' ? 'How Admission Works' : 'प्रवेश प्रक्रिया कैसे काम करती है' }}
                </h3>
              </div>
              <button type="button" (click)="showAdmissionFlowModal.set(false)" aria-label="Close admission guide" class="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-bold cursor-pointer">&times;</button>
            </header>

            <div class="p-5 space-y-4">
              <div class="flex justify-end gap-2" role="tablist" aria-label="Guide language">
                <button
                  type="button"
                  role="tab"
                  [attr.aria-selected]="admissionFlowLanguage() === 'en'"
                  (click)="admissionFlowLanguage.set('en')"
                  [class]="admissionFlowLanguage() === 'en' ? 'bg-indigo-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'"
                  class="px-3 py-1.5 rounded-lg text-xs font-extrabold"
                >
                  English
                </button>
                <button
                  type="button"
                  role="tab"
                  [attr.aria-selected]="admissionFlowLanguage() === 'hi'"
                  (click)="admissionFlowLanguage.set('hi')"
                  [class]="admissionFlowLanguage() === 'hi' ? 'bg-indigo-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'"
                  class="px-3 py-1.5 rounded-lg text-xs font-extrabold"
                >
                  हिन्दी
                </button>
              </div>

              <nav class="grid grid-cols-2 sm:grid-cols-3 gap-2" role="tablist" aria-label="Admission steps">
                @for (step of admissionFlowSteps; track step.id; let index = $index) {
                  <button
                    type="button"
                    role="tab"
                    [attr.aria-selected]="admissionFlowStep() === index"
                    (click)="admissionFlowStep.set(index)"
                    [class]="admissionFlowStep() === index ? 'bg-indigo-700 text-white border-indigo-700' : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'"
                    class="p-2.5 rounded-xl border text-left text-xs font-bold transition"
                  >
                    {{ admissionFlowLanguage() === 'en' ? step.enTitle : step.hiTitle }}
                  </button>
                }
              </nav>

              @if (admissionFlowSteps[admissionFlowStep()]; as step) {
                <article class="min-h-36 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-5 space-y-2">
                  <div class="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                    {{ admissionFlowLanguage() === 'en' ? 'Step ' + (admissionFlowStep() + 1) + ' of ' + admissionFlowSteps.length : 'चरण ' + (admissionFlowStep() + 1) + ' / ' + admissionFlowSteps.length }}
                  </div>
                  <h4 class="text-base font-extrabold text-slate-900">{{ admissionFlowLanguage() === 'en' ? step.enTitle : step.hiTitle }}</h4>
                  <p class="text-sm leading-relaxed text-slate-700">{{ admissionFlowLanguage() === 'en' ? step.enDescription : step.hiDescription }}</p>
                </article>
              }

              <footer class="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  (click)="previousAdmissionFlowStep()"
                  [disabled]="admissionFlowStep() === 0"
                  class="px-3 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-bold disabled:opacity-40"
                >
                  {{ admissionFlowLanguage() === 'en' ? '← Previous' : '← पिछला' }}
                </button>
                <div class="flex flex-wrap gap-2">
                  @if (admissionFlowSteps[admissionFlowStep()]; as step) {
                    <button
                      type="button"
                      (click)="openAdmissionFlowSection(step)"
                      class="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold"
                    >
                      {{ admissionFlowLanguage() === 'en' ? 'Open this section' : 'यह भाग खोलें' }} &rarr;
                    </button>
                  }
                  <button
                    type="button"
                    (click)="nextAdmissionFlowStep()"
                    [disabled]="admissionFlowStep() === admissionFlowSteps.length - 1"
                    class="px-3 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold disabled:opacity-40"
                  >
                    {{ admissionFlowLanguage() === 'en' ? 'Next →' : 'अगला →' }}
                  </button>
                </div>
              </footer>
            </div>
          </section>
        </div>
      }
      @if (selectedApplicationPreview(); as app) {
        <div class="fixed inset-0 z-[10000] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4" (click)="closeApplicationPreview()">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="application-preview-title"
            class="bg-white rounded-2xl border-2 border-indigo-300 shadow-2xl max-w-2xl w-full overflow-hidden"
            (click)="$event.stopPropagation()"
          >
            <header class="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div>
                <div class="text-[10px] font-extrabold uppercase tracking-wider text-amber-300">Application Preview</div>
                <h3 id="application-preview-title" class="text-base font-extrabold">{{ app.application_no }}</h3>
              </div>
              <button type="button" (click)="closeApplicationPreview()" aria-label="Close application preview" class="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-bold cursor-pointer">&times;</button>
            </header>
            <div class="p-5 space-y-4 max-h-[70dvh] overflow-y-auto text-sm">
              <div class="grid sm:grid-cols-2 gap-3">
                <div><span class="font-bold text-slate-500">Status:</span> {{ app.status }}</div>
                <div><span class="font-bold text-slate-500">Enrollment No:</span> {{ app.enrollment_no || 'Waiting for Approval' }}</div>
                <div><span class="font-bold text-slate-500">Course:</span> {{ app.course_name }} ({{ app.course_code }})</div>
                <div><span class="font-bold text-slate-500">Stream:</span> {{ app.stream_code }}</div>
                <div><span class="font-bold text-slate-500">Academic Year:</span> {{ app.academic_year }}</div>
                <div><span class="font-bold text-slate-500">Submitted:</span> {{ app.submitted_at || 'Not submitted' }}</div>
              </div>
              <div>
                <h4 class="font-bold text-slate-800 mb-2">Selected Subjects</h4>
                <div class="border rounded-xl divide-y">
                  @for (subject of app.subjects ?? []; track subject.subject_id) {
                    <div class="px-3 py-2 flex justify-between gap-3 text-xs">
                      <span>{{ subject.code }} — {{ subject.name }}</span>
                      <span class="font-mono">₹{{ subject.fee_charged }}</span>
                    </div>
                  } @empty {
                    <div class="px-3 py-2 text-xs text-slate-500">No subject details available.</div>
                  }
                </div>
              </div>
              <div class="grid sm:grid-cols-2 gap-3 rounded-xl bg-slate-50 border p-3 text-xs">
                <div>Base Fee: <strong>₹{{ app.base_fee }}</strong></div>
                <div>Late Fee: <strong>₹{{ app.late_fee }}</strong></div>
                <div>Fee Window: <strong>{{ app.fee_window_status }}</strong></div>
                <div>Total Fee: <strong>₹{{ app.total_fee }}</strong></div>
              </div>
              @if (app.review_remarks) {
                <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs">
                  <strong>Review Remarks:</strong> {{ app.review_remarks }}
                </div>
              }
            </div>
            <footer class="px-5 py-3 bg-slate-50 border-t flex justify-end gap-2">
              <button type="button" (click)="closeApplicationPreview()" class="px-4 py-2 rounded-lg border font-bold text-xs cursor-pointer">Close</button>
              <button type="button" (click)="downloadApplicationForm(app.id, app.application_no)" class="px-4 py-2 rounded-lg border bg-white font-bold text-xs cursor-pointer">Application PDF</button>
              <button type="button" (click)="downloadReceipt(app.id, app.application_no)" class="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs cursor-pointer">Download Receipt PDF</button>
            </footer>
          </section>
        </div>
      }
      <!-- Document Preview Popup Modal -->
      @if (previewDocModal(); as doc) {
        <div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4" (click)="closeDocPopup()">
          <div class="bg-white rounded-2xl border-2 border-slate-300 shadow-2xl max-w-3xl w-full overflow-hidden flex flex-col max-h-[90dvh]" (click)="$event.stopPropagation()">
            <div class="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div class="min-w-0">
                <span class="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold uppercase">
                  {{ doc.doc_category }}
                </span>
                <h4 class="text-sm font-bold truncate mt-1">{{ doc.file_name }}</h4>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <a
                  [href]="doc.presigned_url"
                  target="_blank"
                  rel="noopener"
                  class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                >
                  Open in New Tab
                </a>
                <button
                  type="button"
                  (click)="closeDocPopup()"
                  class="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold cursor-pointer"
                >
                  Close &times;
                </button>
              </div>
            </div>
            <div class="p-4 bg-slate-100 flex-1 overflow-auto flex items-center justify-center min-h-[340px]">
              @if (isImageDoc(doc)) {
                <img [src]="doc.presigned_url" [alt]="doc.file_name" class="max-h-[68dvh] max-w-full rounded-xl border border-slate-300 bg-white object-contain shadow-sm" />
              } @else {
                <iframe
                  [src]="safeDocIframeUrl(doc.presigned_url)"
                  class="w-full h-[68dvh] rounded-xl border border-slate-300 bg-white"
                  title="Document Preview"
                ></iframe>
              }
            </div>
          </div>
        </div>
      }

      @if (documentDeleteConfirmation(); as confirmation) {
        <div class="fixed inset-0 z-[10003] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4" (click)="cancelOtrDocumentDeletion()">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-otr-documents-title"
            class="w-full max-w-lg overflow-hidden rounded-2xl border-2 border-rose-300 bg-white shadow-2xl"
            (click)="$event.stopPropagation()"
          >
            <header class="flex items-center justify-between gap-3 bg-rose-700 px-5 py-4 text-white">
              <div>
                <div class="text-[10px] font-extrabold uppercase tracking-wider text-rose-100">Document Deletion</div>
                <h3 id="delete-otr-documents-title" class="text-base font-extrabold">
                  {{ confirmation.documents.length > 1 ? 'Delete all documents?' : 'Delete this document?' }}
                </h3>
              </div>
              <button
                type="button"
                (click)="cancelOtrDocumentDeletion()"
                [disabled]="isDeletingOtrDocuments()"
                aria-label="Close delete confirmation"
                class="rounded-lg bg-rose-800 px-2.5 py-1 font-bold hover:bg-rose-900 disabled:opacity-50"
              >&times;</button>
            </header>
            <div class="space-y-4 p-5 text-sm">
              <p class="text-slate-700">
                @if (confirmation.documents.length > 1) {
                  This will permanently remove {{ confirmation.documents.length }} uploaded document(s) from your OTR vault. This action cannot be undone.
                } @else {
                  This will permanently remove <strong>{{ confirmation.documents[0].file_name }}</strong> from your OTR vault. This action cannot be undone.
                }
              </p>
              @if (confirmation.documents.length > 1) {
                <div class="max-h-36 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  @for (doc of confirmation.documents; track doc.storage_key || doc.id) {
                    <div class="py-1">{{ doc.file_name }} <span class="text-slate-500">· {{ doc.doc_category }}</span></div>
                  }
                </div>
              }
              <p class="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                Your required profile photo is not included.
              </p>
              <div class="flex justify-end gap-2">
                <button
                  type="button"
                  (click)="cancelOtrDocumentDeletion()"
                  [disabled]="isDeletingOtrDocuments()"
                  class="rounded-xl border border-slate-300 px-4 py-2 font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >Cancel</button>
                <button
                  type="button"
                  (click)="confirmOtrDocumentDeletion()"
                  [disabled]="isDeletingOtrDocuments()"
                  class="rounded-xl bg-rose-700 px-4 py-2 font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                >{{ isDeletingOtrDocuments() ? 'Deleting…' : 'Confirm Delete' }}</button>
              </div>
            </div>
          </section>
        </div>
      }

      <!-- Student confirmation before sending the preview to human review -->
      @if (showSubmitConfirmModal()) {
        <div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4" (click)="showSubmitConfirmModal.set(false)">
          <div class="bg-white rounded-2xl border-2 border-emerald-400 shadow-2xl max-w-lg w-full overflow-hidden" (click)="$event.stopPropagation()">
            <div class="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <div class="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">Student Preview Complete</div>
                <h4 class="text-base font-extrabold">Submit Application Form for Verification?</h4>
              </div>
              <button
                type="button"
                (click)="showSubmitConfirmModal.set(false)"
                class="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold cursor-pointer"
              >
                &times;
              </button>
            </div>
            <div class="p-5 space-y-4 text-xs sm:text-sm">
              <p class="text-slate-700">
                Check this preview before submitting. After submission, this application becomes read-only and moves to <strong>Human Operator (HITL) Verification</strong>. An operator will approve or reject it; enrollment is issued only after approval.
              </p>
              <div class="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                <div class="flex justify-between gap-2"><span class="text-slate-600">Student Name:</span><strong>{{ form.full_name }}</strong></div>
                <div class="flex justify-between gap-2"><span class="text-slate-600">OTR ID:</span><strong class="font-mono text-indigo-700">{{ otrNumber() || 'Will be generated now' }}</strong></div>
                <div class="flex justify-between gap-2"><span class="text-slate-600">Domicile &amp; Gender:</span><strong>{{ form.domicile_type }} &middot; {{ selectedGenderLabel() }}</strong></div>
                <div class="flex justify-between gap-2"><span class="text-slate-600">Course &amp; Stream:</span><strong>{{ selectedCourseLabel() }} ({{ selectedStreamLabel() }})</strong></div>
                <div class="flex justify-between gap-2"><span class="text-slate-600">Subjects &amp; Docs:</span><strong>{{ selectedSubjectIds().length }} subject(s) &middot; {{ allCombinedDocuments().length }} doc(s)</strong></div>
                <div class="border-t border-slate-200 pt-2 flex justify-between gap-2 text-base font-extrabold text-emerald-700">
                  <span>Total Fee Payable:</span>
                  <span>&#8377;{{ feeBreakdown()?.grand_total ?? 0 }} {{ feeBreakdown()?.is_exempt ? '(FREE)' : '' }}</span>
                </div>
              </div>
              <div class="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
                &#10003; Student Consent &amp; Declaration Confirmed
              </div>
              <div class="flex flex-wrap justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  (click)="showSubmitConfirmModal.set(false)"
                  class="px-4 py-2.5 rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-bold cursor-pointer"
                >
                  Cancel / Review Again
                </button>
                <button
                  type="button"
                  (click)="confirmAndSubmitApplication()"
                  [disabled]="busy()"
                  class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
                >
                  {{ busy() ? 'Submitting for Verification...' : 'Confirm & Submit for Verification ✓' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      }

      <!-- Consent Checkbox Basic Verification Prompt Modal -->
      @if (showConsentVerifyModal()) {
        <div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4" (click)="showConsentVerifyModal.set(false)">
          <div class="bg-white rounded-2xl border-2 border-indigo-400 shadow-2xl max-w-xl w-full overflow-hidden" (click)="$event.stopPropagation()">
            <div class="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <div class="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">Pre-Consent Basic Verification</div>
                <h4 class="text-base font-extrabold">Review Required Checks &amp; Fee Window</h4>
              </div>
              <button
                type="button"
                (click)="showConsentVerifyModal.set(false)"
                class="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold cursor-pointer"
              >
                &times;
              </button>
            </div>
            <div class="p-5 space-y-4 text-xs sm:text-sm max-h-[78dvh] overflow-y-auto">
              <div class="space-y-2">
                @for (chk of readinessChecklist(); track chk.tab) {
                  <div
                    class="p-2.5 rounded-xl border flex items-center justify-between gap-2"
                    [class]="chk.complete ? 'bg-emerald-50 border-emerald-200 text-emerald-950' : 'bg-rose-50 border-rose-200 text-rose-950'"
                  >
                    <div class="min-w-0 flex-1">
                      <div class="font-bold">{{ chk.label }}</div>
                      <div class="text-[11px] opacity-85">{{ chk.detail }}</div>
                      @if (!chk.complete) {
                        <button
                          type="button"
                          (click)="fixReadinessCheck(chk)"
                          class="mt-1 text-[11px] font-extrabold text-indigo-700 underline underline-offset-2 hover:text-indigo-900 cursor-pointer"
                        >
                          Fix this step &rarr;
                        </button>
                      }
                    </div>
                    <span
                      class="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase shrink-0"
                      [class]="chk.complete ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'"
                    >
                      {{ chk.complete ? 'PASS' : 'MISSING' }}
                    </span>
                  </div>
                }
              </div>

              <div
                class="p-3.5 rounded-xl border-2 space-y-1.5"
                [class]="feeBreakdown()?.fee_window_status === 'LATE_FEE_WINDOW' ? 'bg-amber-50 border-amber-300 text-amber-950' : 'bg-indigo-50 border-indigo-200 text-indigo-950'"
              >
                <div class="flex items-center justify-between font-extrabold">
                  <span>Active Fee Window</span>
                  <span>
                    {{ feeBreakdown()?.fee_window_status === 'LATE_FEE_WINDOW' ? 'Late Fee Applied' : feeBreakdown()?.fee_window_status === 'CLOSED' ? 'Window Closed' : 'Normal Fee Window' }}
                  </span>
                </div>
                <div class="flex justify-between text-xs">
                  <span>Total Payable (incl. Late Fee &#8377;{{ feeBreakdown()?.late_fee ?? 0 }}):</span>
                  <strong>&#8377;{{ feeBreakdown()?.grand_total ?? 0 }} {{ feeBreakdown()?.is_exempt ? '(FREE)' : '' }}</strong>
                </div>
                @if (currentSchedule(); as sch) {
                  <div class="text-[11px] opacity-85">
                    Window: {{ sch.open_date | date:'dd MMM y' }} to {{ sch.close_date | date:'dd MMM y' }}
                    @if (sch.normal_close_date) {
                      &middot; Normal Deadline: {{ sch.normal_close_date | date:'dd MMM y' }}
                    }
                  </div>
                }
              </div>

              @if (!isAllReadyToSubmit()) {
                <div class="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold">
                  Some required checks failed or are incomplete. Please fix all items marked MISSING before confirming your declaration.
                </div>
              }

              <div class="flex flex-wrap justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  (click)="showConsentVerifyModal.set(false)"
                  class="px-4 py-2.5 rounded-xl border-2 border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-bold cursor-pointer"
                >
                  Close &amp; Edit Form
                </button>
                <button
                  type="button"
                  (click)="confirmConsentPrompt()"
                  [disabled]="!isAllReadyToSubmit()"
                  class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
                >
                  Proceed / Confirm Declaration &#10003;
                </button>
              </div>
            </div>
          </div>
        </div>
      }
    </div>
    }
  `,
})
export class StudentPortalComponent implements OnInit {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private sanitizer = inject(DomSanitizer);
  protected auth = inject(AuthService);
  brandingSvc = inject(BrandingService);
  webAi = inject(WebAiService);
  private toast = inject(ToastService);

  activeSection = signal<'otr' | 'form' | 'applications' | 'ai-helper' | 'apply-ai'>('form');
  pageLoading = signal(true);
  autoFillDone = signal(false);
  showAdmissionFlowModal = signal(false);
  admissionFlowLanguage = signal<'en' | 'hi'>('en');
  admissionFlowStep = signal(0);
  admissionFlowSteps: AdmissionFlowStep[] = [
    {
      id: 'otr',
      enTitle: '1. Complete OTR with AI help',
      hiTitle: '1. AI सहायता से OTR पूरा करें',
      enDescription: 'New students can start OTR inside Apply with AI. Chat for guidance, use Jan Aadhaar verification if you are from Rajasthan, or upload an accepted identity document for assisted entry. Review and edit the details before saving.',
      hiDescription: 'नए विद्यार्थी Apply with AI के भीतर OTR शुरू कर सकते हैं। मार्गदर्शन के लिए चैट करें, राजस्थान के विद्यार्थी जन आधार सत्यापन करें या जानकारी भरने में सहायता के लिए मान्य पहचान दस्तावेज़ अपलोड करें। सहेजने से पहले विवरण जाँचें और संपादित करें।',
      targetSection: 'otr',
    },
    {
      id: 'documents',
      enTitle: '2. Add Documents',
      hiTitle: '2. दस्तावेज़ जोड़ें',
      enDescription: 'Upload required application documents from the AI chat or document panel. Optional documents can be skipped. Documents already saved in your OTR can be reused.',
      hiDescription: 'AI चैट या दस्तावेज़ पैनल से आवश्यक आवेदन दस्तावेज़ अपलोड करें। वैकल्पिक दस्तावेज़ छोड़े जा सकते हैं। OTR में पहले से सुरक्षित दस्तावेज़ दोबारा उपयोग किए जा सकते हैं।',
      targetSection: 'form',
      targetTab: 'documents',
    },
    {
      id: 'course',
      enTitle: '3. Choose Course & Stream',
      hiTitle: '3. पाठ्यक्रम और स्ट्रीम चुनें',
      enDescription: 'Choose an open course and stream in the form panel or ask the AI chat for help. Select the required subjects; available choices follow the course rules.',
      hiDescription: 'फॉर्म पैनल में खुला पाठ्यक्रम और स्ट्रीम चुनें या AI चैट से सहायता माँगें। आवश्यक विषय चुनें; उपलब्ध विकल्प पाठ्यक्रम के नियमों के अनुसार होंगे।',
      targetSection: 'form',
      targetTab: 'subjects',
    },
    {
      id: 'fee',
      enTitle: '4. Review Fees',
      hiTitle: '4. शुल्क देखें',
      enDescription: 'Review the fee estimate calculated from your course and subjects. Final fees are recalculated by the server, and eligible Rajasthan female students receive the applicable exemption.',
      hiDescription: 'अपने पाठ्यक्रम और विषयों के आधार पर शुल्क अनुमान देखें। अंतिम शुल्क सर्वर द्वारा दोबारा गणना किया जाता है; पात्र राजस्थान की छात्राओं को लागू छूट मिलती है।',
      targetSection: 'form',
      targetTab: 'subjects',
    },
    {
      id: 'validate',
      enTitle: '5. Validate & Consent',
      hiTitle: '5. सत्यापन और सहमति',
      enDescription: 'Run Smart Pre-Submission AI Validation and resolve any missing checks. Review the application, then confirm the Student Consent & Declaration before submitting.',
      hiDescription: 'स्मार्ट प्री-सबमिशन AI सत्यापन चलाएँ और अधूरी जाँचें ठीक करें। आवेदन की समीक्षा करें, फिर जमा करने से पहले विद्यार्थी सहमति एवं घोषणा की पुष्टि करें।',
      targetSection: 'form',
      targetTab: 'preview',
    },
    {
      id: 'submit',
      enTitle: '6. Submit & Track',
      hiTitle: '6. जमा करें और स्थिति देखें',
      enDescription: 'Submit during the open application window. Your Form Number appears in My Submitted Forms. The form becomes read-only during operator review; approved applications show the Enrollment Number and receipt PDF.',
      hiDescription: 'आवेदन अवधि खुली होने पर फॉर्म जमा करें। आपका फॉर्म नंबर मेरे जमा किए गए फॉर्म में दिखेगा। ऑपरेटर समीक्षा के दौरान फॉर्म केवल देखने योग्य होगा; स्वीकृत आवेदन में नामांकन नंबर और रसीद PDF मिलेगी।',
      targetSection: 'applications',
    },
  ];

  tabs: { key: TabKey; label: string }[] = [
    { key: 'personal', label: '1. Photo & Personal' },
    { key: 'address', label: '2. Address' },
    { key: 'bank', label: '3. Bank Details' },
    { key: 'subjects', label: '4. Course & Fee' },
    { key: 'documents', label: '5. Documents' },
    { key: 'preview', label: '6. Preview & Submit for Review' },
  ];
  lockedTabs: { key: TabKey; label: string }[] = [
    { key: 'subjects', label: 'New Course & Stream' },
    { key: 'documents', label: 'Application Documents' },
    { key: 'preview', label: 'Preview & Submit for Review' },
  ];

  isLockedApplicationTab(tab: TabKey): boolean {
    return tab === 'subjects' || tab === 'documents' || tab === 'preview';
  }

  activeTab = signal<TabKey>('personal');
  masters = signal<MastersBootstrap | null>(null);
  otrNumber = signal<string>('');
  documents = signal<any[]>([]);
  removingDocumentKey = signal('');
  documentDeleteConfirmation = signal<{ documents: any[] } | null>(null);
  isDeletingOtrDocuments = signal(false);
  myApplications = signal<any[]>([]);
  stepDraft = signal<any | null>(null);
  studentForms = computed(() => {
    const applications = this.myApplications();
    const draft = this.stepDraft();
    if (!draft?.exists) return applications;

    const courseId = Number(draft.selected_course_id) || null;
    const streamId = Number(draft.selected_stream_id) || null;
    const hasMatchingApplication = applications.some(
      (app) =>
        courseId !== null &&
        streamId !== null &&
        Number(app.course_id) === courseId &&
        Number(app.stream_id) === streamId &&
        ['DRAFT', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'].includes(app.status)
    );
    if (hasMatchingApplication) return applications;

    const course = this.masters()?.courses.find((item) => item.id === courseId);
    const stream = this.masters()?.streams.find((item) => item.id === streamId);
    return [
      {
        id: 'step-draft',
        is_step_draft: true,
        application_no: 'Saved Draft',
        course_id: courseId,
        stream_id: streamId,
        course_name: course?.name ?? (courseId ? 'Course unavailable' : 'OTR / application setup'),
        stream_code: stream?.code ?? (streamId ? 'Stream unavailable' : 'Not selected'),
        completion_percent: Number(draft.completion_percent) || 0,
        status: 'IN_PROGRESS',
        submitted_at: draft.updated_at ?? null,
        total_fee: null,
        enrollment_no: null,
      },
      ...applications,
    ];
  });
  lockedApplications = computed(() =>
    this.myApplications().filter(
      (app) =>
        !app.is_deleted &&
        (app.status === 'UNDER_REVIEW' || app.status === 'APPROVED' || app.status === 'REJECTED')
    )
  );
  autoFillStatus = signal<string>('');
  photoPreviewUrl = signal<string>('');
  photoCheck = signal<PhotoPrecheckResult | null>(null);
  photoInspecting = signal(false);
  pendingPhotoDraft = signal<{
    blob: Blob;
    filename: string;
    mimeType: string;
    previewObjectUrl: string;
    localCheck: PhotoPrecheckResult;
    aiInspection: any;
  } | null>(null);
  feeBreakdown = signal<FeeBreakdown | null>(null);
  busy = signal(false);
  draftSaving = signal(false);
  docsSyncing = signal(false);
  consentChecked = signal(false);
  submissionCaptcha = signal<{ captcha_id: string; question: string } | null>(null);
  captchaAnswer = signal('');
  captchaLoading = signal(false);
  showConsentVerifyModal = signal(false);
  previewAiBusy = signal(false);
  previewAiProgress = signal<{ stage: string; message: string }[]>([]);
  previewAiResult = signal<any | null>(null);
  otrServerLocked = signal(false);
  otrLockedAppNo = signal<string | null>(null);
  photoProgress = signal<{
    active: boolean;
    percent: number;
    stepLabel: string;
    elapsedSec: string;
    steps: { key: string; label: string; status: 'pending' | 'running' | 'done' | 'error'; timeMs?: number }[];
  } | null>(null);
  docUploadProgress = signal<{
    active: boolean;
    percent: number;
    stepLabel: string;
    elapsedSec: string;
  } | null>(null);
  previewDocModal = signal<any | null>(null);
  selectedApplicationPreview = signal<any | null>(null);
  showSubmitConfirmModal = signal(false);
  lastSavedAt = signal<string>('');
  serverCompletedTabs = signal<TabKey[]>([]);
  statusBanner = signal('');
  statusIsError = signal(false);
  showAutoFillPanel = signal(false);

  janAadhaarSamples = signal<any[]>([]);
  janAadhaarMode = signal<string>('MOCK_DATA');
  jaSelectedSampleId = '';
  jaMembers = signal<any[]>([]);
  jaSelectedMemberId: number | null = null;
  jaOtpSent = signal(false);
  jaDemoOtpShown = signal('');
  jaOtpInput = '';

  // Filter / Sort / Pagination Signals for Student Listings
  districtSearch = signal('');
  subjectSearch = signal('');
  subjectTypeFilter = signal('');
  subjectSortKey = signal<'name' | 'code'>('name');

  docSearch = signal('');
  docCategoryFilter = signal('');
  docSortKey = signal<'created_at' | 'file_name' | 'doc_category'>('created_at');
  docPage = signal(1);
  docPageSize = signal(6);

  appSearch = signal('');
  appStatusFilter = signal('');
  appStreamFilter = signal('');
  appSortKey = signal('submitted_at');
  appSortDir = signal<'asc' | 'desc'>('desc');
  appPage = signal(1);
  appPageSize = signal(5);

  private selectedCourseIdState = signal<number | null>(null);
  get selectedCourseId(): number | null {
    return this.selectedCourseIdState();
  }
  set selectedCourseId(courseId: number | null) {
    this.selectedCourseIdState.set(courseId);
  }
  selectedStreamId: number | null = null;
  selectedSubjectIds = signal<number[]>([]);
  ocrHintText = '';
  extraDocCategory = 'MARKSHEET';
  applyAiChatDocCategory = 'MARKSHEET';
  skippedApplyAiDocumentCategories = signal<string[]>([]);
  pendingOutStateFile: { file: File; storage_key: string } | null = null;
  pendingDocsSignal = signal<any[]>([]);

  ragQuery = '';
  chatDobInput = '2009-06-15';
  ragTier: 'AUTO' | 'SLM' | 'LLM' = 'AUTO';
  ragBusy = signal(false);
  ragResult = signal<any | null>(null);
  chatMessages = signal<{ id: number; role: 'user' | 'assistant'; content: string; time: string; quick_replies?: string[]; meta?: any }[]>([
    {
      id: 1,
      role: 'assistant',
      content:
        'Namaste! I am your **Personal Student Counselor & Admission Assistant**.\n\nAsk me anything naturally:\n- **"I am 10th passed, what should I do next?"**\n- **"Which is the best course for me?"**\n- **"What supporting documents are required for 10th and 12th?"**\n- **"Show my profile & OTR details"** or **"Show my submitted forms & status"**',
      time: 'Ready',
      quick_replies: [
        'I am 10th passed, what should I do next?',
        'Which is the best course for me?',
        'What documents are required for 12th?',
        'Show my profile & OTR details',
      ],
    },
  ]);
  ragQuickQuestions = [
    'I am 10th passed, what should I do next?',
    'Which is the best course for me?',
    'What supporting documents are required?',
    'Show my submitted forms & status',
    'Am I eligible for Rs 0 free admission?',
  ];

  form: any = {
    domicile_type: '',
    jan_aadhaar_id: '',
    jan_aadhaar_sync_mode: 'MOCK_DATA',
    id_doc_type: '',
    id_doc_number: '',
    full_name: '',
    father_name: '',
    mother_name: '',
    dob: '',
    gender_id: null,
    category: '',
    mobile: '',
    photo_storage_key: '',
    address_line1: '',
    address_line2: '',
    state_id: null,
    district_id: null,
    district_name_other: '',
    pincode: '',
    bank_account_holder: '',
    bank_name: '',
    bank_ifsc: '',
    bank_account_number: '',
    langgraph_thread_id: '',
  };

  courseSubjects = computed(() => {
    const m = this.masters();
    if (!m) return [];
    return m.subjects.filter((s) => s.course_id === Number(this.selectedCourseId));
  });

  filteredRajasthanDistricts = computed(() => {
    const all = this.masters()?.rajasthan_districts ?? [];
    const q = this.districtSearch().trim().toLowerCase();
    if (!q) return all;
    return all.filter((d) => d.name.toLowerCase().includes(q) || d.code.toLowerCase().includes(q));
  });

  filteredSubjects = computed(() => {
    return applyTableQuery(this.courseSubjects(), {
      search: this.subjectSearch(),
      searchFields: [(s) => s.name, (s) => s.code],
      predicates: this.subjectTypeFilter() ? [(s) => s.subject_type === this.subjectTypeFilter()] : [],
      sortKey: this.subjectSortKey(),
      sortDir: 'asc',
      page: 1,
      pageSize: 100,
    }).items;
  });

  allCombinedDocuments = computed(() => {
    const saved = this.documents();
    const savedKeys = new Set(saved.map((d) => d.storage_key));
    const pending = this.pendingDocsSignal()
      .filter((d) => d.storage_key && !savedKeys.has(d.storage_key))
      .map((d) => ({ ...d, is_draft_pending: true }));
    const combined = [...saved, ...pending];
    const photoKey = String(this.form.photo_storage_key || '').trim();
    if (photoKey && !combined.some((d) => d.storage_key === photoKey) && this.photoPreviewUrl()) {
      combined.unshift({
        id: 'live-photo-preview',
        doc_category: 'LIVE_PHOTO',
        file_name: photoKey.split('/').pop() || 'profile_photo.png',
        mime_type: 'image/png',
        storage_key: photoKey,
        presigned_url: this.photoPreviewUrl(),
        is_draft_pending: !this.otrNumber(),
      });
    }
    return combined;
  });
  deletableOtrDocuments = computed(() =>
    this.allCombinedDocuments().filter((doc) => doc.doc_category !== 'LIVE_PHOTO' && !!doc.storage_key)
  );

  pagedDocuments = computed(() => {
    return applyTableQuery(this.allCombinedDocuments(), {
      search: this.docSearch(),
      searchFields: [(d) => d.file_name, (d) => d.doc_category],
      predicates: this.docCategoryFilter() ? [(d) => d.doc_category === this.docCategoryFilter()] : [],
      sortKey: this.docSortKey(),
      sortDir: this.docSortKey() === 'created_at' ? 'desc' : 'asc',
      page: this.docPage(),
      pageSize: this.docPageSize(),
    });
  });

  pagedApplications = computed(() => {
    const preds: ((a: any) => boolean)[] = [];
    if (this.appStatusFilter()) preds.push((a) => a.status === this.appStatusFilter());
    if (this.appStreamFilter()) preds.push((a) => a.stream_code === this.appStreamFilter());
    return applyTableQuery(this.studentForms(), {
      search: this.appSearch(),
      searchFields: [
        (a) => a.application_no,
        (a) => a.course_name,
        (a) => a.enrollment_no,
        (a) => a.stream_code,
        (a) => a.status,
      ],
      predicates: preds,
      sortKey: this.appSortKey(),
      sortDir: this.appSortDir(),
      page: this.appPage(),
      pageSize: this.appPageSize(),
    });
  });

  toggleAppSort(col: string): void {
    if (this.appSortKey() === col) {
      this.appSortDir.set(this.appSortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.appSortKey.set(col);
      this.appSortDir.set('asc');
    }
  }

  appSortIcon(col: string): string {
    if (this.appSortKey() !== col) return '↕';
    return this.appSortDir() === 'asc' ? '↑' : '↓';
  }

  exportMyAppsCsv(): void {
    exportRowsToCsv('my_applications.csv', this.studentForms(), [
      'application_no',
      'course_name',
      'stream_code',
      'total_fee',
      'status',
      'enrollment_no',
      'completion_percent',
    ]);
  }

  currentSchedule = computed(() => {
    const m = this.masters();
    if (!m) return null;
    return (
      m.schedules.find(
        (s) => s.course_id === Number(this.selectedCourseId) && s.stream_id === Number(this.selectedStreamId)
      ) ?? null
    );
  });

  isWindowOpen(courseId: number | null, streamId: number | null): boolean {
    if (!courseId || !streamId) return false;
    const m = this.masters();
    if (!m) return false;
    const sch = m.schedules.find((s) => s.course_id === Number(courseId) && s.stream_id === Number(streamId));
    return !!sch?.is_currently_open;
  }

  isRajasthanStateSelected(): boolean {
    const rj = this.masters()?.states.find((s) => s.code === 'RJ');
    return !!rj && Number(this.form.state_id) === rj.id;
  }

  goToSection(section: 'otr' | 'form' | 'applications' | 'ai-helper' | 'apply-ai'): void {
    if (section === 'form') {
      this.router.navigate(['/student']);
    } else {
      if (section === 'apply-ai' && !this.otrNumber() && this.activeSection() === 'apply-ai') {
        if (!this.applyAiOtrSetupStarted()) {
          this.startApplyAiOtrSetup();
        } else {
          document.getElementById('apply-ai-otr-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      if (section === 'apply-ai' && !this.otrNumber()) this.applyAiOtrSetupStarted.set(false);
      this.router.navigate(['/student'], { queryParams: { view: section } });
    }
  }

  async resumeInProgressDraft(): Promise<void> {
    const draft = this.stepDraft();
    if (!draft?.exists) return;

    if (!this.otrNumber()) {
      await this.router.navigate(['/student'], { queryParams: { view: 'otr' } });
      this.activeSection.set('otr');
      return;
    }

    const validTabs: TabKey[] = ['personal', 'address', 'bank', 'subjects', 'documents', 'preview'];
    const draftTab = validTabs.includes(draft.current_tab) ? draft.current_tab : 'subjects';
    const targetTab =
      this.isOtrLocked() && !this.isLockedApplicationTab(draftTab) ? 'subjects' : draftTab;
    await this.router.navigate(['/student'], { queryParams: { tab: targetTab } });
    this.activeSection.set('form');
    this.activeTab.set(targetTab);
    if (targetTab === 'documents' || targetTab === 'preview') {
      await this.syncDocumentsFromOtr(true);
    }
  }

  async openCourseApplicationFromOtr(): Promise<void> {
    await this.router.navigate(['/student'], { queryParams: { tab: 'subjects' } });
    this.activeSection.set('form');
    this.activeTab.set('subjects');
  }

  startApplyAiOtrSetup(): void {
    if (this.activeSection() === 'apply-ai') {
      this.chatMessages.set([
        {
          id: Date.now(),
          role: 'assistant',
          content: 'I will guide your OTR setup. Choose your domicile, then use Jan Aadhaar verification or upload an accepted identity document. The secure form is on the right; review every AI-filled field before saving. Do not type Aadhaar, PAN, bank numbers, or OTPs into this chat.',
          time: 'Ready',
          quick_replies: ['How does Jan Aadhaar verification work?', 'Which identity documents can I upload?'],
        },
      ]);
      this.ragQuery = '';
      this.applyAiOtrSetupStarted.set(true);
      setTimeout(() => {
        document.getElementById('apply-ai-otr-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
      return;
    }
    void this.router.navigate(['/student'], { queryParams: { view: 'otr', continue: 'apply-ai' } });
  }

  selectOtrDomicile(domicile: 'RAJASTHAN' | 'OUT_OF_RAJASTHAN'): void {
    this.form.domicile_type = domicile;
    this.onDomicileChange();
    this.addOtrSetupAssistantMessage(
      domicile === 'RAJASTHAN'
        ? 'Rajasthan selected. Use the Jan Aadhaar number and OTP controls on the right to fetch your details, then review and complete any missing fields.'
        : 'Other-state domicile selected. Choose your ID type and upload its image or PDF on the right. The document reader will prefill supported fields for you to review.'
    );
    setTimeout(() => {
      document.getElementById('apply-ai-otr-assist')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  }

  async sendOtrAiMessage(): Promise<void> {
    const text = this.ragQuery.trim();
    if (!text || this.ragBusy() || this.busy()) return;

    if (/\b\d{6,18}\b|\b[A-Z]{5}\d{4}[A-Z]\b|\b[A-Z]{4}0[A-Z0-9]{6}\b/i.test(text)) {
      this.ragQuery = '';
      if (/\bjan\s+aadhaar\b|जन\s*आधार/i.test(text)) {
        this.selectOtrDomicile('RAJASTHAN');
        this.addOtrSetupAssistantMessage(
          'I did not send or save the number from chat. Enter your Jan Aadhaar in the secure field on the right, click Send OTP, then verify the OTP there. After saving OTR, choose Class 12 and Hindi in Apply with AI. To attach a document, choose its type and select a file using the upload control.'
        );
        setTimeout(() => {
          document.getElementById('apply-ai-otr-assist')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 40);
      } else {
        this.addOtrSetupAssistantMessage(
          'I did not send or save that number. Do not type ID numbers, OTPs, or bank details into chat; enter them only in the secure form. To upload a document, choose its type and select a file using the upload control.'
        );
      }
      return;
    }

    const lowerText = text.toLowerCase();
    const uploadIntent = /\b(upload|attach|document|id card|identity)\b/.test(lowerText);
    const stateIntent = /\b(from|live|living|resident|reside|based|belong)\b/.test(lowerText) || /\bi am\b|\bi'm\b/.test(lowerText);
    const mentionedState =
      this.masters()?.states.find(
        (state) =>
          state.code !== 'RJ' &&
          (lowerText.includes(state.name.toLowerCase()) || lowerText.includes(state.code.toLowerCase()))
      ) ??
      (lowerText.includes('delehi') ? this.masters()?.states.find((state) => state.code === 'DL') : undefined);

    if (mentionedState && (stateIntent || uploadIntent)) {
      this.chatMessages.update((messages) => [
        ...messages,
        { id: Date.now(), role: 'user', content: text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
      this.ragQuery = '';
      this.form.domicile_type = 'OUT_OF_RAJASTHAN';
      this.onDomicileChange();
      this.addOtrSetupAssistantMessage(
        `${mentionedState.name} is outside Rajasthan. I selected the other-state document flow. Choose Aadhaar, PAN, Driving License, or Other ID above, then attach the document in this chat to read it and prefill the form on the right.`
      );
      return;
    }

    if (/\brajasthan\b|\bjan aadhaar\b/.test(lowerText) && stateIntent) {
      this.chatMessages.update((messages) => [
        ...messages,
        { id: Date.now(), role: 'user', content: text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
      this.ragQuery = '';
      this.form.domicile_type = 'RAJASTHAN';
      this.onDomicileChange();
      this.addOtrSetupAssistantMessage('Rajasthan selected. Enter your Jan Aadhaar number and request an OTP using the controls on the right. After verification, I will prefill the supported OTR fields.');
      return;
    }

    if (uploadIntent) {
      this.chatMessages.update((messages) => [
        ...messages,
        { id: Date.now(), role: 'user', content: text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
      this.ragQuery = '';
      this.addOtrSetupAssistantMessage(
        this.form.domicile_type === 'OUT_OF_RAJASTHAN'
          ? 'Choose your identity document type and use “Upload ID & fill form” below. The ID reader will prefill supported fields for you to review.'
          : 'First select your domicile using the buttons above. For an out-of-Rajasthan ID upload, select “Other state · ID document”.'
      );
      return;
    }

    await this.askStudentRag();
  }

  private addOtrSetupAssistantMessage(content: string): void {
    if (this.activeSection() !== 'apply-ai' || this.otrNumber()) return;
    this.chatMessages.update((messages) => [
      ...messages,
      {
        id: Date.now(),
        role: 'assistant',
        content,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    setTimeout(() => {
      const chat = document.getElementById('student-chat-scroll');
      if (chat) chat.scrollTop = chat.scrollHeight;
    }, 40);
  }

  returnToApplyAiAfterOtr(): boolean {
    return this.activeSection() === 'otr' && this.route.snapshot.queryParams['continue'] === 'apply-ai';
  }

  previousAdmissionFlowStep(): void {
    this.admissionFlowStep.update((step) => Math.max(0, step - 1));
  }

  nextAdmissionFlowStep(): void {
    this.admissionFlowStep.update((step) => Math.min(this.admissionFlowSteps.length - 1, step + 1));
  }

  async openAdmissionFlowSection(step: AdmissionFlowStep): Promise<void> {
    this.showAdmissionFlowModal.set(false);
    if (step.targetSection === 'form') {
      const targetTab = step.targetTab ?? 'personal';
      if (this.activeSection() === 'form') {
        await this.selectTab(targetTab);
      } else {
        await this.router.navigate(['/student'], { queryParams: { tab: targetTab } });
        this.activeTab.set(targetTab);
      }
      return;
    }
    await this.router.navigate(['/student'], { queryParams: { view: step.targetSection } });
  }

  skipQuickAutoFill(): void {
    this.autoFillDone.set(true);
    this.showAutoFillPanel.set(false);
    void this.saveStepDraft('personal', 'personal');
  }

  async syncOtrPersonalDetails(): Promise<void> {
    this.busy.set(true);
    try {
      await this.loadExistingOtr();
      if (this.otrNumber()) {
        this.autoFillDone.set(true);
        this.autoFillStatus.set(`Synced OTR ${this.otrNumber()} ✓`);
        this.setBanner(`Synced latest saved OTR details (${this.otrNumber()}) and ${this.documents().length} document(s) ✓`);
      } else if (this.form.domicile_type === 'RAJASTHAN' && !this.janAadhaarError()) {
        this.busy.set(false);
        await this.syncJanAadhaar();
        return;
      } else {
        this.setBanner('No saved OTR found yet. Fill your details below and click "Save OTR Details".');
      }
    } finally {
      this.busy.set(false);
    }
  }

  isTabCompleted(key: TabKey): boolean {
    if (key === 'personal') {
      const hasPhoto = !!String(this.form.photo_storage_key || '').trim();
      const hasName = /^[A-Za-z][A-Za-z\s.'-]{1,119}$/.test(String(this.form.full_name || '').trim());
      const hasDob = !!String(this.form.dob || '').trim();
      const hasGender = !!this.form.gender_id;
      const idOk =
        this.form.domicile_type === 'RAJASTHAN'
          ? /^\d{10}$/.test(String(this.form.jan_aadhaar_id || '').replace(/\s+/g, ''))
          : !!String(this.form.id_doc_type || '').trim();
      return hasPhoto && hasName && hasDob && hasGender && idOk;
    }
    if (key === 'address') {
      const addrOk = String(this.form.address_line1 || '').trim().length >= 5;
      const distOk = this.isRajasthanStateSelected()
        ? !!this.form.district_id
        : String(this.form.district_name_other || '').trim().length >= 2;
      const pinOk = /^[1-9]\d{5}$/.test(String(this.form.pincode || '').trim());
      return addrOk && !!this.form.state_id && distOk && pinOk;
    }
    if (key === 'bank') {
      const holderOk = String(this.form.bank_account_holder || '').trim().length >= 2;
      const bankOk = String(this.form.bank_name || '').trim().length >= 2;
      const ifscOk = /^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(this.form.bank_ifsc || '').trim().toUpperCase());
      const acctOk =
        /^\d{9,18}$/.test(String(this.form.bank_account_number || '').replace(/[\s-]+/g, '')) ||
        String(this.form.bank_account_masked || '').trim().length >= 4;
      return holderOk && bankOk && ifscOk && acctOk;
    }
    if (key === 'subjects') {
      return !!this.selectedCourseId && !!this.selectedStreamId && this.selectedSubjectIds().length >= 1;
    }
    if (key === 'documents') {
      return this.allCombinedDocuments().length >= 1;
    }
    if (key === 'preview') {
      return !!this.otrNumber() && this.myApplications().length >= 1;
    }
    return this.serverCompletedTabs().includes(key);
  }

  completedCount(): number {
    return this.tabs.filter((t) => this.isTabCompleted(t.key)).length;
  }

  completionPercent(): number {
    return Math.round((this.completedCount() / this.tabs.length) * 100);
  }

  getTabButtonClass(key: TabKey): string {
    if (this.activeTab() === key) {
      return 'bg-indigo-600 text-white font-extrabold border-b-4 border-indigo-950 shadow-inner';
    }
    if (this.isTabCompleted(key)) {
      return 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100 font-bold border-b-4 border-emerald-500';
    }
    return 'bg-amber-50/70 text-amber-950 hover:bg-amber-100 font-semibold border-b-4 border-amber-400';
  }

  getTabBadgeClass(key: TabKey): string {
    if (this.activeTab() === key) {
      return 'bg-white/20 text-white border border-white/40';
    }
    if (this.isTabCompleted(key)) {
      return 'bg-emerald-600 text-white';
    }
    return 'bg-amber-200 text-amber-900';
  }

  private setTabAndSyncUrl(tab: TabKey): void {
    const targetTab = this.isOtrLocked() && !this.isLockedApplicationTab(tab) ? 'subjects' : tab;
    this.activeTab.set(targetTab);
    if (this.activeSection() === 'form') {
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { tab: targetTab },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  private addPendingDoc(docMeta: any): void {
    const curr = this.pendingDocsSignal();
    const exists = curr.some(
      (d) =>
        d.storage_key === docMeta.storage_key ||
        (d.doc_category === docMeta.doc_category && d.sha256_checksum === docMeta.sha256_checksum)
    );
    if (!exists) {
      this.pendingDocsSignal.set([...curr, docMeta]);
    }
  }

  selectedGenderLabel(): string {
    const g = this.masters()?.genders.find((x) => x.id === Number(this.form.gender_id));
    return g ? g.label : 'Not selected';
  }

  selectedCourseLabel(): string {
    const c = this.masters()?.courses.find((x) => x.id === Number(this.selectedCourseId));
    return c ? `${c.name} (${c.code})` : 'Not selected';
  }

  selectedStreamLabel(): string {
    const s = this.masters()?.streams.find((x) => x.id === Number(this.selectedStreamId));
    return s ? s.label : 'Not selected';
  }

  readinessChecklist(): { tab: TabKey; label: string; complete: boolean; detail: string }[] {
    const errs = validateOtrFormClient(this.form, this.isRajasthanStateSelected(), this.masters()?.validation_rules ?? []);
    const pDone =
      this.isTabCompleted('personal') &&
      !errs['photo'] &&
      !errs['full_name'] &&
      !errs['father_name'] &&
      !errs['mother_name'] &&
      !errs['dob'] &&
      !errs['mobile'] &&
      !errs['jan_aadhaar_id'] &&
      !errs['id_doc_number'];
    const aDone =
      this.isTabCompleted('address') &&
      !errs['address_line1'] &&
      !errs['district_id'] &&
      !errs['district_name_other'] &&
      !errs['pincode'];
    const bDone = this.isTabCompleted('bank') && !errs['bank_ifsc'] && !errs['bank_account_number'];
    const sch = this.currentSchedule();
    const sDone = this.isTabCompleted('subjects') && (sch ? sch.is_currently_open : true);
    const missingReqDocs = this.applyAiRequiredDocumentRequirements().filter((r) => !this.hasApplyAiRequiredDocument(r));
    const dDone = this.allCombinedDocuments().length >= 1 && missingReqDocs.length === 0;

    return [
      {
        tab: 'personal',
        label: '1. Photo & Personal',
        complete: pDone,
        detail: pDone ? 'Personal details and photo are verified' : 'Missing photo or required personal details',
      },
      {
        tab: 'address',
        label: '2. Address',
        complete: aDone,
        detail: aDone ? 'Address, district, and PIN are verified' : 'Missing address, district, or PIN',
      },
      {
        tab: 'bank',
        label: '3. Bank Details',
        complete: bDone,
        detail: bDone ? 'Bank details are verified' : 'Missing bank IFSC or account',
      },
      {
        tab: 'subjects',
        label: '4. Course & Fee',
        complete: sDone,
        detail: sDone
          ? 'Course, stream, and subject selections are ready'
          : sch && !sch.is_currently_open
            ? 'Selected stream window is closed'
            : 'Select at least 1 subject',
      },
      {
        tab: 'documents',
        label: '5. Documents',
        complete: dDone,
        detail: dDone
          ? `${this.allCombinedDocuments().length} document(s) synced`
          : missingReqDocs.length
            ? `Missing mandatory: ${missingReqDocs.map((r) => r.doc_label).join(', ')}`
            : 'Sync or upload at least 1 doc',
      },
    ];
  }

  isAllReadyToSubmit(): boolean {
    return this.readinessChecklist().every((c) => c.complete);
  }

  openDocPopup(doc: any): void {
    if (!doc?.presigned_url) return;
    this.previewDocModal.set(doc);
  }

  closeDocPopup(): void {
    this.previewDocModal.set(null);
  }

  openApplicationPreview(app: any): void {
    this.selectedApplicationPreview.set(app);
  }

  closeApplicationPreview(): void {
    this.selectedApplicationPreview.set(null);
  }

  isImageDoc(doc: any): boolean {
    const mime = String(doc?.mime_type || '').toLowerCase();
    const fname = String(doc?.file_name || '').toLowerCase();
    return mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/.test(fname);
  }

  safeDocIframeUrl(url: string): SafeResourceUrl {
    return this.sanitizer.bypassSecurityTrustResourceUrl(resolveApiUrl(url));
  }

  async syncDocumentsFromOtr(silent = false): Promise<void> {
    this.docsSyncing.set(true);
    try {
      await this.loadExistingOtr();
      const draft = await this.api.getMyDraft();
      if (draft?.exists && Array.isArray(draft.pending_documents)) {
        this.pendingDocsSignal.set(draft.pending_documents);
      }

      if (draft?.photo_url && !this.photoPreviewUrl()) {
        this.photoPreviewUrl.set(draft.photo_url);
      }
      if (!silent) {
        this.setBanner(`Synced ${this.allCombinedDocuments().length} document(s) from your OTR & Draft Vault ✓`);
      }
    } catch {
      if (!silent) this.setBanner('Could not sync OTR documents right now.', true);
    } finally {
      this.docsSyncing.set(false);
    }
  }

  removeOtrDocument(doc: any, fromOtrProfile = false): void {
    if (!fromOtrProfile && this.currentCourseStreamApplication()) {
      this.setBanner('This submitted application is read-only. You can update OTR documents from OTR Details.', true);
      return;
    }
    if (doc.doc_category === 'LIVE_PHOTO' || !doc.storage_key) return;
    this.documentDeleteConfirmation.set({ documents: [doc] });
  }

  requestDeleteAllOtrDocuments(): void {
    const docs = this.deletableOtrDocuments();
    if (!docs.length) {
      this.setBanner('There are no removable OTR documents.', true);
      return;
    }
    this.documentDeleteConfirmation.set({ documents: docs });
  }

  cancelOtrDocumentDeletion(): void {
    if (!this.isDeletingOtrDocuments()) this.documentDeleteConfirmation.set(null);
  }

  async confirmOtrDocumentDeletion(): Promise<void> {
    const confirmation = this.documentDeleteConfirmation();
    if (!confirmation || this.isDeletingOtrDocuments()) return;

    this.isDeletingOtrDocuments.set(true);
    let removed = 0;
    try {
      for (const doc of confirmation.documents) {
        this.removingDocumentKey.set(doc.storage_key);
        if (doc.is_draft_pending) {
          await this.api.deletePendingOtrDocument(doc.storage_key);
          this.pendingDocsSignal.update((items) => items.filter((item) => item.storage_key !== doc.storage_key));
          if (!(await this.saveStepDraft(this.activeTab(), this.activeTab(), true))) {
            throw new Error('The document was removed, but the updated draft could not be saved.');
          }
        } else {
          await this.api.deleteOtrDocument(doc.id);
          this.documents.update((items) => items.filter((item) => item.id !== doc.id));
        }
        removed += 1;
      }
      this.documentDeleteConfirmation.set(null);
      this.setBanner(
        confirmation.documents.length === 1
          ? `Removed "${confirmation.documents[0].file_name}" from your OTR documents.`
          : `Removed all ${removed} selected documents from your OTR documents.`
      );
    } catch (err: any) {
      this.documentDeleteConfirmation.set(null);
      const errorMessage =
        err instanceof Error
          ? err.message
          : this.extractApiError(err, 'Could not remove the document(s). Please try again.');
      this.setBanner(
        removed
          ? `Removed ${removed} of ${confirmation.documents.length} document(s), then stopped: ${errorMessage}`
          : errorMessage,
        true
      );
    } finally {
      this.removingDocumentKey.set('');
      this.isDeletingOtrDocuments.set(false);
    }
  }

  async saveStepDraft(nextTab?: TabKey, savedTabOverride?: TabKey, reportFailure = false): Promise<boolean> {
    const targetTab = nextTab ?? this.activeTab();
    const savedTab = savedTabOverride ?? this.activeTab();
    this.draftSaving.set(true);
    try {
      const res = await this.api.saveMyDraft({
        current_tab: targetTab,
        last_saved_tab: savedTab,
        form_data: {
          ...this.form,
          student_consent_checked: this.consentChecked(),
          preview_ai_result: this.previewAiResult(),
        },
        selected_course_id: Number(this.selectedCourseId) || null,
        selected_stream_id: Number(this.selectedStreamId) || null,
        selected_subject_ids: this.selectedSubjectIds(),
        pending_documents: this.pendingDocsSignal(),
      });
      this.stepDraft.set({
        exists: true,
        current_tab: targetTab,
        last_saved_tab: savedTab,
        form_data: {
          ...this.form,
          student_consent_checked: this.consentChecked(),
          preview_ai_result: this.previewAiResult(),
        },
        selected_course_id: Number(this.selectedCourseId) || null,
        selected_stream_id: Number(this.selectedStreamId) || null,
        selected_subject_ids: this.selectedSubjectIds(),
        completion_percent: res.completion_percent,
        updated_at: res.updated_at,
      });
      this.serverCompletedTabs.set((res.completed_tabs || []) as TabKey[]);
      if (Array.isArray(res.pending_documents)) {
        this.pendingDocsSignal.set(res.pending_documents);
      }
      if (res.photo_url && !this.photoPreviewUrl()) {
        this.photoPreviewUrl.set(res.photo_url);
      }
      const now = new Date();
      this.lastSavedAt.set(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      return true;
    } catch (err: any) {
      if (reportFailure) {
        this.setBanner(this.extractApiError(err, 'Could not save your consent and preview step. Please try again.'), true);
      }
      return false;
    } finally {
      this.draftSaving.set(false);
    }
  }

  async selectTab(tab: TabKey): Promise<void> {
    if (this.currentCourseStreamApplication()) return;
    if (this.isOtrLocked() && !this.isLockedApplicationTab(tab)) {
      this.setBanner('This submitted application is read-only. You can update OTR Details or start another course/stream application.');
      return;
    }
    const previousTab = this.activeTab();
    this.setTabAndSyncUrl(tab);
    if (previousTab !== tab) {
      await this.saveStepDraft(tab, previousTab);
    }
    if (tab === 'documents' || tab === 'preview') {
      await this.syncDocumentsFromOtr(true);
    }
  }

  async saveCurrentStepExplicitly(): Promise<void> {
    const curr = this.activeTab();
    if (!(await this.saveStepDraft(curr, curr, true))) return;
    const tabLabel = this.tabs.find((t) => t.key === curr)?.label || curr;
    this.setBanner(`Saved "${tabLabel}" to database (${this.completionPercent()}% complete) ✓`);
  }

  async prevTab(): Promise<void> {
    const availableTabs = this.isOtrLocked() ? this.lockedTabs : this.tabs;
    const curr = this.activeTab();
    const idx = availableTabs.findIndex((t) => t.key === curr);
    if (idx > 0) {
      const prev = availableTabs[idx - 1].key;
      this.setTabAndSyncUrl(prev);
      await this.saveStepDraft(prev, curr);
      if (prev === 'documents' || prev === 'preview') {
        await this.syncDocumentsFromOtr(true);
      }
    }
  }

  async nextTab(): Promise<void> {
    const availableTabs = this.isOtrLocked() ? this.lockedTabs : this.tabs;
    const curr = this.activeTab();
    const idx = availableTabs.findIndex((t) => t.key === curr);
    if (idx < availableTabs.length - 1) {
      const nxt = availableTabs[idx + 1].key;
      await this.saveStepDraft(nxt, curr);
      this.setTabAndSyncUrl(nxt);
      if (nxt === 'documents' || nxt === 'preview') {
        await this.syncDocumentsFromOtr(true);
      }
      const currLabel = availableTabs[idx].label;
      const nextLabel = availableTabs[idx + 1].label;
      this.setBanner(`Saved "${currLabel}" to database (${this.completionPercent()}% complete). Moved to ${nextLabel}.`);
    }
  }

  async ngOnInit(): Promise<void> {
    this.pageLoading.set(true);
    try {
    let requestedTabFromUrl: TabKey | null = null;
    const validTabs: TabKey[] = ['personal', 'address', 'bank', 'subjects', 'documents', 'preview'];
    const initialTab = this.route.snapshot.queryParams['tab'] as TabKey | undefined;
    if (initialTab && validTabs.includes(initialTab)) {
      requestedTabFromUrl = initialTab;
    }

    this.route.queryParams.subscribe((params) => {
      const v = params['view'];
      if (v === 'otr' || v === 'applications' || v === 'ai-helper' || v === 'apply-ai') {
        this.activeSection.set(v);
        if (v === 'apply-ai') {
          if (this.otrNumber()) {
            void this.initApplyWithAiFlow(false);
          } else if (this.masters()) {
            this.startApplyAiOtrSetup();
          }
        }
      } else {
        this.activeSection.set('form');
      }
      const qTab = params['tab'] as TabKey | undefined;
      if (qTab && validTabs.includes(qTab)) {
        this.activeTab.set(this.isOtrLocked() && !this.isLockedApplicationTab(qTab) ? 'subjects' : qTab);
      }
    });
    await this.brandingSvc.loadBranding();
    const m = await this.api.getMastersBootstrap();
    this.masters.set(m);

    await this.loadExistingOtr();
    await this.loadApplications();
    if (this.otrNumber()) {
      await this.refreshSubmissionCaptcha();
    }
    const resumed = await this.loadStepDraftAndResume(requestedTabFromUrl);
    if (this.isOtrLocked()) {
      const lockedStartTab =
        requestedTabFromUrl && this.isLockedApplicationTab(requestedTabFromUrl)
          ? requestedTabFromUrl
          : 'subjects';
      this.setTabAndSyncUrl(lockedStartTab);
    }
    if (resumed) {
      await this.recalculateFee();
    }
    if (!this.otrNumber()) {
      // Check OTR first: redirect initial /student visit to OTR registration unless user explicitly opened Step 4 (tab=subjects)
      const rawView = this.route.snapshot.queryParams['view'];
      if (!rawView && requestedTabFromUrl !== 'subjects') {
        this.activeSection.set('otr');
        this.setBanner('Please fill and submit your OTR first to continue applications.');
      }
      if (this.form.domicile_type === 'RAJASTHAN') {
        await this.loadJanAadhaarSamples();
      }
    }
    if (this.activeSection() === 'apply-ai' && this.otrNumber()) {
      await this.initApplyWithAiFlow(false);
    } else if (this.activeSection() === 'apply-ai') {
      this.startApplyAiOtrSetup();
    }
    } finally {
      this.pageLoading.set(false);
    }
  }

  async loadStepDraftAndResume(requestedTabFromUrl: TabKey | null): Promise<boolean> {
    try {
      const draft = await this.api.getMyDraft();
      this.stepDraft.set(draft?.exists ? draft : null);
      this.serverCompletedTabs.set((draft.completed_tabs || []) as TabKey[]);

      if (draft.exists) {
        this.autoFillDone.set(true);
        if (draft.form_data && typeof draft.form_data === 'object') {
          const restoredFormData = { ...draft.form_data };
          this.consentChecked.set(restoredFormData.student_consent_checked === true);
          this.previewAiResult.set(restoredFormData.preview_ai_result ?? null);
          delete restoredFormData.student_consent_checked;
          delete restoredFormData.preview_ai_result;
          if (this.otrNumber()) {
            for (const [k, v] of Object.entries(restoredFormData)) {
              if (v !== '' && v !== null && v !== undefined) {
                this.form[k] = v;
              }
            }
          } else {
            Object.assign(this.form, restoredFormData);
          }
        }
        if (draft.selected_course_id) this.selectedCourseId = Number(draft.selected_course_id);
        if (draft.selected_stream_id) this.selectedStreamId = Number(draft.selected_stream_id);
        if (Array.isArray(draft.selected_subject_ids) && draft.selected_subject_ids.length > 0) {
          this.selectedSubjectIds.set(draft.selected_subject_ids.map((x: any) => Number(x)));
        } else {
          this.selectedSubjectIds.set([]);
        }
        if (Array.isArray(draft.pending_documents)) {
          this.pendingDocsSignal.set(draft.pending_documents);
        }
        if (draft.photo_url && !this.photoPreviewUrl()) {
          this.photoPreviewUrl.set(draft.photo_url);
        }
        if (draft.updated_at) {
          const d = new Date(draft.updated_at);
          this.lastSavedAt.set(d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        }

        const draftTab = requestedTabFromUrl || (draft.current_tab as TabKey) || 'personal';
        const targetTab: TabKey =
          this.isOtrLocked() && !this.isLockedApplicationTab(draftTab) ? 'subjects' : draftTab;
        this.setTabAndSyncUrl(targetTab);
        return true;
      }

      // Returning OTR student with saved profile -> default to Step 4 (Course & Fee) on application form
      if (this.otrNumber()) {
        const targetTab: TabKey = requestedTabFromUrl || 'subjects';
        this.setTabAndSyncUrl(targetTab);
        return true;
      }
    } catch {
      // Fresh student form
    }
    return false;
  }

  async loadExistingOtr(): Promise<void> {
    try {
      const res = await this.api.getMyOtr();
      this.documents.set(res.documents || []);
      this.otrServerLocked.set(!!res.otr_locked);
      this.otrLockedAppNo.set(res.locked_application_no || null);
      if (res.profile) {
        this.otrNumber.set(res.profile.otr_number);
        this.auth.setOtrNumber(res.profile.otr_number);
        this.autoFillDone.set(true);
        Object.assign(this.form, res.profile);
        this.photoPreviewUrl.set(res.profile.photo_url || '');
      }
    } catch {
      // Fresh profile
    }
  }

  isOtrLocked(): boolean {
    if (this.otrServerLocked()) return true;
    return this.myApplications().some(
      (a) =>
        !a.is_deleted &&
        (a.status === 'UNDER_REVIEW' || a.status === 'APPROVED' || a.status === 'REJECTED')
    );
  }

  async startNewApplication(): Promise<void> {
    if (!this.lockedApplications().length) return;
    const shouldOpenApplyAi = this.activeSection() === 'applications' || this.activeSection() === 'otr';
    this.selectedCourseId = null;
    this.selectedStreamId = null;
    this.selectedSubjectIds.set([]);
    this.skippedApplyAiDocumentCategories.set([]);
    this.resetApplicationSubmissionState();
    this.applyAiValidation.set(null);
    this.feeBreakdown.set(null);
    this.captchaAnswer.set('');
    await this.refreshSubmissionCaptcha();
    this.setTabAndSyncUrl('subjects');
    if (!(await this.saveStepDraft('subjects', 'subjects', true))) return;
    if (shouldOpenApplyAi) {
      await this.router.navigate(['/student'], { queryParams: { view: 'apply-ai', tab: 'subjects' } });
      this.activeSection.set('apply-ai');
    }
    this.setBanner('A new application draft has started. Your previously submitted application remains locked for verification.');
    if (this.activeSection() === 'apply-ai') {
      await this.refreshApplyAiValidationOnly();
    }
  }

  async refreshSubmissionCaptcha(): Promise<void> {
    if (this.captchaLoading()) return;
    this.captchaLoading.set(true);
    this.submissionCaptcha.set(null);
    this.captchaAnswer.set('');
    try {
      this.submissionCaptcha.set(await this.api.getApplicationCaptcha());
    } catch (error) {
      this.setBanner(this.extractApiError(error, 'Could not load the CAPTCHA security check. Please try again.'), true);
    } finally {
      this.captchaLoading.set(false);
    }
  }

  currentCourseStreamApplication(): any | null {
    const academicYear = this.masters()?.academic_year;
    if (!academicYear) return null;
    return (
      this.myApplications().find(
        (a) =>
          !a.is_deleted &&
          Number(a.course_id) === Number(this.selectedCourseId) &&
          Number(a.stream_id) === Number(this.selectedStreamId) &&
          String(a.academic_year) === academicYear &&
          (a.status === 'UNDER_REVIEW' || a.status === 'APPROVED' || a.status === 'REJECTED')
      ) ?? null
    );
  }

  openPhotoPopup(): void {
    const url = this.photoPreviewUrl();
    if (!url) return;
    this.previewDocModal.set({
      doc_category: 'LIVE_PHOTO',
      file_name: 'Student Profile Photo',
      mime_type: 'image/png',
      presigned_url: url,
    });
  }

  async loadApplications(): Promise<void> {
    try {
      this.myApplications.set(await this.api.getMyApplications());
    } catch {
      this.myApplications.set([]);
    }
  }

  onDomicileChange(): void {
    const rj = this.masters()?.states.find((s) => s.code === 'RJ');
    if (this.form.domicile_type === 'RAJASTHAN' && rj) {
      this.form.state_id = rj.id;
      this.form.id_doc_type = 'JAN_AADHAAR';
      void this.loadJanAadhaarSamples();
    } else if (this.form.domicile_type === 'OUT_OF_RAJASTHAN') {
      this.form.id_doc_type = 'AADHAAR';
      this.resetJanAadhaarOtpStep();
    }
    this.recalculateFee();
  }

  async loadJanAadhaarSamples(): Promise<void> {
    try {
      const res = await this.api.getJanAadhaarSamples();
      this.janAadhaarMode.set(res.mode || 'MOCK_DATA');
      this.janAadhaarSamples.set(res.samples || []);
    } catch {
      this.janAadhaarSamples.set([]);
    }
  }

  onPickSampleJanAadhaar(janId: string): void {
    if (!janId) return;
    this.jaSelectedSampleId = janId;
    this.form.jan_aadhaar_id = janId;
    this.resetJanAadhaarOtpStep();
  }

  resetJanAadhaarOtpStep(): void {
    this.jaOtpSent.set(false);
    this.jaDemoOtpShown.set('');
    this.jaOtpInput = '';
    this.jaMembers.set([]);
    this.jaSelectedMemberId = null;
  }

  async sendJanAadhaarOtp(): Promise<void> {
    const jaErr = this.janAadhaarError();
    if (jaErr) {
      this.setBanner(jaErr, true);
      return;
    }
    this.busy.set(true);
    try {
      const res = await this.api.sendJanAadhaarOtp(this.form.jan_aadhaar_id, this.jaSelectedMemberId);
      this.jaOtpSent.set(true);
      this.jaMembers.set(res.members || []);
      if (res.members?.length) {
        this.jaSelectedMemberId = res.members[0].MEMBER_ID;
      }
      this.jaDemoOtpShown.set(res.demo_otp || '');
      this.setBanner(res.message || 'OTP sent. Enter OTP and click Submit OTP.');
    } catch (err: any) {
      this.setBanner(this.extractApiError(err, 'Could not send Jan Aadhaar OTP'), true);
    } finally {
      this.busy.set(false);
    }
  }

  async submitJanAadhaarOtp(): Promise<void> {
    if (!this.jaOtpInput.trim()) return;
    this.busy.set(true);
    try {
      const genderObj = this.masters()?.genders.find((g) => g.id === Number(this.form.gender_id));
      const res = await this.api.verifyJanAadhaarOtp(
        this.form.jan_aadhaar_id,
        this.jaOtpInput.trim(),
        this.jaSelectedMemberId,
        genderObj?.code
      );
      Object.assign(this.form, res.prefill);
      this.form.jan_aadhaar_sync_mode = res.mode;
      this.form.id_doc_type = 'JAN_AADHAAR';
      this.form.id_doc_number = res.prefill.jan_aadhaar_id;
      this.form.langgraph_thread_id = res.thread_id;
      this.autoFillStatus.set(`Jan Aadhaar OTP Verified (${res.mode}) ✓`);
      this.autoFillDone.set(true);
      this.jaOtpSent.set(false);
      await this.recalculateFee();
      await this.saveStepDraft(this.activeTab(), 'personal');
      this.setBanner('OTP verified! Details fetched from Jan Aadhaar and filled into your OTR form.');
      this.addOtrSetupAssistantMessage('Jan Aadhaar verification succeeded. I filled the supported details in the OTR form on the right. Please review them, complete any missing fields, and save your profile.');
    } catch (err: any) {
      this.setBanner(this.extractApiError(err, 'Invalid OTP or Jan Aadhaar fetch failed'), true);
    } finally {
      this.busy.set(false);
    }
  }

  onCourseChange(autoSave = true): void {
    if (this.currentCourseStreamApplication()) return;
    this.resetApplicationSubmissionState();
    this.selectedSubjectIds.set([]);
    this.recalculateFee();
    if (autoSave) {
      void this.saveStepDraft(this.activeTab(), 'subjects');
    }
  }

  changeSelectedCourse(courseId: number | null): void {
    if (this.currentCourseStreamApplication()) return;
    this.selectedCourseId = courseId;
    this.onCourseChange();
  }

  changeSelectedStream(streamId: number | null): void {
    if (this.currentCourseStreamApplication()) return;
    this.selectedStreamId = streamId;
    this.onStreamChange();
  }

  onStreamChange(): void {
    if (this.currentCourseStreamApplication()) return;
    this.resetApplicationSubmissionState();
    this.recalculateFee();
    void this.saveStepDraft(this.activeTab(), 'subjects');
  }

  toggleSubject(id: number): void {
    if (this.currentCourseStreamApplication()) return;
    const curr = this.selectedSubjectIds();
    if (curr.includes(id)) {
      this.selectedSubjectIds.set(curr.filter((x) => x !== id));
    } else {
      this.selectedSubjectIds.set([...curr, id]);
    }
    this.resetApplicationSubmissionState();
    this.recalculateFee();
    void this.saveStepDraft(this.activeTab(), 'subjects');
  }

  private resetApplicationSubmissionState(): void {
    this.consentChecked.set(false);
    this.previewAiResult.set(null);
    this.previewAiProgress.set([]);
    this.showConsentVerifyModal.set(false);
  }

  isOutOfRajasthanFemale(): boolean {
    const g = this.masters()?.genders.find((x) => x.id === Number(this.form.gender_id));
    return (
      (g?.code === 'FEMALE' || !!g?.is_fee_exempt) &&
      this.form.domicile_type !== 'RAJASTHAN'
    );
  }

  countSubjectsForFeeType(items: FeeBreakdown['items'], type: 'THEORY' | 'PRACTICAL'): number {
    return items.filter((item) => item.subject_type === type || item.subject_type === 'BOTH').length;
  }

  async recalculateFee(): Promise<void> {
    if (!this.selectedCourseId || !this.form.gender_id || !this.selectedSubjectIds().length) {
      this.feeBreakdown.set(null);
      return;
    }
    try {
      const res = await this.api.calculateFee(
        Number(this.selectedCourseId),
        Number(this.form.gender_id),
        this.selectedSubjectIds(),
        this.form.domicile_type,
        Number(this.selectedStreamId) || null
      );
      this.feeBreakdown.set(res);
    } catch {
      this.feeBreakdown.set(null);
    }
  }

  private setBanner(msg: string, isError = false): void {
    this.statusBanner.set(msg);
    this.statusIsError.set(isError);
    if (!msg) return;
    if (isError) {
      this.toast.error(msg, 'Student Portal');
    } else if (/warning|attention|manual check|note:/i.test(msg)) {
      this.toast.warning(msg, 'Student Portal');
    } else {
      this.toast.success(msg, 'Student Portal');
    }
  }

  janAadhaarError(): string | null {
    return validateJanAadhaarInput(this.form.jan_aadhaar_id);
  }

  fieldErr(key: string): string | null {
    const errs = validateOtrFormClient(this.form, this.isRajasthanStateSelected(), this.masters()?.validation_rules ?? []);
    return errs[key] ?? null;
  }

  private extractApiError(err: any, fallback: string): string {
    const detail = err?.error?.detail;
    if (Array.isArray(detail) && detail.length > 0) {
      return detail.map((d: any) => d?.msg || JSON.stringify(d)).join(' | ');
    }
    if (typeof detail === 'string' && detail) return detail;
    return fallback;
  }

  async syncJanAadhaar(): Promise<void> {
    const jaErr = this.janAadhaarError();
    if (jaErr) {
      this.setBanner(jaErr, true);
      return;
    }
    this.busy.set(true);
    try {
      const genderObj = this.masters()?.genders.find((g) => g.id === Number(this.form.gender_id));
      const res = await this.api.syncJanAadhaar(this.form.jan_aadhaar_id, genderObj?.code);
      Object.assign(this.form, res.prefill);
      this.form.jan_aadhaar_sync_mode = res.mode;
      this.form.id_doc_type = 'JAN_AADHAAR';
      this.form.id_doc_number = res.prefill.jan_aadhaar_id;
      this.form.langgraph_thread_id = res.thread_id;
      this.autoFillStatus.set('Jan Aadhaar Auto-Filled ✓');
      this.autoFillDone.set(true);
      this.showAutoFillPanel.set(false);
      await this.recalculateFee();
      await this.saveStepDraft(this.activeTab(), 'personal');
      this.setBanner('Your details were filled from Jan Aadhaar and saved! Check Tabs 1-3 and capture your photo.');
    } catch (err: any) {
      this.setBanner(err?.error?.detail || 'Could not fetch Jan Aadhaar details', true);
    } finally {
      this.busy.set(false);
    }
  }

  async onJanAadhaarFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this.busy.set(true);
    try {
      const presign = await this.api.presignUpload('JAN_AADHAAR', file.name, file.type || 'application/pdf');
      const up = await this.api.uploadToPresignedUrl(presign.upload_url, file);
      const docMeta = {
        doc_category: 'JAN_AADHAAR',
        file_name: file.name,
        mime_type: file.type || 'application/pdf',
        file_size_bytes: up.size_bytes,
        sha256_checksum: up.sha256_checksum,
        storage_key: up.storage_key,
      };
      if (this.otrNumber()) {
        await this.api.registerOtrDocument(docMeta);
        await this.loadExistingOtr();
      } else {
        this.addPendingDoc(docMeta);
      }

      this.setBanner(`Uploaded "${file.name}". Reading Jan Aadhaar details with AI...`);
      const res = await this.api.parseOutOfStateDoc('JAN_AADHAAR', file.name, up.storage_key, this.form.jan_aadhaar_id || '');
      const p = res.prefill || {};
      if (p.id_number && /^\d{10}$/.test(String(p.id_number).trim())) {
        this.form.jan_aadhaar_id = String(p.id_number).trim();
        this.form.id_doc_number = this.form.jan_aadhaar_id;
      }
      this.applyParsedPrefill(p, res.thread_id);
      await this.recalculateFee();
      await this.saveStepDraft(this.activeTab(), 'personal');
      if (res.warning && !p.full_name && !p.id_number) {
        this.setBanner(res.warning, true);
      } else {
        this.autoFillStatus.set(`Jan Aadhaar Read (${res.execution_mode || 'AI'}) ✓`);
        this.autoFillDone.set(true);
        this.showAutoFillPanel.set(false);
        this.setBanner('Jan Aadhaar attachment read! You can also click "Fetch My Details" to sync official records.');
      }
    } catch (err: any) {
      this.setBanner(this.extractApiError(err, 'Could not read Jan Aadhaar attachment'), true);
    } finally {
      this.busy.set(false);
    }
  }

  async onOutStateFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    if (!this.form.id_doc_type) {
      this.setBanner('Please select an ID Card Type first.', true);
      return;
    }
    if (this.hasDocCategory(this.form.id_doc_type)) {
      this.setBanner(`${this.form.id_doc_type} is already uploaded. Each document type is allowed once.`, true);
      return;
    }
    const errMsg = this.validateClientFile(file, 'DOC');
    if (errMsg) {
      this.setBanner(errMsg, true);
      return;
    }
    this.busy.set(true);
    try {
      const presign = await this.api.presignUpload(this.form.id_doc_type, file.name, file.type || 'application/pdf', file.size);
      const up = await this.api.uploadToPresignedUrl(presign.upload_url, file);
      this.pendingOutStateFile = { file, storage_key: presign.storage_key };
      const docMeta = {
        doc_category: this.form.id_doc_type,
        file_name: file.name,
        mime_type: file.type || 'application/pdf',
        file_size_bytes: up.size_bytes,
        sha256_checksum: up.sha256_checksum,
        storage_key: up.storage_key,
      };
      if (this.otrNumber()) {
        await this.api.registerOtrDocument(docMeta);
        await this.loadExistingOtr();
      } else {
        this.addPendingDoc(docMeta);
      }
      this.setBanner(`Uploaded "${file.name}". Reading details from your attachment...`);
      await this.parseOutStateDoc();
    } catch (err: any) {
      this.setBanner(this.extractApiError(err, 'Could not upload or read attachment'), true);
      this.busy.set(false);
    }
  }

  private applyParsedPrefill(p: any, threadId?: string): void {
    if (!p) return;
    if (p.full_name) this.form.full_name = p.full_name;
    if (p.father_name) this.form.father_name = p.father_name;
    if (p.mother_name) this.form.mother_name = p.mother_name;
    if (p.dob) this.form.dob = p.dob;
    if (p.gender_id) this.form.gender_id = p.gender_id;
    if (p.id_number) this.form.id_doc_number = p.id_number;
    if (p.address_line1) this.form.address_line1 = p.address_line1;
    if (p.state_id) this.form.state_id = p.state_id;
    if (p.district_id) this.form.district_id = p.district_id;
    if (p.district_name) this.form.district_name_other = p.district_name;
    if (p.pincode) this.form.pincode = p.pincode;
    if (threadId) this.form.langgraph_thread_id = threadId;
  }

  async parseOutStateDoc(): Promise<void> {
    if (!this.pendingOutStateFile && !this.ocrHintText.trim()) {
      this.setBanner('Please upload your ID card photo/PDF first (or enter an ID number hint).', true);
      return;
    }
    this.busy.set(true);
    try {
      const res = await this.api.parseOutOfStateDoc(
        this.form.id_doc_type,
        this.pendingOutStateFile?.file.name || `${this.form.id_doc_type}.pdf`,
        this.pendingOutStateFile?.storage_key,
        this.ocrHintText
      );
      this.applyParsedPrefill(res.prefill, res.thread_id);
      await this.recalculateFee();
      await this.saveStepDraft(this.activeTab(), 'personal');
      if (res.warning) {
        this.autoFillStatus.set('Partial / Manual Check Needed');
        this.autoFillDone.set(true);
        this.setBanner(res.warning, true);
        this.addOtrSetupAssistantMessage(`The ID reader extracted some details, but manual review is needed: ${res.warning} Check the OTR fields on the right and complete anything missing.`);
      } else {
        this.autoFillStatus.set(`ID Details Filled (${res.execution_mode || 'AI'}) ✓`);
        this.autoFillDone.set(true);
        this.showAutoFillPanel.set(false);
        this.setBanner('Your ID details were extracted from the attachment! Please verify all boxes and capture your photo.');
        this.addOtrSetupAssistantMessage('The ID reader filled supported OTR fields on the right. Please verify every value and add your photo, address, and bank details before saving.');
      }
    } catch (err: any) {
      this.setBanner(this.extractApiError(err, 'Could not read ID document'), true);
    } finally {
      this.busy.set(false);
    }
  }

  isAiPhotoCheckEnabled(): boolean {
    return this.brandingSvc.branding().ai_photo_check_enabled !== false;
  }

  hasDocCategory(category: string): boolean {
    const target = (category || '').toUpperCase().trim();
    if (!target) return false;
    return this.allCombinedDocuments().some((d) => String(d.doc_category || '').toUpperCase().trim() === target);
  }

  hasPhotoAlreadyUploaded(): boolean {
    return !!String(this.form.photo_storage_key || '').trim() || this.hasDocCategory('LIVE_PHOTO');
  }

  formatBytes(bytes: number): string {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  validateClientFile(file: File, kind: 'PHOTO' | 'DOC'): string | null {
    if (!file || file.size <= 0) {
      return 'Selected file is empty.';
    }
    const nameLower = (file.name || '').toLowerCase();
    const mimeLower = (file.type || '').toLowerCase();
    if (kind === 'PHOTO') {
      const okType =
        ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mimeLower) ||
        /\.(jpe?g|png|webp)$/.test(nameLower);
      if (!okType) {
        return 'Student Photo must be JPG, JPEG, PNG, or WEBP format.';
      }
      if (file.size > 2 * 1024 * 1024) {
        return `Student Photo (${this.formatBytes(file.size)}) exceeds the 2 MB maximum limit.`;
      }
      return null;
    }
    const okDocType =
      ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mimeLower) ||
      /\.(pdf|jpe?g|png|webp)$/.test(nameLower);
    if (!okDocType) {
      return 'Document must be PDF, JPG, JPEG, PNG, or WEBP format.';
    }
    if (file.size > 5 * 1024 * 1024) {
      return `Document (${this.formatBytes(file.size)}) exceeds the 5 MB maximum limit.`;
    }
    return null;
  }

  private async compressPhotoForFastUpload(
    blob: Blob,
    filename: string,
    mimeType: string
  ): Promise<{ blob: Blob; filename: string; mimeType: string }> {
    // Fast skip for already compact images (< 60 KB)
    if (blob.size <= 60 * 1024 || typeof createImageBitmap === 'undefined') {
      return { blob, filename, mimeType };
    }
    try {
      const bitmap = await createImageBitmap(blob);
      const maxDim = 480;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(80, Math.round(bitmap.width * scale));
      const h = Math.max(80, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        return { blob, filename, mimeType };
      }
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      const outBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (outBlob && outBlob.size > 0 && outBlob.size < blob.size) {
        const base = (filename || 'photo').replace(/\.[^.]+$/, '');
        return { blob: outBlob, filename: `${base}.jpg`, mimeType: 'image/jpeg' };
      }
    } catch {
      // Fallback to original blob
    }
    return { blob, filename, mimeType };
  }

  async onPhotoFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    if (this.hasPhotoAlreadyUploaded()) {
      this.setBanner('Student Photo is already uploaded (allowed once).', true);
      return;
    }
    const errMsg = this.validateClientFile(file, 'PHOTO');
    if (errMsg) {
      this.setBanner(errMsg, true);
      return;
    }
    const fast = await this.compressPhotoForFastUpload(file, file.name, file.type || 'image/jpeg');
    await this.processAndUploadPhoto(fast.blob, fast.filename, fast.mimeType);
  }

  async captureSyntheticDemoPhoto(): Promise<void> {
    if (this.hasPhotoAlreadyUploaded()) {
      this.setBanner('Student Photo is already uploaded (allowed once).', true);
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 240;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#e0e7ff';
    ctx.fillRect(0, 0, 240, 240);
    ctx.fillStyle = '#312e81';
    ctx.beginPath();
    ctx.arc(120, 95, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(65, 150, 110, 70);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
    await this.processAndUploadPhoto(blob, 'live_capture.png', 'image/png');
  }

  private async processAndUploadPhoto(blob: Blob, filename: string, mimeType: string): Promise<void> {
    this.cancelPendingPhoto();
    const startTs = performance.now();
    const steps: { key: string; label: string; status: 'pending' | 'running' | 'done' | 'error'; timeMs?: number }[] = [
      { key: 'precheck', label: 'Browser Photo Quality Check', status: 'running' },
      { key: 'ai', label: 'AI Portrait Inspection', status: 'pending' },
      { key: 'upload', label: 'Encrypted Vault Upload & Save', status: 'pending' },
    ];
    const tickProgress = (percent: number, stepLabel: string, active = true) => {
      const elapsedSec = `${((performance.now() - startTs) / 1000).toFixed(1)}s`;
      this.photoProgress.set({
        active,
        percent,
        stepLabel,
        elapsedSec,
        steps: steps.map((s) => ({ ...s })),
      });
    };
    const timer = setInterval(() => {
      const cur = this.photoProgress();
      if (cur && cur.active) {
        this.photoProgress.set({
          ...cur,
          elapsedSec: `${((performance.now() - startTs) / 1000).toFixed(1)}s`,
        });
      }
    }, 100);

    try {
      tickProgress(15, 'Running fast browser photo check...');
      if (!this.brandingSvc.branding()?.portal_name) {
        await this.brandingSvc.loadBranding();
      }
      const s1 = performance.now();
      const localCheck = await this.webAi.precheckPhotoBlob(blob);
      steps[0].status = 'done';
      steps[0].timeMs = Math.max(1, Math.round(performance.now() - s1));
      this.photoCheck.set(localCheck);

      if (!this.isAiPhotoCheckEnabled()) {
        steps[1].status = 'done';
        steps[1].timeMs = 0;
        steps[2].status = 'running';
        tickProgress(65, 'Uploading photo to vault...');
        const s3 = performance.now();
        await this.finalizePhotoUpload(blob, filename, mimeType);
        steps[2].status = 'done';
        steps[2].timeMs = Math.max(1, Math.round(performance.now() - s3));
        tickProgress(100, 'Photo uploaded & saved ✓', false);
        this.setBanner(`Photo uploaded in ${((performance.now() - startTs) / 1000).toFixed(1)}s (AI Photo Check is OFF).`);
        return;
      }

      this.photoInspecting.set(true);
      steps[1].status = 'running';
      tickProgress(45, 'Analyzing photo...');
      const s2 = performance.now();
      const aiInspection = await this.api.inspectStudentPhoto(blob, filename);
      steps[1].timeMs = Math.max(1, Math.round(performance.now() - s2));
      if (!aiInspection.ai_enabled) {
        if (!aiInspection.is_valid_profile_photo) {
          steps[1].status = 'error';
          tickProgress(45, 'Invalid photo file', false);
          this.setBanner(aiInspection.whats_in_pic || 'Please upload a valid image file.', true);
          return;
        }
        steps[1].status = 'done';
        steps[2].status = 'running';
        tickProgress(70, 'Uploading photo to vault...');
        const s3 = performance.now();
        await this.finalizePhotoUpload(blob, filename, mimeType);
        steps[2].status = 'done';
        steps[2].timeMs = Math.max(1, Math.round(performance.now() - s3));
        tickProgress(100, 'Photo uploaded & saved ✓', false);
        this.setBanner(`Photo uploaded directly in ${((performance.now() - startTs) / 1000).toFixed(1)}s.`);
        return;
      }

      steps[1].status = 'done';
      const previewObjectUrl = URL.createObjectURL(blob);
      this.pendingPhotoDraft.set({
        blob,
        filename,
        mimeType,
        previewObjectUrl,
        localCheck,
        aiInspection,
      });
      tickProgress(75, 'Waiting for your confirmation below', false);
      this.setBanner(
        aiInspection.is_valid_profile_photo
          ? `Photo checked in ${((performance.now() - startTs) / 1000).toFixed(1)}s. Please confirm below that this is your student profile photo.`
          : 'AI flagged an issue in this picture. Review below and confirm or choose another photo.',
        !aiInspection.is_valid_profile_photo
      );
    } catch (err: any) {
      steps.forEach((s) => {
        if (s.status === 'running') s.status = 'error';
      });
      tickProgress(0, 'Photo check failed', false);
      this.setBanner(this.extractApiError(err, 'Could not inspect photo.'), true);
    } finally {
      clearInterval(timer);
      this.photoInspecting.set(false);
    }
  }

  async confirmPendingPhoto(): Promise<void> {
    const draft = this.pendingPhotoDraft();
    if (!draft) return;
    this.busy.set(true);
    const uploadStart = performance.now();
    const cur = this.photoProgress();
    if (cur) {
      const updatedSteps = cur.steps.map((s) => (s.key === 'upload' ? { ...s, status: 'running' as const } : s));
      this.photoProgress.set({ ...cur, active: true, percent: 85, stepLabel: 'Uploading photo to encrypted vault...', steps: updatedSteps });
    }
    try {
      await this.finalizePhotoUpload(draft.blob, draft.filename, draft.mimeType);
      const upMs = Math.max(1, Math.round(performance.now() - uploadStart));
      const doneCur = this.photoProgress();
      if (doneCur) {
        const doneSteps = doneCur.steps.map((s) =>
          s.key === 'upload' ? { ...s, status: 'done' as const, timeMs: upMs } : s
        );
        this.photoProgress.set({
          active: false,
          percent: 100,
          stepLabel: 'Photo saved to OTR ✓',
          elapsedSec: `${(upMs / 1000).toFixed(1)}s`,
          steps: doneSteps,
        });
      }
      this.cancelPendingPhoto();
      this.setBanner(`Confirmed! Your student profile photo is saved (${(upMs / 1000).toFixed(1)}s) ✓`);
    } catch (err: any) {
      this.setBanner(this.extractApiError(err, 'Failed to save confirmed photo.'), true);
    } finally {
      this.busy.set(false);
    }
  }

  cancelPendingPhoto(): void {
    const prev = this.pendingPhotoDraft();
    if (prev?.previewObjectUrl) {
      URL.revokeObjectURL(prev.previewObjectUrl);
    }
    this.pendingPhotoDraft.set(null);
  }

  private async finalizePhotoUpload(blob: Blob, filename: string, mimeType: string): Promise<void> {
    const presign = await this.api.presignUpload('LIVE_PHOTO', filename, mimeType, blob.size);
    const up = await this.api.uploadToPresignedUrl(presign.upload_url, blob);
    this.form.photo_storage_key = up.storage_key;
    this.photoPreviewUrl.set(presign.download_url);
    if (this.otrNumber()) {
      await this.api.registerOtrDocument({
        doc_category: 'LIVE_PHOTO',
        file_name: filename,
        mime_type: mimeType,
        file_size_bytes: up.size_bytes,
        sha256_checksum: up.sha256_checksum,
        storage_key: up.storage_key,
      });
      await this.loadExistingOtr();
    } else {
      this.addPendingDoc({
        doc_category: 'LIVE_PHOTO',
        file_name: filename,
        mime_type: mimeType,
        file_size_bytes: up.size_bytes,
        sha256_checksum: up.sha256_checksum,
        storage_key: up.storage_key,
      });
    }
    await this.saveStepDraft(this.activeTab(), 'personal');
  }

  async uploadSupportingDoc(event: Event, category: string, fromOtrProfile = false): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (!fromOtrProfile && this.currentCourseStreamApplication()) {
      input.value = '';
      this.setBanner('This submitted application is read-only. You can update OTR documents from OTR Details.', true);
      return;
    }
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    if (this.hasDocCategory(category)) {
      this.setBanner(`${category} is already uploaded. Each document type is allowed only once.`, true);
      return;
    }
    const errMsg = this.validateClientFile(file, 'DOC');
    if (errMsg) {
      this.setBanner(errMsg, true);
      return;
    }
    const startTs = performance.now();
    this.docUploadProgress.set({ active: true, percent: 25, stepLabel: `Uploading "${file.name}"...`, elapsedSec: '0.0s' });
    const timer = setInterval(() => {
      const cur = this.docUploadProgress();
      if (cur && cur.active) {
        this.docUploadProgress.set({ ...cur, elapsedSec: `${((performance.now() - startTs) / 1000).toFixed(1)}s` });
      }
    }, 100);
    try {
      const presign = await this.api.presignUpload(category, file.name, file.type || 'application/pdf', file.size);
      this.docUploadProgress.set({ active: true, percent: 60, stepLabel: 'Encrypting & storing file...', elapsedSec: `${((performance.now() - startTs) / 1000).toFixed(1)}s` });
      const up = await this.api.uploadToPresignedUrl(presign.upload_url, file);
      const docMeta = {
        doc_category: category,
        file_name: file.name,
        mime_type: file.type || 'application/pdf',
        file_size_bytes: up.size_bytes,
        sha256_checksum: up.sha256_checksum,
        storage_key: up.storage_key,
      };
      if (this.otrNumber()) {
        this.docUploadProgress.set({ active: true, percent: 85, stepLabel: 'Saving document to OTR Vault...', elapsedSec: `${((performance.now() - startTs) / 1000).toFixed(1)}s` });
        await this.api.registerOtrDocument(docMeta);
        await this.loadExistingOtr();
        await this.saveStepDraft(this.activeTab(), 'documents');
        this.setBanner(`"${file.name}" saved in your Documents Tab (${((performance.now() - startTs) / 1000).toFixed(1)}s).`);
      } else {
        this.addPendingDoc(docMeta);
        await this.saveStepDraft(this.activeTab(), 'documents');
        this.setBanner(`"${file.name}" uploaded and saved in draft (${((performance.now() - startTs) / 1000).toFixed(1)}s).`);
      }
      this.docUploadProgress.set({ active: false, percent: 100, stepLabel: `"${file.name}" uploaded ✓`, elapsedSec: `${((performance.now() - startTs) / 1000).toFixed(1)}s` });
    } catch (err: any) {
      this.docUploadProgress.set({ active: false, percent: 0, stepLabel: 'Upload failed', elapsedSec: `${((performance.now() - startTs) / 1000).toFixed(1)}s` });
      this.setBanner(this.extractApiError(err, 'Could not upload document.'), true);
    } finally {
      clearInterval(timer);
    }
  }

  async saveOtrMaster(): Promise<void> {
    const errs = validateOtrFormClient(this.form, this.isRajasthanStateSelected(), this.masters()?.validation_rules ?? []);
    const firstKey = Object.keys(errs)[0];
    if (firstKey) {
      this.setBanner(errs[firstKey], true);
      if (['address_line1', 'district_id', 'district_name_other', 'pincode'].includes(firstKey)) this.setTabAndSyncUrl('address');
      else if (['bank_ifsc', 'bank_account_number'].includes(firstKey)) this.setTabAndSyncUrl('bank');
      else this.setTabAndSyncUrl('personal');
      return;
    }
    this.busy.set(true);
    const continueToAi = this.returnToApplyAiAfterOtr() || this.activeSection() === 'apply-ai';
    try {
      const payload = { ...this.form, initial_documents: this.pendingDocsSignal() };
      const res = await this.api.saveMyOtr(payload);
      this.pendingDocsSignal.set([]);
      this.otrNumber.set(res.otr_number);
      this.auth.setOtrNumber(res.otr_number);
      await this.loadExistingOtr();
      await this.refreshSubmissionCaptcha();
      await this.saveStepDraft(this.activeTab(), this.activeTab());
      this.setBanner(`${res.message} (OTR: ${res.otr_number})`);
      if (this.returnToApplyAiAfterOtr()) {
        await this.router.navigate(['/student'], { queryParams: { view: 'apply-ai' } });
      } else if (continueToAi) {
        await this.initApplyWithAiFlow(true);
      }
    } catch (err: any) {
      this.setBanner(this.extractApiError(err, 'Please fill all required (*) boxes correctly.'), true);
    } finally {
      this.busy.set(false);
    }
  }

  async onConsentCheckboxClick(event: Event): Promise<void> {
    event.preventDefault();
    if (this.currentCourseStreamApplication()) return;
    if (this.consentChecked()) {
      this.consentChecked.set(false);
      if (!(await this.saveStepDraft('preview', 'preview', true))) {
        this.consentChecked.set(true);
      }
      return;
    }
    void this.recalculateFee();
    this.showConsentVerifyModal.set(true);
  }

  async confirmConsentPrompt(): Promise<void> {
    if (this.currentCourseStreamApplication()) return;
    if (!this.isAllReadyToSubmit()) {
      this.setBanner('Please complete all required checks before confirming declaration.', true);
      return;
    }
    this.consentChecked.set(true);
    if (!(await this.saveStepDraft('preview', 'preview', true))) {
      this.consentChecked.set(false);
      return;
    }
    this.showConsentVerifyModal.set(false);
    this.setBanner('Basic verification passed & Student Consent confirmed ✓');
  }

  async fixReadinessCheck(check: { tab: TabKey; label: string }): Promise<void> {
    this.showConsentVerifyModal.set(false);
    if (this.activeSection() !== 'form') {
      await this.router.navigate(['/student']);
    }
    await this.selectTab(check.tab);
    if (check.tab === 'subjects') {
      this.setBanner(`Please fix "${check.label}" in Course & Fee, then confirm consent again.`);
    }
  }

  async runPreviewValidateWithAi(): Promise<void> {
    if (this.currentCourseStreamApplication()) return;
    this.previewAiProgress.set([]);
    this.previewAiBusy.set(true);
    try {
      const res = await this.api.validatePreviewWithAiStream(
        {
          form_data: { ...this.form },
          course_id: Number(this.selectedCourseId) || null,
          stream_id: Number(this.selectedStreamId) || null,
          subject_ids: this.selectedSubjectIds(),
          doc_count: this.allCombinedDocuments().length,
        },
        this.auth.token(),
        (progress) => this.previewAiProgress.update((steps) => [...steps, progress])
      );
      this.previewAiResult.set(res);
      if (!(await this.saveStepDraft('preview', 'preview', true))) return;
      this.setBanner(
        res.status === 'PASS'
          ? 'AI Validation passed all readiness & domain checks ✓'
          : 'AI Validation flagged items needing attention — please review the report below.',
        res.status !== 'PASS'
      );
    } catch (err: any) {
      this.setBanner(err instanceof Error ? err.message : this.extractApiError(err, 'Could not run AI validation right now.'), true);
    } finally {
      this.previewAiBusy.set(false);
    }
  }

  openSubmitConfirmModal(): void {
    if (this.currentCourseStreamApplication()) return;
    if (!this.isAllReadyToSubmit()) {
      const missing = this.readinessChecklist().find((c) => !c.complete);
      this.setBanner(`Please complete all required steps before submitting (Check ${missing?.label || 'incomplete step'}).`, true);
      if (missing) void this.selectTab(missing.tab);
      return;
    }
    if (!this.consentChecked()) {
      this.setBanner('Please tick the Student Consent & Declaration checkbox before submitting.', true);
      return;
    }
    if (this.previewAiResult()?.status !== 'PASS') {
      this.setBanner('Run Smart Pre-Submission AI Validation and resolve all flagged items before submitting.', true);
      return;
    }
    this.showSubmitConfirmModal.set(true);
  }

  async confirmAndSubmitApplication(): Promise<void> {
    this.showSubmitConfirmModal.set(false);
    await this.submitCourseApplication();
  }

  async submitCourseApplication(submissionMode: 'AI' | 'SELF' = 'SELF'): Promise<boolean> {
    if (!this.otrNumber()) {
      this.setBanner('Save your OTR profile before submitting a course application.', true);
      return false;
    }
    if (this.currentCourseStreamApplication()) {
      this.setBanner('You already have an active application for this course and stream in the current academic year.', true);
      return false;
    }
    if (!this.consentChecked()) {
      this.setBanner('Please confirm the Student Consent & Declaration before submitting.', true);
      return false;
    }
    if (!this.submissionCaptcha() || !this.captchaAnswer().trim()) {
      this.setBanner('Complete the CAPTCHA security check before submitting.', true);
      return false;
    }
    const errs = validateOtrFormClient(this.form, this.isRajasthanStateSelected(), this.masters()?.validation_rules ?? []);
    const firstKey = Object.keys(errs)[0];
    if (firstKey) {
      this.setBanner(errs[firstKey], true);
      if (['address_line1', 'district_id', 'district_name_other', 'pincode'].includes(firstKey)) this.setTabAndSyncUrl('address');
      else if (['bank_ifsc', 'bank_account_number'].includes(firstKey)) this.setTabAndSyncUrl('bank');
      else this.setTabAndSyncUrl('personal');
      return false;
    }
    this.busy.set(true);
    try {
      // Only create/update OTR when student has no locked UNDER_REVIEW/APPROVED application
      if (this.form.photo_storage_key && this.form.full_name && (!this.otrNumber() || !this.isOtrLocked())) {
        const otrRes = await this.api.saveMyOtr({ ...this.form, initial_documents: this.pendingDocsSignal() });
        this.pendingDocsSignal.set([]);
        this.otrNumber.set(otrRes.otr_number);
        this.auth.setOtrNumber(otrRes.otr_number);
      }
      const aiResult = await this.api.validatePreviewWithAi({
        form_data: { ...this.form },
        course_id: Number(this.selectedCourseId) || null,
        stream_id: Number(this.selectedStreamId) || null,
        subject_ids: this.selectedSubjectIds(),
        doc_count: this.allCombinedDocuments().length,
      });
      this.previewAiResult.set(aiResult);
      if (!(await this.saveStepDraft('preview', 'preview', true))) return false;
      if (aiResult.status !== 'PASS') {
        this.setBanner('Smart Pre-Submission AI Validation must pass before submission. Review the flagged checks and try again.', true);
        return false;
      }
      const res = await this.api.submitApplication({
        course_id: Number(this.selectedCourseId),
        stream_id: Number(this.selectedStreamId),
        academic_year: this.masters()?.academic_year || '2027-2028',
        subject_ids: this.selectedSubjectIds(),
        submission_mode: submissionMode,
        submit_final: true,
        consent_checked: this.consentChecked(),
        captcha_id: this.submissionCaptcha()?.captcha_id,
        captcha_answer: this.captchaAnswer().trim(),
      });
      await this.loadExistingOtr();
      await this.loadApplications();
      await this.saveStepDraft('preview', 'preview');
      this.setBanner(`Application sent for Human Operator Review! Form No: ${res.application_no}. Total Fee: ₹${res.total_fee}.`);
      this.submissionCaptcha.set(null);
      this.captchaAnswer.set('');
      return true;
    } catch (err: any) {
      this.setBanner(this.extractApiError(err, 'Could not submit form. Check if profile is saved and form window is open.'), true);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async downloadReceipt(appId: string, appNo: string): Promise<void> {
    const token = this.auth.token();
    const resp = await fetch(resolveApiUrl(`/api/v1/applications/${appId}/receipt`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${appNo}_receipt.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async downloadOtrQrCard(): Promise<void> {
    try {
      const response = await fetch(resolveApiUrl('/api/v1/otr/me/qr-card-pdf'), {
        headers: { Authorization: `Bearer ${this.auth.token()}` },
      });
      if (!response.ok) {
        throw new Error((await response.text()) || `Download failed (${response.status})`);
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${this.otrNumber()}_qr_card.pdf`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      this.setBanner(error instanceof Error ? error.message : 'Could not download the OTR QR card.', true);
    }
  }

  async downloadOtrDetailsPdf(): Promise<void> {
    try {
      const blob = await this.fetchOtrDetailsPdf();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${this.otrNumber()}_details.pdf`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      this.setBanner(error instanceof Error ? error.message : 'Could not download the OTR details PDF.', true);
    }
  }

  async printOtrDetails(): Promise<void> {
    const printWindow = window.open('about:blank', '_blank');
    if (!printWindow) {
      this.setBanner('Allow pop-ups to open the printable OTR details PDF.', true);
      return;
    }
    try {
      const blob = await this.fetchOtrDetailsPdf();
      const url = URL.createObjectURL(blob);
      printWindow.addEventListener(
        'load',
        () => {
          printWindow.focus();
          printWindow.print();
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        },
        { once: true }
      );
      printWindow.location.href = url;
    } catch (error) {
      printWindow.close();
      this.setBanner(error instanceof Error ? error.message : 'Could not open the printable OTR details PDF.', true);
    }
  }

  private async fetchOtrDetailsPdf(): Promise<Blob> {
    const response = await fetch(resolveApiUrl('/api/v1/otr/me/profile-pdf'), {
      headers: { Authorization: `Bearer ${this.auth.token()}` },
    });
    if (!response.ok) {
      throw new Error((await response.text()) || `Download failed (${response.status})`);
    }
    return response.blob();
  }

  async downloadApplicationForm(appId: string, appNo: string): Promise<void> {
    try {
      const resp = await fetch(resolveApiUrl(`/api/v1/applications/${appId}/form-pdf`), {
        headers: { Authorization: `Bearer ${this.auth.token()}` },
      });
      if (!resp.ok) {
        throw new Error((await resp.text()) || `Download failed (${resp.status})`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${appNo}_application.pdf`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      this.setBanner(error instanceof Error ? error.message : 'Could not download the application PDF.', true);
    }
  }

  resetStudentChat(): void {
    this.chatMessages.set([
      {
        id: Date.now(),
        role: 'assistant',
        content:
          'Chat cleared! Ask me about your **OTR profile**, **address**, **bank details**, **uploaded documents**, **submitted applications**, or enter your **Date of Birth** to see open courses.',
        time: 'Now',
        quick_replies: [
          'Show my profile & OTR details',
          'Which courses are open for me right now?',
          'Show my submitted forms & status',
        ],
      },
    ]);
  }

  formatChatMessage(text: string): string {
    const escaped = (text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return escaped
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 rounded bg-slate-100 text-indigo-700 text-[11px]">$1</code>')
      .replace(/\n/g, '<br>');
  }

  sendChatPrompt(promptText: string): void {
    this.ragQuery = promptText;
    void this.askStudentRag();
  }

  checkOpenCoursesByDob(): void {
    if (!this.chatDobInput) return;
    this.sendChatPrompt(`My DOB is ${this.chatDobInput}, show list of open courses for me`);
  }

  applyAiMessages = signal<{ id: number; role: 'user' | 'assistant'; content: string; quick_replies?: string[] }[]>([]);
  applyAiSplit = signal(58);
  applyAiInput = '';
  applyAiBusy = signal(false);
  applyAiOtrSetupStarted = signal(false);
  applyAiSuggestedCourses = signal<any[]>([]);
  applyAiValidation = signal<any | null>(null);
  private applyAiInitialized = false;
  private isApplyAiSplitDragging = false;

  isOtrAiSplit(): boolean {
    return this.activeSection() === 'otr' ||
      (this.activeSection() === 'apply-ai' && !this.otrNumber() && this.applyAiOtrSetupStarted());
  }

  setApplyAiSplit(value: number | string): void {
    const split = Number(value);
    if (Number.isFinite(split)) {
      this.applyAiSplit.set(Math.min(70, Math.max(30, Math.round(split))));
    }
  }

  private activeSplitWorkspaceEl: HTMLElement | null = null;
  private windowMoveListener = (ev: PointerEvent) => this.moveApplyAiSplitDrag(ev);
  private windowUpListener = (ev: PointerEvent) => this.endApplyAiSplitDrag(ev);

  startApplyAiSplitDrag(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    this.isApplyAiSplitDragging = true;
    const handle = event.currentTarget;
    if (handle instanceof HTMLElement) {
      this.activeSplitWorkspaceEl = handle.parentElement;
      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        // Fallback to window listeners below
      }
    }
    window.addEventListener('pointermove', this.windowMoveListener);
    window.addEventListener('pointerup', this.windowUpListener);
  }

  moveApplyAiSplitDrag(event: PointerEvent): void {
    if (!this.isApplyAiSplitDragging) return;
    const handle = event.currentTarget;
    const workspace = (handle instanceof HTMLElement ? handle.parentElement : null) || this.activeSplitWorkspaceEl;
    if (!workspace) return;
    const bounds = workspace.getBoundingClientRect();
    if (bounds.width <= 0) return;
    this.setApplyAiSplit(((event.clientX - bounds.left) / bounds.width) * 100);
  }

  endApplyAiSplitDrag(event: PointerEvent): void {
    this.isApplyAiSplitDragging = false;
    this.activeSplitWorkspaceEl = null;
    window.removeEventListener('pointermove', this.windowMoveListener);
    window.removeEventListener('pointerup', this.windowUpListener);
    const handle = event.currentTarget;
    if (handle instanceof HTMLElement && handle.hasPointerCapture?.(event.pointerId)) {
      try {
        handle.releasePointerCapture(event.pointerId);
      } catch {
        // ignore
      }
    }
  }

  adjustApplyAiSplitByKeyboard(event: KeyboardEvent): void {
    let next = this.applyAiSplit();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next -= 2;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next += 2;
    else if (event.key === 'Home') next = 30;
    else if (event.key === 'End') next = 70;
    else return;
    event.preventDefault();
    this.setApplyAiSplit(next);
  }

  applyAiRequiredDocumentRequirements(): CourseDocumentRequirement[] {
    return this.applyAiDocumentRequirements().filter((requirement) => requirement.is_mandatory);
  }

  private selectFirstMissingApplyAiDocumentRequirement(): void {
    const firstMissingRequirement = this.applyAiRequiredDocumentRequirements().find(
      (requirement) => !this.hasApplyAiRequiredDocument(requirement)
    );
    if (firstMissingRequirement) this.applyAiChatDocCategory = firstMissingRequirement.doc_category;
  }

  applyAiDocumentRequirements(): CourseDocumentRequirement[] {
    const courseId = Number(this.selectedCourseId) || null;
    return (this.masters()?.course_document_requirements ?? []).filter(
      (requirement) =>
        (requirement.course_id === null || requirement.course_id === courseId)
    );
  }

  hasApplyAiRequiredDocument(requirement: CourseDocumentRequirement): boolean {
    const category = requirement.doc_category.toUpperCase().trim();
    return this.hasDocCategory(category) || (category.startsWith('MARKSHEET') && this.hasDocCategory('MARKSHEET'));
  }

  hasApplyAiChatDocCategory(): boolean {
    const category = this.applyAiChatDocCategory.toUpperCase().trim();
    const requirement = this.applyAiDocumentRequirements().find(
      (item) => item.doc_category.toUpperCase().trim() === category
    );
    return requirement ? this.hasApplyAiRequiredDocument(requirement) : this.hasDocCategory(category);
  }

  isApplyAiDocumentSkipped(requirement: CourseDocumentRequirement): boolean {
    return this.skippedApplyAiDocumentCategories().includes(requirement.doc_category.toUpperCase().trim());
  }

  skipApplyAiDocument(requirement: CourseDocumentRequirement, skip: boolean): void {
    if (requirement.is_mandatory) {
      this.setBanner(`${requirement.doc_label} is mandatory and cannot be skipped.`, true);
      return;
    }
    const category = requirement.doc_category.toUpperCase().trim();
    this.skippedApplyAiDocumentCategories.update((categories) =>
      skip ? [...new Set([...categories, category])] : categories.filter((item) => item !== category)
    );
  }

  async uploadApplyAiChatDocument(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const previousCount = this.allCombinedDocuments().length;
    const category = this.applyAiChatDocCategory;
    await this.uploadSupportingDoc(event, category);
    if (this.allCombinedDocuments().length <= previousCount) return;
    this.skippedApplyAiDocumentCategories.update((categories) =>
      categories.filter((item) => item !== category.toUpperCase().trim())
    );

    this.applyAiMessages.update((messages) => [
      ...messages,
      {
        id: Date.now(),
        role: 'assistant',
        content: `${file.name} was saved under ${category}. I refreshed the document checks; it will be reused for this application.`,
      },
    ]);
    void this.refreshApplyAiValidationOnly();
  }

  askApplyAiRequiredDocuments(): void {
    const documentsSection = document.getElementById('apply-ai-documents');
    documentsSection?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    void this.sendApplyAiMessage('What required documents do I need to upload for this course?');
  }

  async initApplyWithAiFlow(forceReset = false): Promise<void> {
    if (!this.otrNumber()) return;
    if (this.applyAiInitialized && !forceReset) return;
    this.applyAiInitialized = true;
    if (forceReset) this.applyAiMessages.set([]);
    this.applyAiBusy.set(true);
    try {
      const res = await this.api.applyWithAiAssist({
        query: '__init__',
        selected_course_id: this.selectedCourseId || null,
        selected_stream_id: this.selectedStreamId || null,
        selected_subject_ids: this.selectedSubjectIds(),
        consent_checked: this.consentChecked(),
      });
      this.applyAiPatchAndReply(res, false);
      this.selectFirstMissingApplyAiDocumentRequirement();
    } finally {
      this.applyAiBusy.set(false);
    }
  }

  private applyAiPatchAndReply(res: any, saveDraftNow = true): void {
    if (res.suggested_courses) this.applyAiSuggestedCourses.set(res.suggested_courses);
    if (res.validation) this.applyAiValidation.set(res.validation);
    if (res.state_patch && !this.currentCourseStreamApplication()) {
      const p = res.state_patch;
      const previousSelection = JSON.stringify({
        course: this.selectedCourseId,
        stream: this.selectedStreamId,
        subjects: this.selectedSubjectIds(),
      });
      if (p.course_id) this.selectedCourseId = Number(p.course_id);
      if (p.stream_id) this.selectedStreamId = Number(p.stream_id);
      if (Array.isArray(p.subject_ids)) this.selectedSubjectIds.set(p.subject_ids.map((x: any) => Number(x)));
      const updatedSelection = JSON.stringify({
        course: this.selectedCourseId,
        stream: this.selectedStreamId,
        subjects: this.selectedSubjectIds(),
      });
      if (previousSelection !== updatedSelection) {
        this.resetApplicationSubmissionState();
        this.selectFirstMissingApplyAiDocumentRequirement();
      }
      void this.recalculateFee();
      if (saveDraftNow) void this.saveStepDraft('subjects', 'subjects');
    }
    this.applyAiMessages.update((list) => [
      ...list,
      {
        id: Date.now() + Math.floor(Math.random() * 100),
        role: 'assistant',
        content: res.answer || 'Updated your course application.',
        quick_replies: res.quick_replies || [],
      },
    ]);
    setTimeout(() => {
      const el = document.getElementById('apply-ai-chat-scroll');
      if (el) el.scrollTop = el.scrollHeight;
    }, 40);
  }

  async sendApplyAiMessage(preset?: string): Promise<void> {
    if (this.currentCourseStreamApplication()) return;
    const raw = (preset ?? this.applyAiInput).trim();
    if (!raw) return;
    if (!preset) this.applyAiInput = '';
    const sanitized = this.sanitizeApplyAiChatText(raw);
    const clean = sanitized.text;
    const hist = this.applyAiMessages().slice(-6).map((m) => ({
      role: m.role,
      content: this.sanitizeApplyAiChatText(m.content).text,
    }));
    this.applyAiMessages.update((list) => [...list, { id: Date.now(), role: 'user', content: clean }]);
    const mentionsJanAadhaar = /\bjan\s+aadhaar\b|जन\s*आधार/i.test(clean);
    const asksToUpload = /\b(upload|attach|document|file|marksheet|certificate)\b/i.test(clean);
    this.applyAiBusy.set(true);
    try {
      const res = await this.api.applyWithAiAssist({
        query: clean,
        selected_course_id: Number(this.selectedCourseId),
        selected_stream_id: Number(this.selectedStreamId),
        selected_subject_ids: this.selectedSubjectIds(),
        consent_checked: this.consentChecked(),
        history: hist,
      });
      this.applyAiPatchAndReply(res, true);
    } catch (err: any) {
      this.applyAiMessages.update((list) => [
        ...list,
        { id: Date.now() + 1, role: 'assistant', content: this.extractApiError(err, 'Could not process request.') },
      ]);
    } finally {
      this.applyAiBusy.set(false);
    }
    if (sanitized.removed || mentionsJanAadhaar || asksToUpload) {
      const guidance = [
      sanitized.removed ? 'I removed the private number before processing your message; it was not used for verification.' : '',
      mentionsJanAadhaar
        ? 'Jan Aadhaar verification or profile updates must be done from Review / Edit OTR using the secure Jan Aadhaar and OTP controls. Do not enter the number or OTP in chat.'
        : '',
      asksToUpload
        ? 'To upload a document, choose its type and select a file with Attach document below or Upload beside the requirement. Chat text cannot attach a file. Accepted formats are PDF, JPG, PNG, and WEBP, up to 5 MB.'
        : '',
      /\b12(th)?\b|class\s+12|srsec-12/i.test(clean)
        ? 'You can choose Class 12 and Hindi here; confirm the selected course and subject in the form.'
        : '',
      ].filter(Boolean).join(' ');
      this.applyAiMessages.update((list) => [
      ...list,
      { id: Date.now() + 2, role: 'assistant', content: guidance },
      ]);
    }
    if (asksToUpload) {
      document.getElementById('apply-ai-documents')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  private sanitizeApplyAiChatText(text: string): { text: string; removed: boolean } {
    const sanitized = text
      .replace(/\b\d{6,18}\b/g, '[private number removed]')
      .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[private ID removed]')
      .replace(/\b[A-Z]{4}0[A-Z0-9]{6}\b/gi, '[private bank code removed]');
    return { text: sanitized, removed: sanitized !== text };
  }

  applyAiPickCourse(sc: any): void {
    if (!sc?.eligible_by_age || this.currentCourseStreamApplication()) return;
    this.selectedCourseId = Number(sc.course_id);
    this.onApplyAiCourseSelect();
    void this.sendApplyAiMessage(`Apply for ${sc.course_code}`);
  }

  onApplyAiCourseSelect(): void {
    if (this.currentCourseStreamApplication()) return;
    const openStreams = this.openApplyAiStreams();
    if (!openStreams.some((stream) => stream.id === Number(this.selectedStreamId))) {
      this.selectedStreamId = openStreams[0]?.id ?? null;
    }
    this.onCourseChange(true);
    this.skippedApplyAiDocumentCategories.set([]);
    this.selectFirstMissingApplyAiDocumentRequirement();
    void this.refreshApplyAiValidationOnly();
  }

  onApplyAiStreamSelect(): void {
    if (this.currentCourseStreamApplication()) return;
    this.resetApplicationSubmissionState();
    void this.saveStepDraft('subjects', 'subjects');
    void this.refreshApplyAiValidationOnly();
  }

  async onApplyAiConsentChange(checked: boolean): Promise<void> {
    if (this.currentCourseStreamApplication()) return;
    const previous = this.consentChecked();
    this.consentChecked.set(checked);
    if (!(await this.saveStepDraft('preview', 'preview', true))) {
      this.consentChecked.set(previous);
    }
  }

  onApplyAiToggleSubject(id: number): void {
    this.toggleSubject(id);
    void this.refreshApplyAiValidationOnly();
  }

  selectAllApplyAiSubjects(): void {
    if (this.currentCourseStreamApplication()) return;
    this.selectedSubjectIds.set(this.courseSubjects().map((subject) => subject.id));
    this.resetApplicationSubmissionState();
    void this.recalculateFee();
    void this.saveStepDraft('subjects', 'subjects');
    void this.refreshApplyAiValidationOnly();
  }

  clearApplyAiSubjects(): void {
    if (this.currentCourseStreamApplication()) return;
    this.selectedSubjectIds.set([]);
    this.resetApplicationSubmissionState();
    void this.recalculateFee();
    void this.saveStepDraft('subjects', 'subjects');
    void this.refreshApplyAiValidationOnly();
  }

  openApplyAiCourses(): any[] {
    const availableIds = new Set(
      this.applyAiSuggestedCourses()
        .filter((course) => course.eligible_by_age && course.open_streams?.length)
        .map((course) => Number(course.course_id))
    );
    return (this.masters()?.courses ?? []).filter((course) => availableIds.has(course.id));
  }

  openApplyAiStreams(): any[] {
    const masters = this.masters();
    const courseId = Number(this.selectedCourseId);
    if (!masters || !courseId) return [];
    const openStreamIds = new Set(
      masters.schedules
        .filter((schedule) => schedule.course_id === courseId && schedule.is_currently_open)
        .map((schedule) => schedule.stream_id)
    );
    return masters.streams.filter((stream) => openStreamIds.has(stream.id));
  }

  private async refreshApplyAiValidationOnly(): Promise<void> {
    try {
      const res = await this.api.applyWithAiAssist({
        query: 'validate',
        selected_course_id: Number(this.selectedCourseId),
        selected_stream_id: Number(this.selectedStreamId),
        selected_subject_ids: this.selectedSubjectIds(),
        consent_checked: this.consentChecked(),
      });
      if (res.validation) this.applyAiValidation.set(res.validation);
      if (res.suggested_courses) this.applyAiSuggestedCourses.set(res.suggested_courses);
    } catch {
      // Ignore silent validation refresh failures
    }
  }

  openInClassicFormFromAi(): void {
    void this.saveStepDraft('subjects', 'subjects');
    this.router.navigate(['/student'], { queryParams: { tab: 'subjects' } });
  }

  async submitCourseFromApplyAi(): Promise<void> {
    const submitted = await this.submitCourseApplication('AI');
    if (!submitted) return;
    await this.refreshApplyAiValidationOnly();
    const latest = this.myApplications()[0];
    if (latest) {
      this.applyAiMessages.update((list) => [
        ...list,
        {
          id: Date.now() + 5,
          role: 'assistant',
          content: `🎉 **Application Sent for Human Review!**\n- **Application No:** ${latest.application_no}\n- **Status:** ${latest.status}\n- **Total Fee:** ₹${latest.total_fee}\n\nA human operator will review your application. Track the decision in **My Submitted Forms & Enrollment Number**; enrollment is issued after approval.`,
          quick_replies: ['Validate my form'],
        },
      ]);
    }
  }

  async askStudentRag(): Promise<void> {
    const clean = this.ragQuery.trim();
    if (!clean || clean.length < 2) return;
    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const historyPayload = this.chatMessages()
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    this.chatMessages.update((list) => [
      ...list,
      { id: Date.now(), role: 'user', content: clean, time: nowLabel },
    ]);
    this.ragQuery = '';
    this.ragBusy.set(true);
    try {
      const res = await this.api.askRag({
        query: clean,
        model_tier: this.ragTier,
        top_k: 4,
        dob: this.chatDobInput || undefined,
        history: historyPayload,
      });
      this.ragResult.set(res);
      this.chatMessages.update((list) => [
        ...list,
        {
          id: Date.now() + 1,
          role: 'assistant',
          content: res.answer || 'No response received.',
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          quick_replies: res.quick_replies || [],
          meta: res,
        },
      ]);
      setTimeout(() => {
        const el = document.getElementById('student-chat-scroll');
        if (el) el.scrollTop = el.scrollHeight;
      }, 40);
    } catch (err: any) {
      const errMsg = this.extractApiError(err, 'Unable to reach Admission Assistant right now.');
      this.chatMessages.update((list) => [
        ...list,
        { id: Date.now() + 1, role: 'assistant', content: `Sorry, ${errMsg}`, time: 'Error' },
      ]);
    } finally {
      this.ragBusy.set(false);
    }
  }
}
