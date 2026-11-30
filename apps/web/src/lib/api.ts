export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:4000/api/v1';

const STORAGE_KEYS = {
  accessToken: 'novabank.accessToken',
  refreshToken: 'novabank.refreshToken',
  deviceId: 'novabank.deviceFingerprint',
} as const;

export interface ApiErrorPayload {
  code?: string;
  message?: string | string[];
  details?: Record<string, unknown>;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export function getOrCreateDeviceFingerprint(): string {
  if (typeof window === 'undefined') return 'novabank-ssr-device';
  const existing = window.localStorage.getItem(STORAGE_KEYS.deviceId);
  if (existing && existing.length >= 8) return existing;
  const generated =
    typeof window.crypto?.randomUUID === 'function'
      ? `web-${window.crypto.randomUUID()}`
      : `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  window.localStorage.setItem(STORAGE_KEYS.deviceId, generated);
  return generated;
}

export function getStoredTokens(): { accessToken: string | null; refreshToken: string | null } {
  if (typeof window === 'undefined') return { accessToken: null, refreshToken: null };
  return {
    accessToken: window.sessionStorage.getItem(STORAGE_KEYS.accessToken),
    refreshToken: window.sessionStorage.getItem(STORAGE_KEYS.refreshToken),
  };
}

export function setStoredTokens(accessToken: string, refreshToken: string): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(STORAGE_KEYS.accessToken, accessToken);
  window.sessionStorage.setItem(STORAGE_KEYS.refreshToken, refreshToken);
}

export function clearStoredTokens(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(STORAGE_KEYS.accessToken);
  window.sessionStorage.removeItem(STORAGE_KEYS.refreshToken);
}

let refreshInFlight: Promise<string | null> | null = null;
const expiryListeners = new Set<() => void>();

export function onSessionExpired(listener: () => void): () => void {
  expiryListeners.add(listener);
  return () => {
    expiryListeners.delete(listener);
  };
}

export function notifySessionExpired(): void {
  clearStoredTokens();
  for (const listener of expiryListeners) {
    listener();
  }
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const { refreshToken } = getStoredTokens();
    if (!refreshToken) return null;

    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-fingerprint': getOrCreateDeviceFingerprint(),
        },
        body: JSON.stringify({ refreshToken }),
      });

      if (!response.ok) {
        notifySessionExpired();
        return null;
      }

      const data = (await response.json()) as {
        accessToken: string;
        refreshToken: string;
      };
      setStoredTokens(data.accessToken, data.refreshToken);
      return data.accessToken;
    } catch {
      notifySessionExpired();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  skipAuth?: boolean;
  retryOnUnauthorized?: boolean;
}

async function parseErrorResponse(res: Response): Promise<ApiClientError> {
  let payload: ApiErrorPayload;
  try {
    payload = (await res.json()) as ApiErrorPayload;
  } catch {
    payload = { message: res.statusText || 'Request failed' };
  }
  const message = Array.isArray(payload.message)
    ? payload.message.join(', ')
    : payload.message || `Request failed (${res.status})`;
  return new ApiClientError(res.status, payload.code || 'UNKNOWN_ERROR', message, payload.details);
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    headers = {},
    skipAuth = false,
    retryOnUnauthorized = true,
  } = options;

  const { accessToken } = getStoredTokens();
  const requestHeaders: Record<string, string> = {
    'x-device-fingerprint': getOrCreateDeviceFingerprint(),
    ...headers,
  };

  if (body !== undefined && !requestHeaders['Content-Type']) {
    requestHeaders['Content-Type'] = 'application/json';
  }
  if (!skipAuth && accessToken) {
    requestHeaders.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: requestHeaders,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  if (response.status === 401 && !skipAuth && retryOnUnauthorized) {
    const newAccessToken = await refreshAccessToken();
    if (newAccessToken) {
      return apiRequest<T>(path, {
        ...options,
        retryOnUnauthorized: false,
      });
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export async function apiDownloadBlob(path: string): Promise<{ blob: Blob; fileName: string }> {
  const { accessToken } = getStoredTokens();
  const makeRequest = (token: string | null) =>
    fetch(`${API_BASE_URL}${path}`, {
      method: 'GET',
      headers: {
        'x-device-fingerprint': getOrCreateDeviceFingerprint(),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

  let response = await makeRequest(accessToken);
  if (response.status === 401) {
    const newAccessToken = await refreshAccessToken();
    if (newAccessToken) {
      response = await makeRequest(newAccessToken);
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const disposition = response.headers.get('content-disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const fileName = match?.[1] ?? 'statement.pdf';
  const blob = await response.blob();
  return { blob, fileName };
}
