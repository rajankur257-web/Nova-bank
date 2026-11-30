# NovaBank Shared Contract

```text
REST under /api/v1, JSON, JWT bearer auth except register, login and health
  Auth:     POST /auth/register | /auth/login | /auth/refresh | /auth/logout | /auth/mfa/setup | /auth/mfa/verify | /auth/step-up
  Profile:  GET /me | POST /kyc/submit | GET /kyc/status
  Accounts: GET/POST /accounts | GET /accounts/:id | GET /accounts/:id/transactions | GET /accounts/:id/statements/:yyyy-mm
  Payees:   GET/POST /payees | DELETE /payees/:id
  Payments: POST /transfers (Idempotency-Key required) | GET /transfers/:id
            POST/GET /scheduled-payments | DELETE /scheduled-payments/:id
  Cards:    POST/GET /cards | POST /cards/:id/freeze | /unfreeze | PATCH /cards/:id/limits
  Insights: GET /insights/spending?from&to | GET/PUT /budgets
  Admin:    GET /admin/kyc | POST /admin/kyc/:id/approve|reject | GET /admin/alerts | POST /admin/alerts/:id/resolve | GET /admin/audit | GET /admin/users/:id
  Health:   GET /health/live | /health/ready
Transfer states: initiated | held_for_review | completed | failed | reversed
Risk decision: allow | step_up | hold | block
Domain events (outbox): transfer.completed, transfer.held, transfer.blocked, login.new_device, card.frozen, statement.ready
Realtime (SSE or Socket.IO, per user room): balance.updated, transfer.completed, alert.raised
Error codes (packages/shared): INSUFFICIENT_FUNDS, LIMIT_EXCEEDED, MFA_REQUIRED, RISK_BLOCKED, IDEMPOTENCY_MISMATCH, ACCOUNT_FROZEN, FORBIDDEN, VALIDATION_FAILED
Env: DATABASE_URL, REDIS_URL, JWT_SECRET, JWT_REFRESH_SECRET, PII_ENCRYPTION_KEY, CORS_ORIGINS, STEP_UP_THRESHOLD_PAISE, DAILY_LIMIT_PAISE, OTEL_EXPORTER_OTLP_ENDPOINT, SENTRY_DSN
```
