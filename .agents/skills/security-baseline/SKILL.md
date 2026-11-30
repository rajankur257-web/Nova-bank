---
name: security-baseline
description: Use when implementing auth, MFA, encryption, logging, validation, headers, or authorization checks.
---

# Security Baseline

- **Password hashing:** `argon2id` with strong memory/time parameters.
- **Sessions & tokens:** Short-lived access JWT (e.g. 15m) + opaque rotating refresh tokens stored hashed in DB/Redis with family tracking. Reusing a rotated/revoked refresh token revokes the entire token family immediately.
- **MFA & step-up:** TOTP MFA (encrypted secret at rest) + hashed single-use recovery codes. Sensitive actions (transfers above `STEP_UP_THRESHOLD_PAISE`, MFA changes) require a short-lived step-up token from `POST /api/v1/auth/step-up`.
- **PII & card data:** Encrypt sensitive PII (KYC document numbers, Aadhaar/PAN test IDs) with AES-256-GCM (`PII_ENCRYPTION_KEY` from env, random IV + auth tag). Never store full card numbers or CVVs—store a token + `last4` only.
- **Authorization:** Enforce server-side ownership (`account.userId === req.user.id`) or explicit admin role (`support`, `compliance`, `admin`) on every route. Never trust client-supplied user IDs.
- **Logging & errors:** Use `pino` redaction to strip `authorization`, `cookie`, `password`, `token`, `otp`, `secret`, `cvv`, and KYC document numbers. Return stable error codes from `packages/shared`, never raw stack traces.
- **HTTP hardening:** `helmet`, strict `CORS_ORIGINS` from env, request body size limits, Redis-backed rate limits on auth and money routes, and account lockout after repeated failed logins.
