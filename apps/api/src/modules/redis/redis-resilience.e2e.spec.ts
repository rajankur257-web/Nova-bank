import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { config as loadDotenv } from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { closeSharedRedisClient } from '../../redis/redis.provider';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from './redis.service';

for (const envPath of [
  path.resolve(__dirname, '../../../../../.env'),
  path.resolve(process.cwd(), '../../.env'),
  path.resolve(process.cwd(), '.env'),
]) {
  if (existsSync(envPath)) {
    loadDotenv({ path: envPath });
    break;
  }
}

describe('Redis Down Resilience (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const previousRedisUrl = process.env.REDIS_URL;
  const previousWorkersFlag = process.env.DISABLE_BULLMQ_WORKERS;

  beforeAll(async () => {
    await closeSharedRedisClient();
    process.env.REDIS_URL = 'redis://127.0.0.1:6399';
    process.env.DISABLE_BULLMQ_WORKERS = 'true';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RedisService)
      .useFactory({
        factory: () =>
          new RedisService({
            getOrThrow: () => 'redis://127.0.0.1:6399',
          } as unknown as ConfigService),
      })
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await closeSharedRedisClient();
    if (previousRedisUrl !== undefined) {
      process.env.REDIS_URL = previousRedisUrl;
    }
    if (previousWorkersFlag !== undefined) {
      process.env.DISABLE_BULLMQ_WORKERS = previousWorkersFlag;
    } else {
      delete process.env.DISABLE_BULLMQ_WORKERS;
    }
  });

  it('returns 200 degraded on /health/ready when Postgres is up and Redis is down', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.checks.database).toBe('up');
    expect(res.body.checks.redis).toBe('degraded');
  });

  it('allows register, login, refresh, and idempotent transfer with Postgres risk fallback when Redis is down', async () => {
    const email = `resilience-${randomUUID().slice(0, 8)}@novabank.test`;
    const password = 'ResilienceTest!2026';

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ fullName: 'Resilience User', email, password })
      .expect(201);
    expect(reg.body.accessToken).toBeTruthy();

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    expect(login.body.accessToken).toBeTruthy();
    expect(login.body.refreshToken).toBeTruthy();

    const refresh = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login.body.refreshToken })
      .expect(200);
    expect(refresh.body.accessToken).toBeTruthy();

    // Approve KYC, open an account for the new user, and fund it with a valid double-entry journal
    const userId = login.body.user.id as string;
    await prisma.user.update({
      where: { id: userId },
      data: { kycStatus: 'approved' },
    });

    const openAcc = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${refresh.body.accessToken}`)
      .send({ type: 'savings' })
      .expect(201);
    const fromAccountId = openAcc.body.id as string;

    const sysAcc = await prisma.account.findFirstOrThrow({ where: { isSystem: true } });
    const seedAmount = 500_000n;
    await prisma.$transaction(async (tx) => {
      const journal = await tx.ledgerJournal.create({
        data: {
          reference: `RESILIENCE-SEED-${randomUUID().slice(0, 8)}`,
          description: 'Resilience test double-entry seed',
        },
      });
      await tx.ledgerEntry.createMany({
        data: [
          {
            journalId: journal.id,
            accountId: sysAcc.id,
            direction: 'debit',
            amountPaise: seedAmount,
            currency: 'INR',
          },
          {
            journalId: journal.id,
            accountId: fromAccountId,
            direction: 'credit',
            amountPaise: seedAmount,
            currency: 'INR',
          },
        ],
      });
      await tx.account.update({
        where: { id: sysAcc.id },
        data: { balancePaise: { decrement: seedAmount } },
      });
      await tx.account.update({
        where: { id: fromAccountId },
        data: { balancePaise: { increment: seedAmount } },
      });
    });

    const destAcc = await prisma.account.findFirstOrThrow({
      where: { userId: { not: userId }, isSystem: false, status: 'active' },
    });

    const idemKey = `resilience-tx-${randomUUID()}`;
    const tx1 = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${refresh.body.accessToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        fromAccountId,
        toAccountId: destAcc.id,
        amountPaise: '10000',
        description: 'Redis-down resilience transfer',
      })
      .expect(201);

    expect(tx1.body.state).toBe('completed');
    expect(typeof tx1.body.riskScore).toBe('number');
    expect(tx1.body.riskDecision).toBeTruthy();

    // Retry with same Idempotency-Key must return the same transfer without double-debiting
    const tx2 = await request(app.getHttpServer())
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${refresh.body.accessToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        fromAccountId,
        toAccountId: destAcc.id,
        amountPaise: '10000',
        description: 'Redis-down resilience transfer',
      })
      .expect(201);

    expect(tx2.body.id).toBe(tx1.body.id);

    const updatedFrom = await prisma.account.findUniqueOrThrow({
      where: { id: fromAccountId },
    });
    expect(updatedFrom.balancePaise).toBe(490_000n);
  });
});
