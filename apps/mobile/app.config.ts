import type { ExpoConfig } from 'expo/config';

const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

const config: ExpoConfig = {
  name: 'NovaBank',
  slug: 'novabank',
  version: '0.1.0',
  scheme: 'novabank',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: 'com.novabank.simulated',
    supportsTablet: false,
    infoPlist: {
      NSFaceIDUsageDescription: 'Allow NovaBank to unlock your session and authorize transfers.',
    },
  },
  android: {
    package: 'com.novabank.simulated',
    allowBackup: false,
  },
  extra: {
    apiUrl,
    certificatePinning: {
      enabledInProduction: true,
      note: 'Production EAS builds enforce SPKI public-key pinning against the NovaBank API TLS chain.',
    },
  },
  plugins: [
    'expo-router',
    [
      'expo-secure-store',
      {
        configureAndroidBackup: false,
        faceIDPermission: 'Allow NovaBank to store session credentials in hardware-backed storage.',
      },
    ],
    [
      'expo-local-authentication',
      {
        faceIDPermission: 'Allow NovaBank to unlock your account with Face ID or Touch ID.',
      },
    ],
  ],
};

export default config;
