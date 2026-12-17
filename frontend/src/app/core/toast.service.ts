import { Injectable, signal } from '@angular/core';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  title: string;
  message: string;
  durationMs: number;
  remainingMs: number;
  paused: boolean;
  leaving: boolean;
  copied: boolean;
  copyFailed: boolean;
  createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private readonly EXIT_MS = 280;
  readonly toasts = signal<ToastMessage[]>([]);

  show(
    kind: ToastKind,
    message: string,
    title?: string,
    durationMs = 20000
  ): number {
    const cleanMsg = (message || '').trim();
    if (!cleanMsg) return -1;

    const resolvedTitle =
      title ||
      (kind === 'success'
        ? 'Success'
        : kind === 'error'
          ? 'Action Failed'
          : kind === 'warning'
            ? 'Attention Needed'
            : 'Information');

    const id = this.nextId++;
    const nowLabel = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const item: ToastMessage = {
      id,
      kind,
      title: resolvedTitle,
      message: cleanMsg,
      durationMs,
      remainingMs: durationMs,
      paused: false,
      leaving: false,
      copied: false,
      copyFailed: false,
      createdAt: nowLabel,
    };

    // Keep latest 6 flashes visible in the global stack
    this.toasts.update((list) => [...list.slice(-5), item]);
    this.ensureTicker();
    return id;
  }

  success(message: string, title = 'Success', durationMs = 20000): number {
    return this.show('success', message, title, durationMs);
  }

  error(message: string, title = 'Error / Failed', durationMs = 20000): number {
    return this.show('error', message, title, durationMs);
  }

  warning(message: string, title = 'Warning', durationMs = 20000): number {
    return this.show('warning', message, title, durationMs);
  }

  info(message: string, title = 'Info', durationMs = 20000): number {
    return this.show('info', message, title, durationMs);
  }

  pause(id: number): void {
    this.toasts.update((list) =>
      list.map((t) => (t.id === id ? { ...t, paused: true } : t))
    );
  }

  resume(id: number): void {
    this.toasts.update((list) =>
      list.map((t) => (t.id === id ? { ...t, paused: false } : t))
    );
  }

  async copyText(id: number): Promise<void> {
    const target = this.toasts().find((t) => t.id === id);
    if (!target) return;

    const text = `${target.title}: ${target.message}`;
    let copied = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        copied = this.copyWithExecCommand(text);
      } catch {
        copied = false;
      }
    }

    this.toasts.update((list) =>
      list.map((t) => (t.id === id ? { ...t, copied, copyFailed: !copied } : t))
    );
    setTimeout(() => {
      this.toasts.update((list) =>
        list.map((t) => (t.id === id ? { ...t, copied: false, copyFailed: false } : t))
      );
    }, 1800);
  }

  dismiss(id: number): void {
    const exists = this.toasts().some((t) => t.id === id && !t.leaving);
    if (!exists) return;
    this.toasts.update((list) =>
      list.map((t) => (t.id === id ? { ...t, leaving: true } : t))
    );
    setTimeout(() => {
      this.toasts.update((list) => list.filter((t) => t.id !== id));
      if (this.toasts().length === 0 && this.ticker) {
        clearInterval(this.ticker);
        this.ticker = null;
      }
    }, this.EXIT_MS);
  }

  clearAll(): void {
    const ids = this.toasts().map((t) => t.id);
    for (const id of ids) {
      this.dismiss(id);
    }
  }

  progressPercent(t: ToastMessage): number {
    if (t.durationMs <= 0) return 0;
    return Math.max(0, Math.min(100, (t.remainingMs / t.durationMs) * 100));
  }

  secondsLeft(t: ToastMessage): number {
    return Math.max(1, Math.ceil(t.remainingMs / 1000));
  }

  private ensureTicker(): void {
    if (this.ticker) return;
    const STEP_MS = 100;
    this.ticker = setInterval(() => {
      const current = this.toasts();
      if (current.length === 0) {
        if (this.ticker) {
          clearInterval(this.ticker);
          this.ticker = null;
        }
        return;
      }
      const expiredIds: number[] = [];
      this.toasts.update((list) =>
        list.map((t) => {
          if (t.paused || t.leaving) return t;
          const nextRemaining = t.remainingMs - STEP_MS;
          if (nextRemaining <= 0) {
            expiredIds.push(t.id);
            return { ...t, remainingMs: 0 };
          }
          return { ...t, remainingMs: nextRemaining };
        })
      );
      for (const id of expiredIds) {
        this.dismiss(id);
      }
    }, STEP_MS);
  }

  private copyWithExecCommand(text: string): boolean {
    if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    try {
      textarea.focus();
      textarea.select();
      return document.execCommand('copy');
    } finally {
      textarea.remove();
    }
  }
}
