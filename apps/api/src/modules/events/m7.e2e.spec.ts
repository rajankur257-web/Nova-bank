import { randomUUID } from 'node:crypto';
import type { MessageEvent } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { PrismaService } from '../prisma/prisma.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import { DomainEventsProcessor } from './domain-events.processor';
import { OutboxRelayService } from './outbox-relay.service';
import { RealtimeService } from './realtime.service';

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 15_000,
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

function extractPdfContentText(pdfBuffer: Buffer): string {
  const raw = pdfBuffer.toString('latin1');
  const tjBlocks = [...raw.matchAll(/\[([\s\S]*?)\]\s*TJ/g)];
  const lines = tjBlocks.map((block) => {
    const hexParts = [...(block[1] ?? '').matchAll(/<([0-9a-fA-F]+)>/g)];
    return hexParts.map((m) => Buffer.from(m[1] ?? '', 'hex').toString('latin1')).join('');
  });
  return `${raw}\n${lines.join('\n')}`;
}

describe('Events, Notifications, Realtime, PDF Statements & Reconciliation (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let outboxRelay: OutboxRelayService;
  let domainEventsProcessor: DomainEventsProcessor;
  let realtimeService: RealtimeService;
  let reconciliationService: ReconciliationService;
  let cashInAccountId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    outboxRelay = app.get(OutboxRelayService);
    domainEventsProcessor = app.get(DomainEventsProcessor);
    realtimeService = app.get(RealtimeService);
    reconciliationService = app.get(ReconciliationService);

    const cashIn = await prisma.account.findUniqueOrThrow({ where: { systemKey: 'cash_in' } });
    cashInAccountId = cashIn.id;
  });

  afterAll(async () => {
    await app.close();
  });

  async function createFundedCustomer(initialBalancePaise: bigint) {
    const email = `m7-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'M7 Customer' })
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
            reference: `fund_m7_${accountId}`,
            description: 'M7 simulated funding',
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

  it('survives mid-run relay worker crash with zero lost events or duplicate notifications, and streams realtime room events', async () => {
    const sender = await createFundedCustomer(1_000_000n);
    const receiver = await createFundedCustomer(200_000n);

    const receivedRoomEvents: MessageEvent[] = [];
    const subscription = realtimeService.subscribeUserStream(receiver.userId).subscribe((evt) => {
      receivedRoomEvents.push(evt);
    });

    const txRes = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${sender.accessToken}`)
      .set('Idempotency-Key', `m7-outbox-${randomUUID()}`)
      .send({
        fromAccountId: sender.accountId,
        toAccountId: receiver.accountId,
        amountPaise: '50000',
        description: 'Outbox crash test transfer',
      })
      .expect(201);

    const outboxEvent = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: txRes.body.id, eventType: 'transfer.completed' },
    });

    // Drain pending outbox batches until our target event is published
    await waitForCondition(async () => {
      await outboxRelay.relayPendingBatch(500);
      const current = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: outboxEvent.id } });
      return current.status === 'published';
    });

    await waitForCondition(async () => {
      const processed = await prisma.processedEvent.findUnique({
        where: {
          eventId_consumer: {
            eventId: outboxEvent.id,
            consumer: 'domain_events_fanout',
          },
        },
      });
      return processed !== null;
    });

    // Simulate worker crash right before marking outbox published (reset to pending + re-relay + direct replay)
    await prisma.outboxEvent.update({
      where: { id: outboxEvent.id },
      data: { status: 'pending' },
    });
    await waitForCondition(async () => {
      await outboxRelay.relayPendingBatch(500);
      const current = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: outboxEvent.id } });
      return current.status === 'published';
    });

    await domainEventsProcessor.process({
      data: {
        outboxEventId: outboxEvent.id,
        eventType: outboxEvent.eventType,
        aggregateType: outboxEvent.aggregateType,
        aggregateId: outboxEvent.aggregateId,
        payload: outboxEvent.payload as Record<string, unknown>,
      },
    } as never);

    // Zero duplicate in-app or email notifications
    const senderNotifications = await prisma.notification.findMany({
      where: { userId: sender.userId, sourceEventId: outboxEvent.id },
    });
    const receiverNotifications = await prisma.notification.findMany({
      where: { userId: receiver.userId, sourceEventId: outboxEvent.id },
    });
    expect(senderNotifications).toHaveLength(2); // 1 in_app + 1 email
    expect(receiverNotifications).toHaveLength(2); // 1 in_app + 1 email
    expect(senderNotifications.map((n) => n.channel).sort()).toEqual(['email', 'in_app']);
    expect(receiverNotifications.map((n) => n.channel).sort()).toEqual(['email', 'in_app']);

    // Notification API works & marks read
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${receiver.accessToken}`)
      .expect(200);
    expect(listRes.body.items).toHaveLength(1);

    const readRes = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${listRes.body.items[0].id}/read`)
      .set('Authorization', `Bearer ${receiver.accessToken}`)
      .expect(200);
    expect(readRes.body.readAt).toBeTruthy();

    // Realtime events delivered to receiver room
    await waitForCondition(async () =>
      receivedRoomEvents.some((e) => e.type === 'balance.updated'),
    );
    expect(receivedRoomEvents.some((e) => e.type === 'transfer.completed')).toBe(true);

    subscription.unsubscribe();
  });

  it('generates monthly PDF statements via job and provides download endpoint', async () => {
    const customer = await createFundedCustomer(750_000n);
    const month = new Date().toISOString().slice(0, 7);

    await request(app.getHttpServer())
      .post(`/api/v1/accounts/${customer.accountId}/statements/${month}/generate`)
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(202);

    await waitForCondition(async () => {
      const stmt = await prisma.statement.findUnique({
        where: { accountId_month: { accountId: customer.accountId, month } },
      });
      return stmt?.status === 'ready';
    });

    const downloadRes = await request(app.getHttpServer())
      .get(`/api/v1/accounts/${customer.accountId}/statements/${month}`)
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(downloadRes.headers['content-type']).toContain('application/pdf');
    const pdfBuffer = downloadRes.body as Buffer;
    const pdfText = extractPdfContentText(pdfBuffer);
    expect(pdfBuffer.toString('latin1').startsWith('%PDF-1.')).toBe(true);
    expect(pdfText).toContain('NovaBank Monthly Account Statement');
    expect(pdfText).toContain(customer.accountNumber);
  });

  it('runs ledger reconciliation report and raises a critical alert on balance mismatch', async () => {
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@novabank.test', password: 'NovaBankAdmin!2026' })
      .expect(200);
    const adminToken = adminLogin.body.accessToken as string;

    const cleanRes = await request(app.getHttpServer())
      .post('/api/v1/admin/reconciliation/run')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(cleanRes.body.balanced).toBe(true);
    expect(cleanRes.body.mismatchesFound).toBe(0);
    expect(cleanRes.body.globalDebitSumPaise).toBe(cleanRes.body.globalCreditSumPaise);

    // Temporarily inject a cached balance drift on a dedicated test customer account, then restore
    const driftCustomer = await createFundedCustomer(100_000n);
    await prisma.account.update({
      where: { id: driftCustomer.accountId },
      data: { balancePaise: 999_999n },
    });

    const mismatchReport = await reconciliationService.runReconciliation();
    expect(mismatchReport.balanced).toBe(false);
    expect(mismatchReport.mismatchesFound).toBeGreaterThanOrEqual(1);
    expect(mismatchReport.mismatches.some((m) => m.accountId === driftCustomer.accountId)).toBe(
      true,
    );

    const mismatchAlert = await prisma.alert.findFirst({
      where: {
        userId: driftCustomer.userId,
        type: 'reconciliation_mismatch',
        reasonCode: 'RECONCILIATION_MISMATCH',
      },
    });
    expect(mismatchAlert).not.toBeNull();

    // Restore exact ledger balance so global invariants remain clean
    await prisma.account.update({
      where: { id: driftCustomer.accountId },
      data: { balancePaise: 100_000n },
    });
  });
});
