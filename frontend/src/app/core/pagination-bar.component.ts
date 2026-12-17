import { Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-pagination-bar',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="flex flex-wrap items-center justify-between gap-3 pt-3 mt-3 border-t border-slate-200 text-xs text-slate-600">
      <div class="flex items-center gap-3">
        <span>
          Showing
          <strong>{{ total() === 0 ? 0 : (page() - 1) * pageSize() + 1 }}</strong>
          &ndash;
          <strong>{{ Math.min(page() * pageSize(), total()) }}</strong>
          of
          <strong>{{ total() }}</strong>
          rows
        </span>

        <label class="flex items-center gap-1.5">
          <span>Rows per page:</span>
          <select
            [ngModel]="pageSize()"
            (ngModelChange)="onPageSizeSelect($event)"
            class="px-2 py-1 border border-slate-300 rounded-lg bg-white text-xs font-semibold"
          >
            <option [ngValue]="5">5</option>
            <option [ngValue]="10">10</option>
            <option [ngValue]="25">25</option>
            <option [ngValue]="50">50</option>
          </select>
        </label>
      </div>

      <div class="flex items-center gap-1.5">
        <button
          type="button"
          (click)="pageChange.emit(1)"
          [disabled]="page() <= 1"
          class="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold disabled:opacity-40 cursor-pointer"
        >
          First
        </button>
        <button
          type="button"
          (click)="pageChange.emit(page() - 1)"
          [disabled]="page() <= 1"
          class="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold disabled:opacity-40 cursor-pointer"
        >
          Prev
        </button>
        <span class="px-2.5 py-1 font-bold text-slate-800">
          Page {{ page() }} / {{ totalPages() }}
        </span>
        <button
          type="button"
          (click)="pageChange.emit(page() + 1)"
          [disabled]="page() >= totalPages()"
          class="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold disabled:opacity-40 cursor-pointer"
        >
          Next
        </button>
        <button
          type="button"
          (click)="pageChange.emit(totalPages())"
          [disabled]="page() >= totalPages()"
          class="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold disabled:opacity-40 cursor-pointer"
        >
          Last
        </button>
      </div>
    </div>
  `,
})
export class PaginationBarComponent {
  protected readonly Math = Math;

  total = input.required<number>();
  page = input.required<number>();
  pageSize = input.required<number>();
  totalPages = input.required<number>();

  pageChange = output<number>();
  pageSizeChange = output<number>();

  onPageSizeSelect(val: number): void {
    this.pageSizeChange.emit(Number(val));
  }
}
