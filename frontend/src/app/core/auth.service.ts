import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthUser } from './models';

const TOKEN_KEY = 'otr_access_token';
const USER_KEY = 'otr_user_json';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);

  readonly token = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  readonly user = signal<AuthUser | null>(this.loadStoredUser());
  readonly isAuthenticated = computed(() => !!this.token() && !!this.user());
  readonly role = computed(() => this.user()?.role ?? null);
  readonly otrNumber = computed(() => this.user()?.otr_number ?? null);
  readonly permissions = computed(() => this.user()?.permissions ?? []);

  setOtrNumber(otrNumber: string | null): void {
    const u = this.user();
    if (!u || u.otr_number === otrNumber) return;
    const updated: AuthUser = { ...u, otr_number: otrNumber };
    localStorage.setItem(USER_KEY, JSON.stringify(updated));
    this.user.set(updated);
  }

  async refreshMe(): Promise<void> {
    if (!this.token()) return;
    try {
      const me = await firstValueFrom(this.http.get<any>('/api/v1/auth/me'));
      const curr = this.user();
      if (curr) {
        const updated: AuthUser = {
          ...curr,
          otr_number: me.otr_number ?? null,
          permissions: me.permissions ?? curr.permissions,
        };
        localStorage.setItem(USER_KEY, JSON.stringify(updated));
        this.user.set(updated);
      }
    } catch {
      // Ignore refresh failure if token expired
    }
  }

  hasPermission(code: string): boolean {
    const u = this.user();
    if (!u) return false;
    if (!u.permissions) return u.role === 'admin';
    return u.permissions.includes(code);
  }

  private loadStoredUser(): AuthUser | null {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? (JSON.parse(raw) as AuthUser) : null;
    } catch {
      return null;
    }
  }

  private saveSession(accessToken: string, user: AuthUser): void {
    localStorage.setItem(TOKEN_KEY, accessToken);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    this.token.set(accessToken);
    this.user.set(user);
  }

  async login(email: string, password: string): Promise<AuthUser> {
    const res = await firstValueFrom(
      this.http.post<{ access_token: string; user: AuthUser }>('/api/v1/auth/login', { email, password })
    );
    this.saveSession(res.access_token, res.user);
    return res.user;
  }

  async register(email: string, full_name: string, password: string): Promise<void> {
    await firstValueFrom(this.http.post('/api/v1/auth/register', { email, full_name, password }));
  }

  async ssoLogin(provider: string, email: string, full_name: string, role: string): Promise<AuthUser> {
    const res = await firstValueFrom(
      this.http.post<{ access_token: string; user: AuthUser }>('/api/v1/auth/sso/callback', {
        provider,
        email,
        full_name,
        role,
        code: 'oidc-pkce-local-demo-code',
      })
    );
    this.saveSession(res.access_token, res.user);
    return res.user;
  }

  async logout(): Promise<void> {
    try {
      if (this.token()) {
        await firstValueFrom(this.http.post('/api/v1/auth/logout', {}));
      }
    } catch {
      // Ignore network errors during logout
    }
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    this.token.set(null);
    this.user.set(null);
    await this.router.navigateByUrl('/login');
  }

  navigateByRole(role: string, requestedUrl?: string): void {
    if (role === 'student' && requestedUrl?.startsWith('/student')) {
      void this.router.navigateByUrl(requestedUrl);
      return;
    }
    if (role === 'admin') {
      this.router.navigateByUrl('/admin');
    } else if (role === 'operator') {
      this.router.navigateByUrl('/operator');
    } else {
      this.router.navigateByUrl('/student');
    }
  }
}
