import Constants from 'expo-constants';
import { SecureTokenVault, tokenVault } from './secure-tokens';

export class MobileApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly isNetworkError = false,
  ) {
    super(message);
    this.name = 'MobileApiError';
  }
}

export function resolveApiBaseUrl(): string {
  const extra = Constants.expoConfig?.extra as { apiUrl?: string } | undefined;
  const raw = extra?.apiUrl || process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
  return raw.replace(/\/$/, '');
}

export interface MobileRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  skipAuth?: boolean;
  retryOnUnauthorized?: boolean;
  isMoneyMoving?: boolean;
}

export class MobileApiClient {
  private offline = false;
  private refreshPromise: Promise<string | null> | null = null;
  private offlineListeners = new Set<(offline: boolean) => void>();
  private expiredListeners = new Set<() => void>();

  constructor(
    private readonly baseUrl: string = resolveApiBaseUrl(),
    private readonly vault: SecureTokenVault = tokenVault,
  ) {}

  isOffline(): boolean {
    return this.offline;
  }

  setOffline(next: boolean): void {
    if (this.offline !== next) {
      this.offline = next;
      for (const listener of this.offlineListeners) {
        listener(next);
      }
    }
  }

  onOfflineChange(listener: (offline: boolean) => void): () => void {
    this.offlineListeners.add(listener);
    return () => {
      this.offlineListeners.delete(listener);
    };
  }

  onSessionExpired(listener: () => void): () => void {
    this.expiredListeners.add(listener);
    return () => {
      this.expiredListeners.delete(listener);
    };
  }

  private notifyExpired(): void {
    for (const listener of this.expiredListeners) {
      listener();
    }
  }

  async checkConnectivity(): Promise<boolean> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3_000);
      const res = await fetch(`${this.baseUrl}/health/live`, {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timer);
      this.setOffline(!res.ok);
      return res.ok;
    } catch {
      this.setOffline(true);
      return false;
    }
  }

  private async refreshAccessToken(): Promise<string | null> {
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = (async () => {
      const { refreshToken } = await this.vault.getTokens();
      if (!refreshToken) return null;

      try {
        const fingerprint = await this.vault.getOrCreateDeviceFingerprint();
        const res = await fetch(`${this.baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-device-fingerprint': fingerprint,
          },
          body: JSON.stringify({ refreshToken }),
        });

        if (!res.ok) {
          await this.vault.clearTokens();
          this.notifyExpired();
          return null;
        }

        const data = (await res.json()) as { accessToken: string; refreshToken: string };
        await this.vault.saveTokens({
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        });
        return data.accessToken;
      } catch {
        this.setOffline(true);
        return null;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  async request<T>(path: string, options: MobileRequestOptions = {}): Promise<T> {
    const {
      method = 'GET',
      body,
      headers = {},
      skipAuth = false,
      retryOnUnauthorized = true,
      isMoneyMoving = false,
    } = options;

    // Hard offline-safety rule: NEVER queue or optimistically accept money movement offline.
    if (isMoneyMoving && this.offline) {
      throw new MobileApiError(
        0,
        'OFFLINE_SAFETY_BLOCK',
        'Device is offline. Money transfers cannot be queued or submitted without live server verification.',
        true,
      );
    }

    const { accessToken } = await this.vault.getTokens();
    const fingerprint = await this.vault.getOrCreateDeviceFingerprint();

    const requestHeaders: Record<string, string> = {
      'x-device-fingerprint': fingerprint,
      ...headers,
    };
    if (body !== undefined && !requestHeaders['Content-Type']) {
      requestHeaders['Content-Type'] = 'application/json';
    }
    if (!skipAuth && accessToken) {
      requestHeaders.Authorization = `Bearer ${accessToken}`;
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: requestHeaders,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      this.setOffline(false);
    } catch {
      this.setOffline(true);
      throw new MobileApiError(
        0,
        'OFFLINE_SAFETY_BLOCK',
        isMoneyMoving
          ? 'Network unavailable. Transfer was NOT queued; reconnect and confirm balances before retrying.'
          : 'Unable to reach NovaBank API. Check your network connection.',
        true,
      );
    }

    if (response.status === 401 && !skipAuth && retryOnUnauthorized) {
      const nextToken = await this.refreshAccessToken();
      if (nextToken) {
        return this.request<T>(path, { ...options, retryOnUnauthorized: false });
      }
    }

    if (!response.ok) {
      let payload: { code?: string; message?: string | string[] };
      try {
        payload = (await response.json()) as { code?: string; message?: string | string[] };
      } catch {
        payload = { message: response.statusText || 'Request failed' };
      }
      const message = Array.isArray(payload.message)
        ? payload.message.join(', ')
        : payload.message || `Request failed (${response.status})`;
      throw new MobileApiError(response.status, payload.code || 'UNKNOWN_ERROR', message);
    }

    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }
}

export const mobileApi = new MobileApiClient();
