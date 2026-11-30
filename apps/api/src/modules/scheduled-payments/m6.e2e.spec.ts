import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ERROR_CODES } from '@novabank/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { computeLuhnCheckDigit } from '../accounts/account-number.util';
import { isLuhnValid } from '../cards/cards.service';
import { PrismaService } from '../prisma/prisma.service';
import { ScheduledPaymentsService } from './scheduled-payments.service';

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 10_000,
  intervalMs = 100,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe('Payees, Virtual Cards & Scheduled Payments (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let scheduledPaymentsService: ScheduledPaymentsService;
  let cashInAccountId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    scheduledPaymentsService = app.get(ScheduledPaymentsService);

    const cashIn = await prisma.account.findUniqueOrThrow({ where: { systemKey: 'cash_in' } });
    cashInAccountId = cashIn.id;
  });

  afterAll(async () => {
    await app.close();
  });

  async function createFundedCustomer(initialBalancePaise: bigint) {
    const email = `m6-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'M6 Customer' })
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
    const accountNumber = accRes.body.accountNumber as string;

    if (initialBalancePaise > 0n) {
      await prisma.$transaction(async (tx) => {
        const [firstId, secondId] = [cashInAccountId, accountId].sort();
        await tx.$queryRaw`
          SELECT "id" FROM "accounts" WHERE "id" IN (${firstId}::uuid, ${secondId}::uuid) ORDER BY "id" ASC FOR UPDATE
        `;
        await tx.ledgerJournal.create({
          data: {
            reference: `fund_m6_${accountId}`,
            description: 'M6 simulated funding',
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

    return { userId, email, password, accessToken, accountId, accountNumber };
  }

  it('enforces payee cooling-off period before first large transfer and checks payee ownership', async () => {
    const sender = await createFundedCustomer(2_000_000n);
    const recipient = await createFundedCustomer(100_000n);

    const payeeRes = await request(app.getHttpServer())
      .post('/api/v1/payees')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .send({ name: 'Recipient One', accountNumber: recipient.accountNumber })
      .expect(201);
    expect(payeeRes.body.coolingActive).toBe(true);

    // Large transfer during cooling-off period is rejected
    const blockedLarge = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .set('Idempotency-Key', `cool-block-${randomUUID()}`)
      .send({
        fromAccountId: sender.accountId,
        toAccountId: recipient.accountId,
        amountPaise: '200000',
      })
      .expect(422);
    expect(blockedLarge.body.code).toBe(ERROR_CODES.LIMIT_EXCEEDED);

    // Small transfer within cooling cap succeeds
    await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .set('Idempotency-Key', `cool-small-${randomUUID()}`)
      .send({
        fromAccountId: sender.accountId,
        toAccountId: recipient.accountId,
        amountPaise: '50000',
      })
      .expect(201);

    // Recipient cannot delete sender's payee
    await request(app.getHttpServer())
      .delete(`/api/v1/payees/${payeeRes.body.id}`)
      .set('Authorization', `Bearer ${recipient.accessToken}`)
      .expect(403);

    // Expire cooling-off -> large transfer succeeds
    await prisma.payee.update({
      where: { id: payeeRes.body.id },
      data: { coolingUntil: new Date(Date.now() - 10_000) },
    });

    await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .set('Idempotency-Key', `cool-after-${randomUUID()}`)
      .send({
        fromAccountId: sender.accountId,
        toAccountId: recipient.accountId,
        amountPaise: '200000',
      })
      .expect(201);
  });

  it('issues virtual cards without storing PAN/CVV, declines when frozen, and enforces limits', async () => {
    const owner = await createFundedCustomer(1_000_000n);

    const validDigit = computeLuhnCheckDigit('400000123456789');
    const invalidDigit = String((Number(validDigit) + 1) % 10);
    expect(isLuhnValid(`400000123456789${validDigit}`)).toBe(true);
    expect(isLuhnValid(`400000123456789${invalidDigit}`)).toBe(false);

    const cardRes = await request(app.getHttpServer())
      .post('/api/v1/cards')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        accountId: owner.accountId,
        dailyLimitPaise: '300000',
        perTxLimitPaise: '100000',
      })
      .expect(201);

    const cardId = cardRes.body.id as string;
    expect(cardRes.body.cardToken).toMatch(/^tok_card_[0-9a-f]{32}$/);
    expect(cardRes.body.last4).toMatch(/^\d{4}$/);

    // Verify DB row holds ONLY token + last4 and never a 16-digit PAN or CVV
    const rawRows = await prisma.$queryRaw<Array<{ row: unknown }>>`
      SELECT row_to_json(c) AS row FROM "cards" c WHERE "id" = ${cardId}::uuid
    `;
    const serializedDbRow = JSON.stringify(rawRows[0]?.row);
    expect(serializedDbRow).not.toMatch(/400000\d{10}/);
    expect(serializedDbRow).not.toContain('"cvv"');

    // Within limits succeeds
    await request(app.getHttpServer())
      .post(`/api/v1/cards/${cardId}/authorize`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ amountPaise: '50000', merchant: 'Coffee Shop' })
      .expect(200);

    // Above per-tx limit declines
    const overLimit = await request(app.getHttpServer())
      .post(`/api/v1/cards/${cardId}/authorize`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ amountPaise: '150000', merchant: 'Electronics' })
      .expect(422);
    expect(overLimit.body.code).toBe(ERROR_CODES.LIMIT_EXCEEDED);

    // Freeze card -> authorization declines with ACCOUNT_FROZEN
    await request(app.getHttpServer())
      .post(`/api/v1/cards/${cardId}/freeze`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    const frozenDecline = await request(app.getHttpServer())
      .post(`/api/v1/cards/${cardId}/authorize`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ amountPaise: '10000' })
      .expect(422);
    expect(frozenDecline.body.code).toBe(ERROR_CODES.ACCOUNT_FROZEN);

    // Unfreeze & update limits -> succeeds
    await request(app.getHttpServer())
      .post(`/api/v1/cards/${cardId}/unfreeze`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/cards/${cardId}/limits`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ dailyLimitPaise: '400000', perTxLimitPaise: '200000' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/cards/${cardId}/authorize`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ amountPaise: '150000' })
      .expect(200);
  });

  it('executes scheduled payments idempotently across worker restarts and retries failures with notification', async () => {
    const sender = await createFundedCustomer(1_000_000n);
    const recipient = await createFundedCustomer(100_000n);

    const scheduleRes = await request(app.getHttpServer())
      .post('/api/v1/scheduled-payments')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .send({
        fromAccountId: sender.accountId,
        toAccountId: recipient.accountId,
        amountPaise: '40000',
        frequency: 'once',
        nextRunAt: new Date(Date.now() - 1000).toISOString(),
      })
      .expect(201);

    const scheduleId = scheduleRes.body.id as string;

    await waitForCondition(async () => {
      const updated = await prisma.scheduledPayment.findUnique({ where: { id: scheduleId } });
      return updated?.status === 'completed';
    });

    const [senderAfterFirst, recipientAfterFirst] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: sender.accountId } }),
      prisma.account.findUniqueOrThrow({ where: { id: recipient.accountId } }),
    ]);
    expect(senderAfterFirst.balancePaise).toBe(960_000n);
    expect(recipientAfterFirst.balancePaise).toBe(140_000n);

    // Simulate worker crash & restart before status was marked completed
    const scheduleRow = await prisma.scheduledPayment.update({
      where: { id: scheduleId },
      data: { status: 'active' },
    });
    const runDateKey = scheduleRow.nextRunAt.toISOString().slice(0, 10);

    await scheduledPaymentsService.executeScheduleJob(scheduleId, runDateKey);

    const [senderAfterRestart, recipientAfterRestart] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: sender.accountId } }),
      prisma.account.findUniqueOrThrow({ where: { id: recipient.accountId } }),
    ]);
    expect(senderAfterRestart.balancePaise).toBe(960_000n);
    expect(recipientAfterRestart.balancePaise).toBe(140_000n);

    // Failed scheduled payment (990,000 > 960,000 balance) retries with backoff and writes exhaustion notification
    const failScheduleRes = await request(app.getHttpServer())
      .post('/api/v1/scheduled-payments')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .send({
        fromAccountId: sender.accountId,
        toAccountId: recipient.accountId,
        amountPaise: '990000',
        frequency: 'once',
        nextRunAt: new Date(Date.now() - 1000).toISOString(),
      })
      .expect(201);
    const failId = failScheduleRes.body.id as string;

    await waitForCondition(async () => {
      const event = await prisma.outboxEvent.findFirst({
        where: { aggregateId: failId, eventType: 'scheduled_payment.exhausted' },
      });
      return event !== null;
    }, 15_000);

    const failedSchedule = await prisma.scheduledPayment.findUniqueOrThrow({
      where: { id: failId },
    });
    expect(failedSchedule.failureCount).toBeGreaterThanOrEqual(3);
  }, 25_000);
});
