import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ERROR_CODES } from '@novabank/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { PrismaService } from '../prisma/prisma.service';
import { RiskService } from './risk.service';

describe('Risk & Fraud Engine Structuring Hold & Block (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let riskService: RiskService;
  let cashInAccountId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    riskService = app.get(RiskService);

    const cashIn = await prisma.account.findUniqueOrThrow({ where: { systemKey: 'cash_in' } });
    cashInAccountId = cashIn.id;
  });

  afterAll(async () => {
    riskService.resetConfig();
    await app.close();
  });

  async function createFundedCustomer(initialBalancePaise: bigint) {
    const email = `risk-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', 'risk-device-1')
      .send({ email, password, fullName: 'Risk Test User' })
      .expect(201);

    const userId = reg.body.user.id as string;
    const accessToken = reg.body.accessToken as string;

    await prisma.user.update({ where: { id: userId }, data: { kycStatus: 'approved' } });

    const accRes = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ type: 'savings' })
      .expect(201);
    const accountId = accRes.body.id as string;

    await prisma.$transaction(async (tx) => {
      const [firstId, secondId] = [cashInAccountId, accountId].sort();
      await tx.$queryRaw`
        SELECT "id" FROM "accounts" WHERE "id" IN (${firstId}::uuid, ${secondId}::uuid) ORDER BY "id" ASC FOR UPDATE
      `;
      await tx.ledgerJournal.create({
        data: {
          reference: `fund_risk_${accountId}`,
          description: 'Risk test funding',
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

    return { userId, email, password, accessToken, accountId };
  }

  it('holds a round-amount structuring pattern, exposes alert to admins, and releases funds on approval', async () => {
    const sender = await createFundedCustomer(5_000_000n);
    const recipient = await createFundedCustomer(100_000n);

    // Establish an approved payee so NEW_PAYEE_LARGE_AMOUNT does not fire on the structuring test
    await prisma.payee.create({
      data: {
        userId: sender.userId,
        name: 'Established Payee',
        accountNumber: (
          await prisma.account.findUniqueOrThrow({ where: { id: recipient.accountId } })
        ).accountNumber,
        coolingUntil: new Date(Date.now() - 60_000),
      },
    });

    // 1st near-limit round transfer (900,000 paise = 90% of 1,000,000 threshold) completes
    const tx1 = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .set('Idempotency-Key', `struct-1-${randomUUID()}`)
      .set('X-Device-Fingerprint', 'risk-device-1')
      .send({
        fromAccountId: sender.accountId,
        toAccountId: recipient.accountId,
        amountPaise: '900000',
        description: 'Near limit round transfer 1',
      })
      .expect(201);
    expect(tx1.body.state).toBe('completed');

    // 2nd near-limit round transfer triggers ROUND_AMOUNT_STRUCTURING -> held_for_review
    const tx2 = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .set('Idempotency-Key', `struct-2-${randomUUID()}`)
      .set('X-Device-Fingerprint', 'risk-device-1')
      .send({
        fromAccountId: sender.accountId,
        toAccountId: recipient.accountId,
        amountPaise: '900000',
        description: 'Near limit round transfer 2',
      })
      .expect(201);

    expect(tx2.body.state).toBe('held_for_review');
    expect(tx2.body.riskDecision).toBe('hold');
    expect(tx2.body.reasons).toContain('ROUND_AMOUNT_STRUCTURING');
    expect(tx2.body.alertId).toBeTruthy();

    // Balance did NOT move for held transfer #2
    const senderMid = await prisma.account.findUniqueOrThrow({ where: { id: sender.accountId } });
    expect(senderMid.balancePaise).toBe(5_000_000n - 900_000n);

    // Stored rule breakdown on transfer for auditing
    const storedTransfer = await prisma.transfer.findUniqueOrThrow({ where: { id: tx2.body.id } });
    expect(Array.isArray(storedTransfer.riskReasons)).toBe(true);

    // Admin sees the open alert
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@novabank.test', password: 'NovaBankAdmin!2026' })
      .expect(200);
    const adminToken = adminLogin.body.accessToken as string;

    const alertsRes = await request(app.getHttpServer())
      .get('/api/v1/admin/alerts?status=open')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const matchingAlert = (alertsRes.body.items as Array<{ id: string; transferId: string }>).find(
      (a) => a.id === tx2.body.alertId,
    );
    expect(matchingAlert).toBeDefined();
    expect(matchingAlert?.transferId).toBe(tx2.body.id);

    // Admin approves the held transfer -> posts ledger journal and updates balances
    const resolveRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/alerts/${tx2.body.alertId}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approve', note: 'Verified simulated customer transfer' })
      .expect(200);
    expect(resolveRes.body.transferState).toBe('completed');

    const [senderFinal, recipientFinal] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: sender.accountId } }),
      prisma.account.findUniqueOrThrow({ where: { id: recipient.accountId } }),
    ]);
    expect(senderFinal.balancePaise).toBe(5_000_000n - 1_800_000n);
    expect(recipientFinal.balancePaise).toBe(100_000n + 1_800_000n);

    // High-risk block test: repeated failed attempts + structuring -> RISK_BLOCKED & logged
    for (let i = 0; i < 3; i++) {
      await riskService.recordFailedAttempt(sender.userId);
    }

    const blockedRes = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .set('Idempotency-Key', `struct-block-${randomUUID()}`)
      .set('X-Device-Fingerprint', 'risk-device-1')
      .send({
        fromAccountId: sender.accountId,
        toAccountId: recipient.accountId,
        amountPaise: '900000',
      })
      .expect(422);
    expect(blockedRes.body.code).toBe(ERROR_CODES.RISK_BLOCKED);

    const blockedOutbox = await prisma.outboxEvent.findFirst({
      where: { aggregateId: blockedRes.body.details.transferId, eventType: 'transfer.blocked' },
    });
    expect(blockedOutbox).not.toBeNull();
  });
});
