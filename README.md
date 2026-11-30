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
