---
name: idempotent-endpoints
description: Use when implementing or reviewing money-moving endpoints, scheduled job execution, or outbox consumers.
---

# Idempotency Rules

- Every money-moving HTTP endpoint (e.g., `POST /api/v1/transfers`) requires an `Idempotency-Key` header. Reject missing keys with `VALIDATION_FAILED`.
- Scope uniqueness in PostgreSQL by `(user_id, idempotency_key)` with a `UNIQUE` constraint.
- Hash the canonicalized request payload (SHA-256) and store `request_hash`, `status` (`in_progress` | `completed` | `failed`), `status_code`, and `response_body`.
- On replay:
  - If `request_hash` differs from the stored hash, return `409` / `IDEMPOTENCY_MISMATCH` without touching balances.
  - If `status == completed`, return the exact stored status code and response body without re-executing business logic.
  - If `status == in_progress` (concurrent duplicate), lock or return conflict/retryable response so money never moves twice.
- Scheduled payment jobs and outbox consumers must use deterministic idempotency keys (e.g., `schedule:${scheduleId}:${yyyyMmDd}` or `event:${outboxEventId}`).
