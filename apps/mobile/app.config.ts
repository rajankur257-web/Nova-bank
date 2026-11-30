import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'NovaBank',
  slug: 'novabank',
  version: '0.1.0',
  scheme: 'novabank',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1',
  },
  plugins: [
    'expo-router',
    [
      'expo-secure-store',
      {
        configureAndroidBackup: false,
        faceIDPermission: 'Allow NovaBank to access your secure biometric credentials.',
      },
    ],
    [
      'expo-local-authentication',
      {
        faceIDPermission: 'Allow NovaBank to unlock your account with Face ID.',
      },
    ],
  ],
};

export default config;
