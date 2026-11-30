import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ERROR_CODES } from '@novabank/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { categorizeDescription } from './insights.service';

describe('M11 Insights: Categorization, Budgets, Forecast & Redis Cache (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let cashInAccountId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);

    const cashIn = await prisma.account.findUniqueOrThrow({ where: { systemKey: 'cash_in' } });
    cashInAccountId = cashIn.id;
  });

  afterAll(async () => {
    await app.close();
  });

  async function createCustomerWithAccount(balancePaise: bigint) {
    const email = `insights-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureInsightsPass!2026';

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', `insights-dev-${randomUUID()}`)
      .send({ email, password, fullName: 'Insights Fixture User' });

    const userId = reg.body.user.id as string;
    const accessToken = reg.body.accessToken as string;

    await prisma.user.update({
      where: { id: userId },
      data: { kycStatus: 'approved' },
    });

    const accRes = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ type: 'savings' });

    const accountId = accRes.body.id as string;

    await prisma.$transaction(async (tx) => {
      const journal = await tx.ledgerJournal.create({
        data: {
          reference: `INSIGHTS-SEED-${randomUUID()}`,
          description: 'Initial salary deposit',
        },
      });
      await tx.ledgerEntry.createMany({
        data: [
          {
            journalId: journal.id,
            accountId: cashInAccountId,
            direction: 'debit',
            amountPaise: balancePaise,
            currency: 'INR',
          },
          {
            journalId: journal.id,
            accountId,
            direction: 'credit',
            amountPaise: balancePaise,
            currency: 'INR',
          },
        ],
      });
      await tx.account.update({
        where: { id: cashInAccountId },
        data: { balancePaise: { decrement: balancePaise } },
      });
      await tx.account.update({
        where: { id: accountId },
        data: { balancePaise },
      });
    });

    return { userId, accessToken, accountId };
  }

  it('categorizes merchant and keyword descriptions accurately', () => {
    expect(categorizeDescription('Swiggy Instamart order #123')).toBe('food');
    expect(categorizeDescription('Monthly apartment rent')).toBe('housing');
    expect(categorizeDescription('BESCOM electricity bill')).toBe('utilities');
    expect(categorizeDescription('Uber trip to airport')).toBe('transport');
    expect(categorizeDescription('Amazon electronics store')).toBe('shopping');
    expect(categorizeDescription('IMPS transfer to payee')).toBe('transfers');
    expect(categorizeDescription('Miscellaneous adjustment')).toBe('other');
  });

  it('supports category overrides without mutating ledger, triggers budget alerts, forecasts recurring payments, and invalidates Redis cache on new transactions', async () => {
    const alice = await createCustomerWithAccount(1_000_000n); // ₹10,000.00
    const bob = await createCustomerWithAccount(500_000n);

    // 1. Create fixture debit transactions for Alice
    const tx1 = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', `ins-1-${randomUUID()}`)
      .send({
        fromAccountId: alice.accountId,
        toAccountId: bob.accountId,
        amountPaise: '45000', // ₹450.00
        description: 'Swiggy dinner order',
      });
    expect(tx1.status).toBe(201);
    const swiggyJournalId = tx1.body.journalId as string;

    const tx2 = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', `ins-2-${randomUUID()}`)
      .send({
        fromAccountId: alice.accountId,
        toAccountId: bob.accountId,
        amountPaise: '50000', // ₹500.00
        description: 'Uber airport cab',
      });
    expect(tx2.status).toBe(201);

    // 2. Verify initial spending insights & Redis cache population
    const verBefore = await redis.getClient().get(`insights:ver:${alice.userId}`);
    const spending1 = await request(app.getHttpServer())
      .get('/api/v1/insights/spending')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(spending1.status).toBe(200);
    expect(spending1.body.totalSpentPaise).toBe('95000');
    const foodBefore = spending1.body.categories.find(
      (c: { category: string }) => c.category === 'food',
    );
    expect(foodBefore.spentPaise).toBe('45000');
    expect(Array.isArray(spending1.body.monthlySummary)).toBe(true);
    expect(spending1.body.monthlySummary.length).toBeGreaterThanOrEqual(1);

    const cachedKeys = await redis.getClient().keys(`insights:v*:${alice.userId}:spending:*`);
    expect(cachedKeys.length).toBeGreaterThanOrEqual(1);

    // 3. Verify categorized transactions list and IDOR protection on override
    const txListRes = await request(app.getHttpServer())
      .get('/api/v1/insights/transactions')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(txListRes.status).toBe(200);
    const swiggyItem = txListRes.body.items.find(
      (i: { journalId: string }) => i.journalId === swiggyJournalId,
    );
    expect(swiggyItem.autoCategory).toBe('food');
    expect(swiggyItem.category).toBe('food');
    expect(swiggyItem.isOverridden).toBe(false);

    // Third-party user Charlie cannot override Alice's journal
    const charlie = await createCustomerWithAccount(100_000n);
    const idorOverride = await request(app.getHttpServer())
      .put(`/api/v1/insights/transactions/${swiggyJournalId}/category`)
      .set('Authorization', `Bearer ${charlie.accessToken}`)
      .send({ category: 'shopping' });
    expect(idorOverride.status).toBe(403);
    expect(idorOverride.body.code).toBe(ERROR_CODES.FORBIDDEN);

    // 4. Alice overrides Swiggy journal to 'shopping'; ledger description remains unchanged
    const overrideRes = await request(app.getHttpServer())
      .put(`/api/v1/insights/transactions/${swiggyJournalId}/category`)
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ category: 'shopping' });
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body.category).toBe('shopping');

    const journalInDb = await prisma.ledgerJournal.findUniqueOrThrow({
      where: { id: swiggyJournalId },
    });
    expect(journalInDb.description).toContain('Swiggy dinner order');

    const spendingAfterOverride = await request(app.getHttpServer())
      .get('/api/v1/insights/spending')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    const shoppingCat = spendingAfterOverride.body.categories.find(
      (c: { category: string }) => c.category === 'shopping',
    );
    const foodAfter = spendingAfterOverride.body.categories.find(
      (c: { category: string }) => c.category === 'food',
    );
    expect(shoppingCat.spentPaise).toBe('45000');
    expect(foodAfter.spentPaise).toBe('0');

    // 5. Upsert a budget on 'shopping' that triggers threshold alert (45000 / 50000 = 90% >= 80%)
    const budgetRes = await request(app.getHttpServer())
      .put('/api/v1/budgets')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({
        category: 'shopping',
        monthlyLimitPaise: '50000',
        alertThresholdPct: 80,
      });
    expect(budgetRes.status).toBe(200);

    const budgetsList = await request(app.getHttpServer())
      .get('/api/v1/budgets')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(budgetsList.status).toBe(200);
    const shoppingBudget = budgetsList.body.items.find(
      (b: { category: string }) => b.category === 'shopping',
    );
    expect(shoppingBudget.utilizationPct).toBe(90);
    expect(shoppingBudget.alertTriggered).toBe(true);

    const budgetNotifs = await prisma.notification.findMany({
      where: { userId: alice.userId, eventType: 'budget.threshold' },
    });
    expect(budgetNotifs.length).toBe(1);

    // 6. Create a recurring weekly scheduled payment and check 30-day cash-flow forecast
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const schedRes = await request(app.getHttpServer())
      .post('/api/v1/scheduled-payments')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({
        fromAccountId: alice.accountId,
        toAccountId: bob.accountId,
        amountPaise: '100000', // ₹1,000.00 weekly
        frequency: 'weekly',
        nextRunAt: tomorrow,
      });
    expect(schedRes.status).toBe(201);

    const forecastRes = await request(app.getHttpServer())
      .get('/api/v1/insights/forecast?days=30')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(forecastRes.status).toBe(200);
    expect(forecastRes.body.currentBalancePaise).toBe('905000'); // 1,000,000 - 95,000
    expect(forecastRes.body.upcomingPayments.length).toBeGreaterThanOrEqual(4);
    expect(BigInt(forecastRes.body.projectedOutflowPaise)).toBeGreaterThanOrEqual(400_000n);

    // 7. New transaction invalidates Redis cache (version increments)
    const verMid = await redis.getClient().get(`insights:ver:${alice.userId}`);
    const tx3 = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', `ins-3-${randomUUID()}`)
      .send({
        fromAccountId: alice.accountId,
        toAccountId: bob.accountId,
        amountPaise: '25000',
        description: 'Zomato lunch',
      });
    expect(tx3.status).toBe(201);

    const verAfter = await redis.getClient().get(`insights:ver:${alice.userId}`);
    expect(Number(verAfter)).toBeGreaterThan(Number(verMid ?? verBefore ?? '0'));

    const spendingAfterTx3 = await request(app.getHttpServer())
      .get('/api/v1/insights/spending')
      .set('Authorization', `Bearer ${alice.accessToken}`);
    expect(spendingAfterTx3.body.totalSpentPaise).toBe('120000');
  });
});
