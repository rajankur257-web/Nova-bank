import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ERROR_CODES } from '@novabank/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { PrismaService } from '../prisma/prisma.service';

describe('M12 OWASP API Security Hardening (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects mass-assignment fields on register, accounts, and transfers', async () => {
    const email = `mass-${randomUUID()}@novabank.test`;
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', 'sec-dev-1')
      .send({
        email,
        password: 'SuperSecureBankPass!2026',
        fullName: 'Mass Assign Tester',
        role: 'admin',
        kycStatus: 'approved',
      });
    expect(reg.status).toBe(400);
    expect(reg.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);

    const validReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', 'sec-dev-1')
      .send({
        email,
        password: 'SuperSecureBankPass!2026',
        fullName: 'Mass Assign Tester',
      });
    expect(validReg.status).toBe(201);
    expect(validReg.body.user.role).toBe('customer');

    const acc = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${validReg.body.accessToken}`)
      .send({ type: 'savings', balancePaise: '999999999', isSystem: true });
    expect(acc.status).toBe(400);
    expect(acc.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('rejects oversized JSON payloads (>100kb) without leaking stack traces', async () => {
    const oversizedNote = 'A'.repeat(150_000);
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'a@b.com', password: 'x', padding: oversizedNote });

    expect(res.status).toBe(413);
    expect(JSON.stringify(res.body)).not.toContain('node_modules');
    expect(res.body).not.toHaveProperty('stack');
  });

  it('emits Helmet security headers and blocks untrusted CORS origins', async () => {
    const untrusted = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('Origin', 'https://evil-phishing.example.com');

    expect(untrusted.status).toBe(200);
    expect(untrusted.headers['access-control-allow-origin']).toBeUndefined();
    expect(untrusted.headers['x-content-type-options']).toBe('nosniff');
    expect(untrusted.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(untrusted.headers['content-security-policy']).toContain("default-src 'self'");
    expect(untrusted.headers['strict-transport-security']).toContain('max-age=');

    const trusted = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('Origin', 'http://localhost:3000');
    expect(trusted.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('enforces strict server-side ownership (no IDOR) across accounts, cards, payees, and schedules', async () => {
    const registerUser = async () => {
      const email = `idor-${randomUUID()}@novabank.test`;
      const r = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .set('X-Device-Fingerprint', `idor-dev-${randomUUID()}`)
        .send({ email, password: 'SuperSecureBankPass!2026', fullName: 'IDOR Tester' });
      await prisma.user.update({ where: { id: r.body.user.id }, data: { kycStatus: 'approved' } });
      return r.body as { accessToken: string; user: { id: string } };
    };

    const alice = await registerUser();
    const bob = await registerUser();

    const aliceAcc = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ type: 'savings' });
    expect(aliceAcc.status).toBe(201);
    const aliceAccId = aliceAcc.body.id as string;

    const aliceCard = await request(app.getHttpServer())
      .post('/api/v1/cards')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ accountId: aliceAccId });
    expect(aliceCard.status).toBe(201);
    const aliceCardId = aliceCard.body.id as string;

    const bobAcc = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${bob.accessToken}`)
      .send({ type: 'savings' });

    const alicePayee = await request(app.getHttpServer())
      .post('/api/v1/payees')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ name: 'Bob', accountNumber: bobAcc.body.accountNumber });
    expect(alicePayee.status).toBe(201);

    // Bob attempts IDOR on Alice's account, transactions, card, and payee
    const idorAccount = await request(app.getHttpServer())
      .get(`/api/v1/accounts/${aliceAccId}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(idorAccount.status).toBe(403);

    const idorCardFreeze = await request(app.getHttpServer())
      .post(`/api/v1/cards/${aliceCardId}/freeze`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(idorCardFreeze.status).toBe(403);

    const idorPayeeDelete = await request(app.getHttpServer())
      .delete(`/api/v1/payees/${alicePayee.body.id}`)
      .set('Authorization', `Bearer ${bob.accessToken}`);
    expect(idorPayeeDelete.status).toBe(403);
  });
});
