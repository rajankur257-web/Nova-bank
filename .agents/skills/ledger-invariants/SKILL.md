---
name: ledger-invariants
description: Use when designing, modifying, or testing ledger schemas, journals, entries, reversals, or balance reconciliation.
---

# Double-Entry Ledger Rules

- Every financial movement creates one `LedgerJournal` and 2+ `LedgerEntry` rows (`debit` or `credit`) with `amount_paise > 0`.
- Per journal: `sum(debit.amount_paise) == sum(credit.amount_paise)`. Enforced in PostgreSQL by a `DEFERRABLE INITIALLY DEFERRED` constraint trigger at commit time.
- `LedgerEntry` and `LedgerJournal` are append-only: PostgreSQL `BEFORE UPDATE OR DELETE` triggers must reject any mutation.
- Reversals are new compensating `LedgerJournal` records (swapping debit/credit directions and linking `reverses_journal_id`), never updates or deletes.
- Customer accounts (`savings`, `current`) have `CHECK (balance_paise >= 0)` in PostgreSQL. System accounts (`cash_in`, `cash_out`, `fees`, `suspense`) hold system float/contra balances.
- Lock all involved accounts in ONE database transaction in ascending `id` order (`SELECT ... FROM accounts WHERE id IN (...) ORDER BY id ASC FOR UPDATE`) before checking balances or writing entries.
- Always maintain and run invariant tests: (1) zero-sum across all accounts (`sum(all debits) == sum(all credits)`), (2) cached `balance_paise` matches ledger entry sum per account, (3) 200+ concurrent transfers never deadlock or go negative, (4) `fast-check` property test over random transfer/reversal sequences.
