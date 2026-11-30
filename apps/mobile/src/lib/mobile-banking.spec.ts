import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const secureStoreMemory = new Map<string, string>();
const setItemCalls: Array<{ key: string; options: unknown }> = [];

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: vi.fn(async (key: string) => secureStoreMemory.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string, options?: unknown) => {
    secureStoreMemory.set(key, value);
    setItemCalls.push({ key, options });
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secureStoreMemory.delete(key);
  }),
}));

vi.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: { apiUrl: 'http://localhost:4000/api/v1' },
    },
    platform: {},
  },
}));

vi.mock('expo-local-authentication', () => ({
  hasHardwareAsync: vi.fn(async () => true),
  isEnrolledAsync: vi.fn(async () => true),
  authenticateAsync: vi.fn(async () => ({ success: true })),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Linking: { canOpenURL: vi.fn(async () => false) },
}));

import { MobileApiClient, MobileApiError } from './api-client';
import { authenticateWithDeviceBiometrics } from './biometrics';
import { checkDeviceIntegrity } from './device-integrity';
import { formatPaise, maskAccountNumber, rupeesInputToPaise } from './money-ui';
import { SecureTokenVault } from './secure-tokens';

function collectMobileSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.expo' || entry.name === '.turbo') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectMobileSourceFiles(full));
    } else if (/\.(ts|tsx|json)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

describe('NovaBank Mobile Security & Money Rules', () => {
  beforeEach(() => {
    secureStoreMemory.clear();
    setItemCalls.length = 0;
  });

  it('stores tokens exclusively in expo-secure-store and never references AsyncStorage', async () => {
    const mobileRoot = path.resolve(__dirname, '../..');
    const pkgJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    expect(pkgJson.dependencies?.['@react-native-async-storage/async-storage']).toBeUndefined();
    expect(pkgJson.devDependencies?.['@react-native-async-storage/async-storage']).toBeUndefined();

    const files = collectMobileSourceFiles(mobileRoot).filter(
      (f) => !f.endsWith('mobile-banking.spec.ts'),
    );
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(
        /from\s+['"][^'"]*async-storage|require\(['"][^'"]*async-storage/i,
      );
      expect(content).not.toMatch(/\bAsyncStorage\.(setItem|getItem|removeItem|clear)\b/);
    }

    const vault = new SecureTokenVault();
    await vault.saveTokens({
      accessToken: 'jwt-access-demo',
      refreshToken: 'jwt-refresh-demo',
    });

    expect(await vault.getTokens()).toEqual({
      accessToken: 'jwt-access-demo',
      refreshToken: 'jwt-refresh-demo',
    });
    expect(setItemCalls).toEqual([
      {
        key: 'novabank_access_token',
        options: { keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' },
      },
      {
        key: 'novabank_refresh_token',
        options: { keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' },
      },
    ]);
  });

  it('blocks money-moving requests when offline and never queues transfers', async () => {
    const vault = new SecureTokenVault();
    const client = new MobileApiClient('http://127.0.0.1:4000/api/v1', vault);
    client.setOffline(true);

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await expect(
      client.request('/transfers', {
        method: 'POST',
        isMoneyMoving: true,
        body: { amountPaise: '50000' },
      }),
    ).rejects.toMatchObject({
      code: 'OFFLINE_SAFETY_BLOCK',
      isNetworkError: true,
    } satisfies Partial<MobileApiError>);

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('prompts biometric authentication and parses integer paise cleanly without floats', async () => {
    const auth = await authenticateWithDeviceBiometrics();
    expect(auth.success).toBe(true);

    const integrity = await checkDeviceIntegrity();
    expect(typeof integrity.compromised).toBe('boolean');

    expect(rupeesInputToPaise('1250.75')).toBe(125_075n);
    expect(rupeesInputToPaise('0')).toBeNull();
    expect(formatPaise('125075', 'INR')).toContain('1,250.75');
    expect(maskAccountNumber('400010000019')).toBe('•••• •••• 0019');
  });
});
