# NovaBank Mobile Security Architecture

- **Token Storage (`expo-secure-store` only):** Access and refresh tokens are persisted exclusively in `expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY` (iOS Keychain / Android Keystore). `@react-native-async-storage/async-storage` is never installed or used, and `android.allowBackup` + `configureAndroidBackup` are both `false`.
- **Biometrics & Auto-Lock:** `expo-local-authentication` protects app resume after background grace or `60s` of inactivity (`SessionSecurityProvider`). Returning from `AppState` `'background'` triggers biometric/device passcode re-authentication when locked.
- **Privacy Screen:** Transitioning `AppState` to `'background'` or `'inactive'` immediately mounts an opaque full-screen privacy shield hiding all account numbers and INR balances in the OS app switcher.
- **Jailbreak / Root Checks:** Startup runs non-blocking heuristics (`cydia://` scheme probe on iOS, test-keys / dev build & simulator flags) and displays an unmistakable security warning banner without blocking read-only inspection.
- **Offline Safety:** Network connectivity is monitored via `/health/live` reachability checks. When offline, all money-moving controls (`POST /transfers`, card freeze/unfreeze, limit changes) are hard-disabled; transfers are **never** queued offline.
- **Production Certificate Pinning Strategy:**
  - Production custom dev-client / EAS builds pair `react-native-ssl-public-key-pinning` (pinned primary + backup SHA-256 SPKI hashes for `api.novabank.example`) with iOS `NSAppTransportSecurity` pinned domains and Android `network_security_config.xml` `<pin-set>` enforced via an Expo Config Plugin.
  - Certificate pins are rotated using dual-pinning (active + backup SPKI key) before leaf/intermediate cert renewals, avoiding Expo Go which lacks custom native trust managers.
