# NovaBank

Digital banking platform (simulated money, INR) built as a strict TypeScript monorepo with `pnpm` workspaces and Turborepo.

> **Scope note:** Portfolio and learning project built on simulated money and test data only. Never use real customer data, real card numbers, or real bank credentials.

## Workspace Layout

- `apps/api` — NestJS modular monolith (REST `/api/v1`, Swagger `/api/docs`)
- `apps/web` — Next.js App Router customer portal + `/admin` back-office (Tailwind CSS + shadcn/ui + TanStack Query)
- `apps/mobile` — Expo Router mobile app (`expo-secure-store`, `expo-local-authentication`)
- `packages/shared` — Shared types, Zod schemas, BigInt paise money helpers, and stable error codes
- `docs/` — [Architecture](docs/ARCHITECTURE.md) and [API/Event Contracts](docs/CONTRACTS.md)

## Quick Start

1. **Copy environment variables**

   ```bash
   cp .env.example .env
   ```

2. **Start PostgreSQL and Redis**

   ```bash
   docker compose up -d
   ```

3. **Install dependencies**

   ```bash
   pnpm install
   ```

4. **Build, lint, typecheck, and test**

   ```bash
   pnpm build
   pnpm lint
   pnpm typecheck
   pnpm test
   ```

5. **Run all apps in development**

   ```bash
   pnpm dev
   ```

## Redis Configuration & Resilience

`REDIS_URL` works with local Docker Redis as well as the **Redis Cloud Free Plan** (`30 MB` memory, `100 ops/sec`, `30` max connections, no monthly command cap).

- **Fail-open & PostgreSQL fallback:** If Redis is unreachable, times out (`500ms`), or hits a limit, authentication (`login`, `register`, `refresh`, `logout`) continues using JWT + PostgreSQL sessions, rate limiting falls back to an in-memory per-instance limiter (with account lockout stored in PostgreSQL), insights cache reads directly from PostgreSQL, and the risk engine computes transfer velocity from PostgreSQL.
- **Health check:** `GET /api/v1/health/ready` returns `200 OK` with `"redis": "degraded"` when PostgreSQL is healthy and only Redis is down.
