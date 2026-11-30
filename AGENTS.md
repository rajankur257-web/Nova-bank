# NovaBank: AI Context (AGENTS.md)

## Product

NovaBank is a digital banking platform (simulated money, INR). Customers open accounts, pass simulated KYC, send transfers, manage cards and payees, schedule payments and see insights. Admins review KYC, risk alerts and audit logs.

> **Scope note:** Portfolio and learning project built on simulated money and test data only. Never use real customer data, real card numbers, or real bank credentials.

## Stack (TypeScript everywhere, pin versions)

- Monorepo: `pnpm` workspaces + Turborepo.
- `apps/api`: NestJS modular monolith, Prisma + raw SQL where locking is needed, PostgreSQL, Redis, BullMQ, `class-validator`, Swagger, `pino`, OpenTelemetry.
- `apps/web`: Next.js App Router, Tailwind, shadcn/ui, TanStack Query (customer app + `/admin` area with role guard).
- `apps/mobile`: Expo Router, `expo-secure-store`, `expo-local-authentication`.
- `packages/shared`: types, zod schemas, money helpers, error codes.
- Tests: Vitest/Jest, Supertest, `fast-check` (property tests), Playwright, k6 (load).
- Deploy: Docker for API and workers, Vercel (web), EAS (mobile), Neon or managed Postgres, managed Redis.

## Hard rules (never break)

1. Money is `BIGINT` minor units (paise) with a currency code. No floats anywhere.
2. The ledger is double-entry and append-only. Entries are never updated or deleted (DB triggers enforce it). Per journal: `sum(debits) = sum(credits)`.
3. Every money-moving endpoint requires an `Idempotency-Key` and is safe to retry.
4. Money movement runs in ONE database transaction that locks accounts in ascending `id` order to avoid deadlocks.
5. Customer account balance can never go below zero (DB `CHECK` constraint plus service check).
6. Never log passwords, tokens, OTPs, full card numbers or KYC document numbers. Encrypt sensitive PII at rest (AES-256-GCM, key from env).
7. Never store a full card number or CVV. Cards hold a token and `last4` only.
8. Authorize on the server for every request: ownership checks on accounts, cards and payees (no IDOR).
9. Every admin action and every money movement writes a hash-chained audit entry.
10. Validate all input (DTO/zod). Return stable error codes from `packages/shared`, never stack traces.
11. Use Context7 for current library docs. No secrets in code; validate env at startup; keep `.env.example` current.
12. Do not mark work done until lint, typecheck and tests pass, including the ledger invariant tests.

## Commands

- `pnpm install`
- `pnpm dev`
- `pnpm build`
- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`
- `docker compose up -d`
- `pnpm --filter api prisma migrate dev`

## Definition of done (per module)

Code + tests passing + docs updated + a short note listing exactly which commands you ran and their results.
