export const VERCEL_API_ORIGIN = 'https://studentotrapplication-api.vercel.app';

export function isVercelHosted(): boolean {
  return typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');
}

export function resolveApiUrl(url: string): string {
  if (!url) return url;
  if (isVercelHosted() && (url.startsWith('/api') || url.startsWith('/health'))) {
    return `${VERCEL_API_ORIGIN}${url}`;
  }
  return url;
}

export function rewriteApiUrlsDeep<T>(value: T): T {
  if (!isVercelHosted() || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return (value.startsWith('/api/v1/storage/blob') ? `${VERCEL_API_ORIGIN}${value}` : value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteApiUrlsDeep(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = rewriteApiUrlsDeep(v);
    }
    return out as T;
  }
  return value;
}
