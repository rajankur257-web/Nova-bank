import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ERROR_CODES } from '@novabank/shared';
import fc from 'fast-check';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { TransfersService } from './transfers.service';

describe('Payments Engine, Idempotency, Concurrency & Fast-Check Proofs (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let transfersService: TransfersService;
  let cashInAccountId: string;
  let adminSession: AccessTokenPayload;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    transfersService = app.get(TransfersService);
    await redis.getClient().flushdb();

    const cashIn = await prisma.account.findUniqueOrThrow({
      where: { systemKey: 'cash_in' },
    });
    cashInAccountId = cashIn.id;

    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'admin@novabank.test' },
    });
    adminSession = {
      sub: adminUser.id,
      email: adminUser.email,
      role: adminUser.role,
      sid: randomUUID(),
      tokenType: 'access',
    };
  });

  afterAll(async () => {
    await app.close();
  });

  async function createFundedCustomer(
    initialBalancePaise: bigint,
    kycStatus: 'approved' | 'unverified' = 'approved',
  ) {
    const email = `pay-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'Payment Customer' })
      .expect(201);

    const userId = reg.body.user.id as string;
    const accessToken = reg.body.accessToken as string;

    if (kycStatus === 'approved') {
      await prisma.user.update({
        where: { id: userId },
        data: { kycStatus: 'approved' },
      });
    }

    const accRes = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ type: 'savings' })
      .expect(201);
    const accountId = accRes.body.id as string;

    if (initialBalancePaise > 0n) {
      await prisma.$transaction(async (tx) => {
        const [firstId, secondId] = [cashInAccountId, accountId].sort();
        await tx.$queryRaw`
          SELECT "id" FROM "accounts" WHERE "id" IN (${firstId}::uuid, ${secondId}::uuid) ORDER BY "id" ASC FOR UPDATE
        `;
        await tx.ledgerJournal.create({
          data: {
            reference: `fund_${accountId}_${randomUUID()}`,
            description: 'Test simulated funding',
            entries: {
              create: [
                {
                  accountId: cashInAccountId,
                  direction: 'debit',
                  amountPaise: initialBalancePaise,
                  currency: 'INR',
                },
                {
                  accountId,
                  direction: 'credit',
                  amountPaise: initialBalancePaise,
                  currency: 'INR',
                },
              ],
            },
          },
        });
        await tx.account.update({
          where: { id: cashInAccountId },
          data: { balancePaise: { decrement: initialBalancePaise } },
        });
        await tx.account.update({
          where: { id: accountId },
          data: { balancePaise: { increment: initialBalancePaise } },
        });
      });
    }

    const session = await prisma.sessionFamily.findFirstOrThrow({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    return {
      userId,
      email,
      password,
      accessToken,
      accountId,
      sessionPayload: {
        sub: userId,
        email,
        role: 'customer',
        sid: session.id,
        tokenType: 'access' as const,
      },
    };
  }

  it('enforces idempotency mismatch, step-up threshold, account status, insufficient funds, and compensating reversals', async () => {
    const alice = await createFundedCustomer(3_000_000n, 'approved');
    const bob = await createFundedCustomer(100_000n, 'approved');

    // Missing Idempotency-Key
    await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ fromAccountId: alice.accountId, toAccountId: bob.accountId, amountPaise: '1000' })
      .expect(400);

    // Above STEP_UP_THRESHOLD_PAISE (1,000,000) without step-up token -> MFA_REQUIRED
    const aboveThreshold = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', `stepup-req-${randomUUID()}`)
      .send({
        fromAccountId: alice.accountId,
        toAccountId: bob.accountId,
        amountPaise: '1500000',
      })
      .expect(403);
    expect(aboveThreshold.body.code).toBe(ERROR_CODES.MFA_REQUIRED);

    // Obtain step-up token and complete transfer
    const stepUpRes = await request(app.getHttpServer())
      .post('/api/v1/auth/step-up')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ password: alice.password, action: 'transfer' })
      .expect(200);

    const idemKey = `tx-stepup-${randomUUID()}`;
    const txRes = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', idemKey)
      .set('X-Step-Up-Token', stepUpRes.body.stepUpToken)
      .send({
        fromAccountId: alice.accountId,
        toAccountId: bob.accountId,
        amountPaise: '1500000',
      })
      .expect(201);

    expect(txRes.body.state).toBe('completed');
    expect(txRes.body.amountPaise).toBe('1500000');

    // Same Idempotency-Key with different body -> IDEMPOTENCY_MISMATCH
    const mismatchRes = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', idemKey)
      .set('X-Step-Up-Token', stepUpRes.body.stepUpToken)
      .send({
        fromAccountId: alice.accountId,
        toAccountId: bob.accountId,
        amountPaise: '1500001',
      })
      .expect(409);
    expect(mismatchRes.body.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);

    // Insufficient funds (with Bob's own step-up token)
    const bobStepUp = await request(app.getHttpServer())
      .post('/api/v1/auth/step-up')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ password: bob.password, action: 'transfer' })
      .expect(200);

    const lowFunds = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .set('Idempotency-Key', `low-${randomUUID()}`)
      .set('X-Step-Up-Token', bobStepUp.body.stepUpToken)
      .send({
        fromAccountId: bob.accountId,
        toAccountId: alice.accountId,
        amountPaise: '99999999',
      })
      .expect(422);
    expect(lowFunds.body.code).toBe(ERROR_CODES.INSUFFICIENT_FUNDS);

    // Reverse the completed transfer via compensating journal (admin)
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@novabank.test', password: 'NovaBankAdmin!2026' })
      .expect(200);

    const revRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/transfers/${txRes.body.id}/reverse`)
      .set('Authorization', `Bearer ${adminLogin.body.accessToken}`)
      .send({ reason: 'Simulated dispute reversal' })
      .expect(200);

    expect(revRes.body.state).toBe('reversed');
    expect(revRes.body.compensatingJournalId).not.toBe(revRes.body.originalJournalId);

    const [aliceAfter, bobAfter] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: alice.accountId } }),
      prisma.account.findUniqueOrThrow({ where: { id: bob.accountId } }),
    ]);
    expect(aliceAfter.balancePaise).toBe(3_000_000n);
    expect(bobAfter.balancePaise).toBe(100_000n);

    // Original journal still exists alongside compensating journal
    const journals = await prisma.ledgerJournal.findMany({
      where: { transferId: txRes.body.id },
      include: { entries: true },
    });
    expect(journals).toHaveLength(2);
  });

  it('Proof (a): executes 200 parallel transfers between 5 accounts with zero deadlocks, zero negative balances, and unchanged total sum', async () => {
    const accounts = await Promise.all(
      Array.from({ length: 5 }, () => createFundedCustomer(2_000_000n, 'approved')),
    );
    const initialSum = 5n * 2_000_000n;

    const parallelOps = Array.from({ length: 200 }, (_, i) => {
      const from = accounts[i % 5]!;
      const to = accounts[(i + 1 + (i % 4)) % 5]!;
      return transfersService.createTransfer(from.sessionPayload, `parallel-${i}-${randomUUID()}`, {
        fromAccountId: from.accountId,
        toAccountId: to.accountId,
        amountPaise: '5000',
        currency: 'INR',
        description: `Parallel transfer ${i}`,
      });
    });

    const results = await Promise.all(parallelOps);
    expect(results).toHaveLength(200);
    for (const r of results) {
      expect(r.statusCode).toBe(201);
    }

    const dbAccounts = await prisma.account.findMany({
      where: { id: { in: accounts.map((a) => a.accountId) } },
      include: { ledgerEntries: true },
    });

    let finalSum = 0n;
    for (const acc of dbAccounts) {
      expect(acc.balancePaise >= 0n).toBe(true);
      finalSum += acc.balancePaise;

      const computed = acc.ledgerEntries.reduce(
        (sum, e) => (e.direction === 'credit' ? sum + e.amountPaise : sum - e.amountPaise),
        0n,
      );
      expect(acc.balancePaise).toBe(computed);
    }

    expect(finalSum).toBe(initialSum);
  }, 30_000);

  it('Proof (b): sending the exact same transfer 50 times concurrently with one Idempotency-Key moves money once', async () => {
    const sender = await createFundedCustomer(500_000n, 'approved');
    const receiver = await createFundedCustomer(100_000n, 'approved');
    const sharedKey = `replay-50-${randomUUID()}`;

    const responses = await Promise.all(
      Array.from({ length: 50 }, () =>
        request(app.getHttpServer())
          .post('/api/v1/transfers')
          .set('Authorization', `Bearer ${sender.accessToken}`)
          .set('Idempotency-Key', sharedKey)
          .send({
            fromAccountId: sender.accountId,
            toAccountId: receiver.accountId,
            amountPaise: '12345',
            description: '50x concurrent idempotency test',
          }),
      ),
    );

    const transferIds = new Set<string>();
    for (const res of responses) {
      expect(res.status).toBe(201);
      transferIds.add(res.body.id as string);
    }
    expect(transferIds.size).toBe(1);

    const [senderAfter, receiverAfter] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: sender.accountId } }),
      prisma.account.findUniqueOrThrow({ where: { id: receiver.accountId } }),
    ]);

    expect(senderAfter.balancePaise).toBe(500_000n - 12_345n);
    expect(receiverAfter.balancePaise).toBe(100_000n + 12_345n);
  }, 20_000);

  it('Proof (c): fast-check property test ensures random transfer and reversal sequences keep every journal balanced', async () => {
    const pool = await Promise.all(
      Array.from({ length: 3 }, () => createFundedCustomer(5_000_000n, 'approved')),
    );
    const poolIds = pool.map((p) => p.accountId);
    const expectedSum = 3n * 5_000_000n;

    type Action =
      | { kind: 'transfer'; fromIdx: number; toOffset: number; amount: number }
      | { kind: 'reverse'; transferPick: number };

    const actionArb: fc.Arbitrary<Action> = fc.oneof(
      fc.record({
        kind: fc.constant('transfer' as const),
        fromIdx: fc.integer({ min: 0, max: 2 }),
        toOffset: fc.integer({ min: 1, max: 2 }),
        amount: fc.integer({ min: 100, max: 50_000 }),
      }),
      fc.record({
        kind: fc.constant('reverse' as const),
        transferPick: fc.integer({ min: 0, max: 10 }),
      }),
    );

    await fc.assert(
      fc.asyncProperty(fc.array(actionArb, { minLength: 4, maxLength: 10 }), async (actions) => {
        const completedTransferIds: string[] = [];

        for (const action of actions) {
          if (action.kind === 'transfer') {
            const from = pool[action.fromIdx]!;
            const to = pool[(action.fromIdx + action.toOffset) % 3]!;
            try {
              const res = await transfersService.createTransfer(
                from.sessionPayload,
                `fc-${randomUUID()}`,
                {
                  fromAccountId: from.accountId,
                  toAccountId: to.accountId,
                  amountPaise: String(action.amount),
                  currency: 'INR',
                },
              );
              completedTransferIds.push(res.body.id as string);
            } catch {
              // Domain rejection (e.g., insufficient funds or daily limit) must leave ledger untouched
            }
          } else if (completedTransferIds.length > 0) {
            const targetId =
              completedTransferIds[action.transferPick % completedTransferIds.length]!;
            try {
              await transfersService.reverseTransfer(
                targetId,
                adminSession,
                'Property test reversal',
              );
            } catch {
              // Already reversed or insufficient recipient balance
            }
          }
        }

        const accounts = await prisma.account.findMany({
          where: { id: { in: poolIds } },
          include: { ledgerEntries: true },
        });
        let total = 0n;
        for (const acc of accounts) {
          expect(acc.balancePaise >= 0n).toBe(true);
          total += acc.balancePaise;
          const computed = acc.ledgerEntries.reduce(
            (s, e) => (e.direction === 'credit' ? s + e.amountPaise : s - e.amountPaise),
            0n,
          );
          expect(acc.balancePaise).toBe(computed);
        }
        expect(total).toBe(expectedSum);

        const journals = await prisma.ledgerJournal.findMany({
          where: {
            entries: {
              some: { accountId: { in: poolIds } },
            },
          },
          include: { entries: true },
        });
        for (const journal of journals) {
          expect(journal.entries.length).toBeGreaterThanOrEqual(2);
          let debits = 0n;
          let credits = 0n;
          for (const entry of journal.entries) {
            if (entry.direction === 'debit') debits += entry.amountPaise;
            else credits += entry.amountPaise;
          }
          expect(debits).toBe(credits);
        }
      }),
      { numRuns: 10 },
    );
  }, 30_000);
});
