---
name: deploy-checklist
description: Use before any staging/production deployment, Dockerfile edit, or runbook/CI verification.
---

# Deployment Checklist

- **Startup validation:** Fail fast on missing or invalid env vars (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `PII_ENCRYPTION_KEY`, `CORS_ORIGINS`, etc.).
- **Health checks:** `/api/v1/health/live` (process up) and `/api/v1/health/ready` (PostgreSQL + Redis reachable).
- **Docker & containers:** Multi-stage Dockerfile, non-root user, `HEALTHCHECK`, graceful `SIGTERM` handling.
- **Migrations:** Run `prisma migrate deploy` as a pre-deploy/release command—NEVER inside the container's web start command.
- **Data safety:** Managed PostgreSQL & Redis on private network URLs; backups/PITR enabled; rotate any credentials ever exposed in logs/chats/commits.
- **Smoke test & rollback:** Run automated post-deploy smoke test (auth -> accounts -> idempotent transfer x2 -> held transfer -> admin alert -> reconciliation -> audit chain check). Keep rollback steps and runbooks current in `docs/DEPLOYMENT.md` and `docs/RUNBOOK.md`.
