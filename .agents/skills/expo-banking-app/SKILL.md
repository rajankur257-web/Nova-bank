---
name: expo-banking-app
description: Use when building or reviewing apps/mobile (Expo Router banking app).
---

# Expo Banking App Rules

- Store access/refresh tokens ONLY in `expo-secure-store` (never `AsyncStorage`, MMKV unencrypted, or Redux/Zustand persisted storage). Disable Android cloud backup for auth secrets (`configureAndroidBackup: false` or separate keychain storage).
- Require biometric/device unlock via `expo-local-authentication` on app launch / resume after inactivity timeout.
- Auto-lock after inactivity and show an opaque privacy screen/overlay when `AppState` transitions to `background` or `inactive`.
- Check for jailbroken/rooted device indicators on startup and display a non-blocking warning (or restrict sensitive actions per policy).
- **Offline safety:** Show clear offline status; NEVER queue or optimistically fake money-moving transfers offline.
- Document certificate pinning strategy for production builds and configure `app.config.ts` (with `EXPO_PUBLIC_API_URL`) and `eas.json` build profiles (`development`, `preview`, `production`).
