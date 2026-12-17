import { Component, Input } from '@angular/core';

@Component({
  selector: 'app-skeleton-loader',
  standalone: true,
  template: `
    <div role="status" aria-label="Loading content" aria-live="polite" class="animate-pulse space-y-4">
      <span class="sr-only">Loading content</span>
      @if (variant === 'portal') {
        <div class="h-24 rounded-2xl bg-slate-200"></div>
        <div class="grid gap-4 lg:grid-cols-3">
          <div class="space-y-4 lg:col-span-2">
            <div class="h-14 rounded-xl bg-slate-200"></div>
            <div class="h-72 rounded-2xl bg-slate-200"></div>
          </div>
          <div class="h-72 rounded-2xl bg-slate-200"></div>
        </div>
      } @else if (variant === 'table') {
        <div class="h-9 rounded-lg bg-slate-200"></div>
        @for (row of placeholderRows; track row) {
          <div class="grid grid-cols-5 gap-3 border-b border-slate-100 py-3">
            <div class="h-4 rounded bg-slate-200"></div>
            <div class="h-4 rounded bg-slate-200"></div>
            <div class="h-4 rounded bg-slate-200"></div>
            <div class="h-4 rounded bg-slate-200"></div>
            <div class="h-4 rounded bg-slate-200"></div>
          </div>
        }
      } @else {
        <div class="h-5 w-2/3 rounded bg-slate-200"></div>
        <div class="h-28 rounded-xl bg-slate-200"></div>
      }
    </div>
  `,
})
export class SkeletonLoaderComponent {
  @Input() variant: 'portal' | 'table' | 'card' = 'card';
  @Input() rows = 5;

  get placeholderRows(): number[] {
    return Array.from({ length: Math.max(1, this.rows) }, (_, index) => index);
  }
}
