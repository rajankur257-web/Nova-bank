# NovaBank M12 Security Hardening & OWASP Audit

## Audit Summary

Performed an OWASP API Top 10 & ASVS baseline audit across `apps/api`, `apps/web`, `apps/mobile`, and `packages/shared`.

## Findings & Remediations

| Finding                                                                                                          | Severity       | Status   | Fix Applied                                                                                                                                                                                          |
| :--------------------------------------------------------------------------------------------------------------- | :------------- | :------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Swagger UI (`/api/docs`) exposed unconditionally in all environments                                             | Medium         | Fixed    | Guarded `SwaggerModule.setup` behind `NODE_ENV !== 'production'` in [`apps/api/src/app.setup.ts`](../apps/api/src/app.setup.ts).                                                                     |
| Disallowed CORS origin threw generic `Error` (500 log noise)                                                     | Low            | Fixed    | Switched CORS callback to `callback(null, false)` so untrusted origins receive no `Access-Control-Allow-Origin` header cleanly.                                                                      |
| Next.js web app lacked explicit CSP & clickjacking headers                                                       | Medium         | Fixed    | Added `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Content-Security-Policy` in [`apps/web/next.config.ts`](../apps/web/next.config.ts). |
| `pnpm audit --audit-level=high` reported `tinypool <2.1.2` (via `vitest`) & `effect <=3.22.0` (via `prisma` CLI) | Info (Dev/CLI) | Accepted | Verified neither package is loaded in production API/Web runtime requests; zero high/critical production runtime vulnerabilities.                                                                    |

## Verified Controls

- **Authentication & Sessions**: `argon2id` password hashing, short-lived access JWT, rotating refresh tokens with family reuse revocation, TOTP MFA + recovery codes, Redis rate limits & account lockout.
- **Authorization (IDOR)**: Global `JwtAuthGuard` + `RolesGuard`; ownership verified server-side on accounts, cards, payees, scheduled payments, statements, transfers, and category overrides.
- **Input Validation & Mass Assignment**: Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, 100KB JSON/URL-encoded body parser limits, and stable `ERROR_CODES` error responses with no stack traces.
- **Secret Scan**: `node scripts/secret-scan.mjs` passed with 0 secrets detected.
- **Regression Suite**: [`apps/api/src/modules/auth/security-hardening.e2e.spec.ts`](../apps/api/src/modules/auth/security-hardening.e2e.spec.ts) (4/4 passing).
