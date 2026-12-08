# NovaBank Incident Runbook

## 1. Reconciliation Failure (`RECONCILIATION_ALERT` / `reconciliation_mismatch`)

**Symptom:** Nightly or manual reconciliation reports `mismatchesFound > 0`, logs `RECONCILIATION_ALERT`, raises an open `Alert` of type `reconciliation_mismatch`, or increments `novabank_reconciliation_mismatches_total > 0`.

**Immediate Actions:**

1. **Pause outbound money movement (if active drift is ongoing):** Check `GET /api/v1/admin/alerts?status=open` and `GET /api/v1/admin/reconciliation/latest` to inspect which `accountId`(s) have `cachedBalancePaise !== ledgerBalancePaise`.
2. **Freeze affected account(s):** Use `/admin/users` or `POST /api/v1/admin/users/:id/freeze-accounts` to prevent further debits while investigating.
3. **Inspect Ledger & Audit Trail:**
   - Query `ledger_entries` for the affected `account_id` and verify `SUM(credits) - SUM(debits)` against `accounts.balance_paise`.
   - Verify no direct SQL bypassed the `LedgerEntry` immutability triggers and inspect `GET /api/v1/admin/audit` for recent actions on that account.
4. **Root Cause & Remediation:**
   - Never `UPDATE` or `DELETE` `ledger_entries` (DB triggers enforce append-only).
   - If a bug updated `accounts.balance_paise` out of sync with `ledger_entries`, deploy the fix first, then reconcile using a documented compensating journal or admin-audited balance sync script, and re-run `POST /api/v1/admin/reconciliation/run` until `mismatchesFound === 0`.

---

## 2. Stuck Outbox / Delayed Notifications & Statements

**Symptom:** `outbox_events` rows remain in `status = 'pending'` or `failed`, or realtime `balance.updated` / emails stop arriving.

**Immediate Actions:**

1. **Check API & Redis Readiness:** Hit `GET /api/v1/health/ready` to confirm PostgreSQL and Redis are reachable.
2. **Inspect Outbox Table:**
   ```sql
   SELECT status, event_type, COUNT(*), MIN(created_at)
   FROM outbox_events
   GROUP BY status, event_type;
   ```
3. **Check BullMQ & Worker Logs:** Look for `OutboxService` or `NotificationsProcessor` errors in Railway logs.
4. **Recover Safely:**
   - Restart the API/worker service (graceful `SIGTERM` drains active jobs; startup resumes polling `pending` outbox rows).
   - If rows entered `failed` due to a transient downstream outage (e.g. SMTP), reset them to `pending` after fixing the downstream dependency:
     ```sql
     UPDATE outbox_events SET status = 'pending', attempts = 0 WHERE status = 'failed';
     ```
   - Consumers are idempotent (`processed_events` unique `(event_id, consumer)`), so replaying pending events will not duplicate emails or notifications.

---

## 3. High 5xx Error Spike (`ERROR_SPIKE_ALERT`)

**Symptom:** `novabank_http_5xx_errors_total` spikes (>= 5 unhandled 5xx errors within 60s), triggering `ERROR_SPIKE_ALERT` and Sentry notification.

**Immediate Actions:**

1. Check `GET /api/v1/health/ready` to isolate DB/Redis outages vs application bugs.
2. Filter structured `pino` logs by `"level":50` and correlate `req.id` (`X-Request-Id`) with Sentry stack traces.
3. If caused by a recent release, execute the **Rollback Procedure** in [`docs/DEPLOYMENT.md`](./DEPLOYMENT.md).

## Redis Troubleshooting

NovaBank is tuned for the **Redis Cloud Free Plan** (`30 MB`, `100 ops/sec`, `30` max connections).

1. **Check live Redis usage and ops/sec:**
   ```bash
   REDIS_URL="redis://default:<password>@<endpoint>" npx tsx scripts/redis-usage.ts
   ```
   Verify `connected_clients` stays well below `30` and `instantaneous_ops_per_sec` stays well below `100`.
2. **Verify API resilience when Redis is degraded:**
   - `GET /api/v1/health/ready` returns `HTTP 200` with `checks.database: "up"` and `checks.redis: "degraded"` if only Redis is down.
   - Login, registration, token refresh, logout, and idempotent transfers continue operating via PostgreSQL fallbacks.
3. **Reduce background Redis load immediately:**
   - Set `DISABLE_BULLMQ_WORKERS=true` in the API environment to stop BullMQ worker polling (`autorun: false`) and background outbox/schedule intervals while keeping HTTP API traffic operational.
