import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ERROR_CODES } from '@novabank/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { isValidAccountNumber } from './account-number.util';

describe('Accounts & Simulated KYC (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let encryption: EncryptionService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    encryption = app.get(EncryptionService);
    await redis.getClient().flushdb();
  });

  afterAll(async () => {
    await app.close();
  });

  it('enforces KYC limits until admin approval, stores encrypted KYC ciphertext, and prevents cross-user IDOR', async () => {
    const emailA = `usera-${randomUUID()}@novabank.test`;
    const emailB = `userb-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';

    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: emailA, password, fullName: 'User A' })
      .expect(201);
    const tokenA = regA.body.accessToken as string;
    const userAId = regA.body.user.id as string;

    const regB = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: emailB, password, fullName: 'User B' })
      .expect(201);
    const tokenB = regB.body.accessToken as string;
    const userBId = regB.body.user.id as string;

    // Unverified user A can open 1 savings account with valid Luhn check digit
    const accARes = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ type: 'savings' })
      .expect(201);
    expect(isValidAccountNumber(accARes.body.accountNumber)).toBe(true);
    expect(accARes.body.limitedByKyc).toBe(true);

    // Unverified user A cannot open a current account or a second savings account
    await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ type: 'current' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ type: 'savings' })
      .expect(403);

    // User B opens an account
    const accBRes = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ type: 'savings' })
      .expect(201);
    const accountBId = accBRes.body.id as string;

    // IDOR checks: User A cannot read, view transactions, or close User B's account
    const readB = await request(app.getHttpServer())
      .get(`/api/v1/accounts/${accountBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);
    expect(readB.body.code).toBe(ERROR_CODES.FORBIDDEN);

    await request(app.getHttpServer())
      .get(`/api/v1/accounts/${accountBId}/transactions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/accounts/${accountBId}/close`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);

    // User A submits simulated KYC -> stored as AES-256-GCM ciphertext in DB
    const simDocNumber = 'TESTPAN9876Z';
    const kycSubmitRes = await request(app.getHttpServer())
      .post('/api/v1/kyc/submit')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ documentType: 'pan', documentNumber: simDocNumber })
      .expect(201);
    expect(kycSubmitRes.body.kycStatus).toBe('pending');
    expect(kycSubmitRes.body.maskedDocumentNumber).toBe('********876Z');

    const dbUserA = await prisma.user.findUniqueOrThrow({ where: { id: userAId } });
    expect(dbUserA.kycDocNumberCiphertext).toBeTruthy();
    expect(dbUserA.kycDocNumberCiphertext).not.toContain(simDocNumber);
    expect(encryption.decrypt(dbUserA.kycDocNumberCiphertext!)).toBe(simDocNumber);

    // User B cannot view User A's KYC or access admin KYC endpoints
    await request(app.getHttpServer())
      .get('/api/v1/admin/kyc')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/kyc/${userAId}/approve`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(403);

    // User B's own /kyc/status shows unverified, never User A's data
    const statusB = await request(app.getHttpServer())
      .get('/api/v1/kyc/status')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(statusB.body.kycStatus).toBe('unverified');
    expect(statusB.body.maskedDocumentNumber).toBeNull();

    // Seeded admin logs in, rejects first, then approves after resubmission
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@novabank.test', password: 'NovaBankAdmin!2026' })
      .expect(200);
    const adminToken = adminLogin.body.accessToken as string;

    const pendingQueue = await request(app.getHttpServer())
      .get('/api/v1/admin/kyc')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      (pendingQueue.body.items as Array<{ userId: string }>).some((i) => i.userId === userAId),
    ).toBe(true);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/kyc/${userAId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Simulated blur in test document' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/kyc/submit')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ documentType: 'pan', documentNumber: simDocNumber })
      .expect(201);

    const approveRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/kyc/${userAId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(approveRes.body.kycStatus).toBe('approved');

    // Now KYC-approved User A can open a current account
    const currentAccRes = await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ type: 'current' })
      .expect(201);
    expect(currentAccRes.body.type).toBe('current');
    expect(currentAccRes.body.limitedByKyc).toBe(false);
    expect(isValidAccountNumber(currentAccRes.body.accountNumber)).toBe(true);

    // Verify User B still has unverified status
    const dbUserB = await prisma.user.findUniqueOrThrow({ where: { id: userBId } });
    expect(dbUserB.kycStatus).toBe('unverified');
  });
});
