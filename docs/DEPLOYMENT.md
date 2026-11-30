# NovaBank Deployment Guide

> **Scope note:** NovaBank uses simulated INR money (integer paise) and test data only. Never configure real banking credentials or real customer PII.

## 1. Architecture & Hosting Topology

- **API + Workers (`apps/api`)**: Deployed on **Railway** (persistent container host, non-root `node` user via [`apps/api/Dockerfile`](../apps/api/Dockerfile) + [`railway.json`](../railway.json)). Migrations run strictly as a pre-deploy command (`prisma migrate deploy`), never inside the container start command.
- **Database**: Managed **PostgreSQL 16** on Railway private network (`DATABASE_URL` via `${{Postgres.DATABASE_PRIVATE_URL}}` or managed Neon with PITR & automated daily backups).
- **Cache & Queues**: Managed **Redis 7** on Railway private network (`REDIS_URL` via `${{Redis.REDIS_URL}}`).
- **Web (`apps/web`)**: Deployed on **Vercel** with `NEXT_PUBLIC_API_URL` pointing to the live Railway API URL.
- **Mobile (`apps/mobile`)**: Built via **EAS** (`eas.json` preview/production profiles) with `EXPO_PUBLIC_API_URL`.

## 2. Required Environment Variables

| Variable                      | Description                                | Example / Notes                               |
| :---------------------------- | :----------------------------------------- | :-------------------------------------------- |
| `NODE_ENV`                    | Runtime mode (`production`)                | Disables `/api/docs` Swagger UI in prod       |
| `PORT`                        | HTTP listen port                           | `4000` (or Railway-injected `$PORT`)          |
| `DATABASE_URL`                | Private PostgreSQL connection string       | Never expose publicly                         |
| `REDIS_URL`                   | Private Redis connection string            | Used for BullMQ, rate limits, insights cache  |
| `JWT_SECRET`                  | Access token signing secret (>= 32 chars)  | Generate with `openssl rand -hex 32`          |
| `JWT_REFRESH_SECRET`          | Refresh token signing secret (>= 32 chars) | Must differ from `JWT_SECRET`                 |
| `PII_ENCRYPTION_KEY`          | 64-char hex AES-256-GCM key                | Encrypts KYC numbers & MFA secrets            |
| `CORS_ORIGINS`                | Comma-separated allowed web origins        | e.g. `https://novabank.vercel.app`            |
| `STEP_UP_THRESHOLD_PAISE`     | Step-up MFA threshold in paise             | `1000000` (₹10,000)                           |
| `DAILY_LIMIT_PAISE`           | Daily transfer limit in paise              | `10000000` (₹100,000)                         |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional OTLP HTTP trace endpoint          | e.g. Grafana Tempo / Honeycomb                |
| `SENTRY_DSN`                  | Optional Sentry error & alert DSN          | Enables unhandled 5xx & reconciliation alerts |

## 3. Pre-Deploy, Migrations & Healthchecks

- `railway.json` runs `pnpm --filter @novabank/api exec prisma migrate deploy` as `preDeployCommand` before routing traffic to the new container.
- Healthchecks:
  - Liveness: `GET /api/v1/health/live` (startup timeout configured to `120s`).
  - Readiness: `GET /api/v1/health/ready` (verifies PostgreSQL + Redis connectivity).
  - Metrics: `GET /api/v1/metrics` (Prometheus exposition format).
- Graceful shutdown: `app.enableShutdownHooks()` + `SIGTERM` OTel flush ensure in-flight transactions and BullMQ jobs drain cleanly.

## 4. Rollback Procedure

1. In Railway Dashboard → **Deployments**, click **Rollback** on the previous healthy deployment (reverts container image).
2. If a schema migration was backward-incompatible, restore PostgreSQL from the pre-deploy snapshot or Point-in-Time Recovery (PITR) timestamp prior to the release.
3. Verify `GET /api/v1/health/ready` returns `200` and run `node scripts/smoke-test.mjs` against the rolled-back URL.

## 5. Backup & Restore Drill

1. **Automated Backups**: Enable daily snapshots and PITR on managed PostgreSQL.
2. **Quarterly Restore Drill**:
   - Provision a temporary isolated PostgreSQL instance from the latest snapshot (`pg_restore` or managed PITR clone).
   - Point a staging API instance at the restored DB and run:
     ```bash
     SMOKE_API_URL=https://staging-api.example.com/api/v1 node scripts/smoke-test.mjs
     ```
   - Confirm `mismatchesFound === 0`, `balanced === true`, and `auditLog` hash chain verification passes with zero breaks.
   - Destroy the temporary drill database and rotate any temporary credentials used.

## 6. Cost Notes

- **Railway Hobby/Pro**: Always-on API + worker process (~$5–$10/mo), managed Postgres + Redis (~$5–$10/mo). Keeping workers inside the persistent NestJS process avoids serverless cold-start issues and extra worker container billing.
- **Vercel Hobby/Pro**: Free tier covers Next.js customer & admin web UI.
- **Sentry & OTel**: `tracesSampleRate` is bounded to `0.1` (10%) to stay within free/low-cost ingestion tiers.
