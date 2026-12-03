export interface ApiHealthStatus {
  ok: boolean;
  dbConfigured: boolean;
  dbConnected: boolean;
  dbState: string;
  dbError?: string | null;
  jwtSecretsConfigured?: boolean;
  cloudinaryConfigured: boolean;
  emailConfigured: boolean;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status = 500, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (!API_BASE_URL) return path;
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

let inMemoryAccessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setOnUnauthorized(cb: (() => void) | null): void {
  onUnauthorizedCallback = cb;
}

export async function refreshAccessToken(): Promise<{
  accessToken: string;
  user: Record<string, unknown>;
} | null> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/auth/refresh'), {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({}),
        });
        if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
          inMemoryAccessToken = null;
          return null;
        }
        const data = (await res.json()) as {
          accessToken?: string;
          user?: Record<string, unknown>;
        };
        if (data.accessToken) {
          inMemoryAccessToken = data.accessToken;
          return data.accessToken;
        }
        return null;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }

  const token = await refreshPromise;
  if (!token) return null;
  // Fetch user profile via /api/auth/me if needed by caller
  const meRes = await fetch(resolveApiUrl('/api/auth/me'), {
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!meRes.ok || !meRes.headers.get('content-type')?.includes('application/json')) return null;
  const meData = (await meRes.json()) as { user: Record<string, unknown> };
  return { accessToken: token, user: meData.user };
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit & { skipAuthRefresh?: boolean } = {}
): Promise<T> {
  const { skipAuthRefresh, headers: customHeaders, body, ...rest } = options;
  const targetUrl = resolveApiUrl(url);

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    'X-Requested-With': 'XMLHttpRequest',
    ...(customHeaders as Record<string, string> | undefined),
  };

  if (inMemoryAccessToken) {
    headers.Authorization = `Bearer ${inMemoryAccessToken}`;
  }

  let res = await fetch(targetUrl, {
    ...rest,
    credentials: 'include',
    headers,
    body,
  });

  if (res.status === 401 && !skipAuthRefresh && !url.includes('/api/auth/login') && !url.includes('/api/auth/refresh')) {
    const refreshed = await refreshAccessToken();
    if (refreshed?.accessToken) {
      headers.Authorization = `Bearer ${refreshed.accessToken}`;
      res = await fetch(targetUrl, {
        ...rest,
        credentials: 'include',
        headers,
        body,
      });
    } else if (onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
  }

  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  if (!contentType.includes('application/json')) {
    throw new ApiError('Backend API endpoint not available in static hosting mode.', 404);
  }
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!res.ok) {
    const msg =
      (typeof parsed.error === 'string' && parsed.error) ||
      `Request failed with status ${res.status}`;
    throw new ApiError(
      msg,
      res.status,
      typeof parsed.code === 'string' ? parsed.code : undefined,
      parsed.details
    );
  }

  return parsed as T;
}

export async function fetchHealthStatus(): Promise<ApiHealthStatus> {
  const res = await fetch(resolveApiUrl('/api/health'), { credentials: 'include' });
  if (!res.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Static deploy mode');
  }
  const raw = (await res.json()) as {
    ok?: boolean;
    dbConfigured?: boolean;
    dbConnected?: boolean;
    dbState?: string;
    database?: { configured?: boolean; connected?: boolean; readyState?: number; error?: string | null };
    jwtSecretsConfigured?: boolean;
    cloudinaryConfigured?: boolean;
    emailConfigured?: boolean;
  };
  return {
    ok: Boolean(raw.ok),
    dbConfigured: raw.dbConfigured ?? Boolean(raw.database?.configured),
    dbConnected: raw.dbConnected ?? Boolean(raw.database?.connected),
    dbState: raw.dbState ?? String(raw.database?.readyState ?? 0),
    dbError: raw.database?.error ?? null,
    jwtSecretsConfigured: Boolean(raw.jwtSecretsConfigured),
    cloudinaryConfigured: Boolean(raw.cloudinaryConfigured),
    emailConfigured: Boolean(raw.emailConfigured),
  };
}

export async function uploadImageFile(
  file: File,
  folder: 'avatars' | 'receipts' = 'receipts'
): Promise<{ url: string; publicId: string }> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('folder', folder);

  return apiFetch<{ url: string; publicId: string }>('/api/uploads/image', {
    method: 'POST',
    body: formData,
  });
}
