import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { config as loadDotenv } from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../../generated/prisma/client';

const envCandidates = [
  path.resolve(__dirname, '../../../../../.env'),
  path.resolve(process.cwd(), '../../.env'),
  path.resolve(process.cwd(), '.env'),
];
for (const envPath of envCandidates) {
  if (existsSync(envPath)) {
    loadDotenv({ path: envPath });
    break;
  }
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL must be set to run ledger invariant tests');
}

const adapter = new PrismaPg({ connectionString: databaseUrl });
const prisma = new PrismaClient({ adapter });

describe('PostgreSQL ledger invariants and constraints', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('maintains global zero-sum and matches cached balances with ledger entries', async () => {
    const accounts = await prisma.$transaction(
      (tx) =>
        tx.account.findMany({
          include: { ledgerEntries: true },
        }),
      { isolationLevel: 'RepeatableRead' },
    );
    expect(accounts.length).toBeGreaterThanOrEqual(7);

    let systemAndCustomerTotal = 0n;
    for (const account of accounts) {
      systemAndCustomerTotal += account.balancePaise;
      const computedBalance = account.ledgerEntries.reduce((sum, entry) => {
        return entry.direction === 'credit' ? sum + entry.amountPaise : sum - entry.amountPaise;
      }, 0n);
      expect(account.balancePaise).toBe(computedBalance);
    }

    expect(systemAndCustomerTotal).toBe(0n);
  });

  it('rejects committing an unbalanced ledger journal via deferred trigger', async () => {
    const customerAccount = await prisma.account.findFirstOrThrow({
      where: { isSystem: false },
    });
    const journalId = randomUUID();
    const entryId = randomUUID();

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          INSERT INTO "ledger_journals" ("id", "reference", "description")
          VALUES (${journalId}::uuid, ${`unbalanced_${journalId}`}, 'Invalid unbalanced test')
        `;
        await tx.$executeRaw`
          INSERT INTO "ledger_entries" ("id", "journal_id", "account_id", "direction", "amount_paise", "currency")
          VALUES (${entryId}::uuid, ${journalId}::uuid, ${customerAccount.id}::uuid, 'credit'::"EntryDirection", 1000, 'INR')
        `;
      }),
    ).rejects.toThrow(/Unbalanced ledger journal|must contain at least 2 entries/i);
  });

  it('blocks UPDATE and DELETE on ledger_entries and audit_logs', async () => {
    const entry = await prisma.ledgerEntry.findFirstOrThrow();
    await expect(
      prisma.$executeRaw`
        UPDATE "ledger_entries" SET "amount_paise" = 999999 WHERE "id" = ${entry.id}::uuid
      `,
    ).rejects.toThrow(/append-only and immutable/i);

    await expect(
      prisma.$executeRaw`
        DELETE FROM "ledger_entries" WHERE "id" = ${entry.id}::uuid
      `,
    ).rejects.toThrow(/append-only and immutable/i);

    const audit = await prisma.auditLog.findFirstOrThrow();
    await expect(
      prisma.$executeRaw`
        UPDATE "audit_logs" SET "action" = 'tampered' WHERE "id" = ${audit.id}::uuid
      `,
    ).rejects.toThrow(/append-only and immutable/i);
  });

  it('prevents customer account balance from going below zero', async () => {
    const customerAccount = await prisma.account.findFirstOrThrow({
      where: { isSystem: false },
    });

    await expect(
      prisma.$executeRaw`
        UPDATE "accounts" SET "balance_paise" = -1 WHERE "id" = ${customerAccount.id}::uuid
      `,
    ).rejects.toThrow(/accounts_customer_non_negative_balance_check/i);
  });

  it('enforces unique (user_id, idempotency_key) constraint', async () => {
    const user = await prisma.user.findFirstOrThrow({ where: { role: 'customer' } });
    const key = `idem_test_${randomUUID()}`;

    await prisma.idempotencyKey.create({
      data: {
        userId: user.id,
        idempotencyKey: key,
        endpoint: 'POST /api/v1/transfers',
        requestHash: 'abc123',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(
      prisma.idempotencyKey.create({
        data: {
          userId: user.id,
          idempotencyKey: key,
          endpoint: 'POST /api/v1/transfers',
          requestHash: 'abc123',
          expiresAt: new Date(Date.now() + 60_000),
        },
      }),
    ).rejects.toThrow();

    await prisma.idempotencyKey.deleteMany({
      where: { userId: user.id, idempotencyKey: key },
    });
  });
});
