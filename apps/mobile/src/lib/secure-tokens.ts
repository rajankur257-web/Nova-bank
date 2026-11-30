import * as SecureStore from 'expo-secure-store';

export interface SecureStorageBackend {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (
    key: string,
    value: string,
    options?: SecureStore.SecureStoreOptions,
  ) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}

const KEYS = {
  accessToken: 'novabank_access_token',
  refreshToken: 'novabank_refresh_token',
  deviceFingerprint: 'novabank_device_fingerprint',
} as const;

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

/**
 * Stores all session credentials exclusively in expo-secure-store (never AsyncStorage).
 */
export class SecureTokenVault {
  constructor(private readonly store: SecureStorageBackend = SecureStore) {}

  async getTokens(): Promise<{ accessToken: string | null; refreshToken: string | null }> {
    const [accessToken, refreshToken] = await Promise.all([
      this.store.getItemAsync(KEYS.accessToken),
      this.store.getItemAsync(KEYS.refreshToken),
    ]);
    return { accessToken, refreshToken };
  }

  async saveTokens(tokens: TokenPair): Promise<void> {
    await Promise.all([
      this.store.setItemAsync(KEYS.accessToken, tokens.accessToken, SECURE_OPTIONS),
      this.store.setItemAsync(KEYS.refreshToken, tokens.refreshToken, SECURE_OPTIONS),
    ]);
  }

  async clearTokens(): Promise<void> {
    await Promise.all([
      this.store.deleteItemAsync(KEYS.accessToken),
      this.store.deleteItemAsync(KEYS.refreshToken),
    ]);
  }

  async getOrCreateDeviceFingerprint(): Promise<string> {
    const existing = await this.store.getItemAsync(KEYS.deviceFingerprint);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const generated = `mob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    await this.store.setItemAsync(KEYS.deviceFingerprint, generated, SECURE_OPTIONS);
    return generated;
  }
}

export const tokenVault = new SecureTokenVault();
