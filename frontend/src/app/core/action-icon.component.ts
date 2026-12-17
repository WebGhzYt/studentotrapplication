import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';

export type ActionIconKind =
  | 'view'
  | 'edit'
  | 'delete'
  | 'restore'
  | 'ping'
  | 'download'
  | 'approve'
  | 'reject';

@Component({
  selector: 'app-action-icon',
  standalone: true,
  imports: [CommonModule],
  template: `
    <span class="relative inline-flex items-center group/tip">
      <button
        type="button"
        [title]="tooltip"
        [attr.aria-label]="tooltip"
        [disabled]="disabled"
        (click)="pressed.emit($event)"
        [class]="btnClass()"
        class="inline-flex items-center justify-center w-7 h-7 rounded-lg border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
      >
        @switch (kind) {
          @case ('view') {
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
              <circle cx="12" cy="12" r="3"/>
            </svg>
          }
          @case ('edit') {
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
            </svg>
          }
          @case ('delete') {
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
              <path d="M10 11v6"/>
              <path d="M14 11v6"/>
              <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
            </svg>
          }
          @case ('restore') {
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="1 4 1 10 7 10"/>
              <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
            </svg>
          }
          @case ('ping') {
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
            </svg>
          }
          @case ('download') {
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
          }
          @case ('approve') {
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
          }
          @case ('reject') {
            <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          }
        }
      </button>
      <span
        class="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-semibold whitespace-nowrap opacity-0 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100 transition-opacity z-30 shadow-sm"
      >
        {{ tooltip }}
      </span>
    </span>
  `,
})
export class ActionIconComponent {
  @Input({ required: true }) kind!: ActionIconKind;
  @Input({ required: true }) tooltip!: string;
  @Input() disabled = false;
  @Output() pressed = new EventEmitter<Event>();

  btnClass(): string {
    switch (this.kind) {
      case 'delete':
      case 'reject':
        return 'bg-red-600 border-red-700 text-white ring-1 ring-red-300 hover:bg-red-700 shadow-sm';
      case 'view':
      case 'edit':
      case 'restore':
      case 'approve':
      case 'ping':
      case 'download':
        return 'bg-red-50 border-red-500 text-red-600 ring-1 ring-red-200 hover:bg-red-600 hover:text-white shadow-sm';
    }
  }
}
