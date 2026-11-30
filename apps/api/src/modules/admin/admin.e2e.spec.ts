import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { PrismaService } from '../prisma/prisma.service';

describe('Admin Back-Office (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  let customerToken: string;
  let customerUserId: string;
  let adminToken: string;
  let adminUserId: string;
  let complianceToken: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);

    // Register a normal customer
    const custEmail = `cust-admin-${randomUUID()}@novabank.test`;
    const custReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', 'device-admin-test-1')
      .send({
        email: custEmail,
        password: 'SuperSecureCustomerPass!2026',
        fullName: 'Customer Test',
      });
    customerToken = custReg.body.accessToken;
    customerUserId = custReg.body.user.id;

    // Create an account for the customer
    await request(app.getHttpServer())
      .post('/api/v1/accounts')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ type: 'savings' });

    // Register an admin
    const adminEmail = `admin-${randomUUID()}@novabank.test`;
    const adminReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', 'device-admin-test-2')
      .send({
        email: adminEmail,
        password: 'SuperSecureAdminPass!2026',
        fullName: 'System Admin',
      });
    adminUserId = adminReg.body.user.id;

    // Elevate admin user to 'admin' role in database
    await prisma.user.update({
      where: { id: adminUserId },
      data: { role: 'admin' },
    });

    // Re-login to get updated JWT with admin role
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Device-Fingerprint', 'device-admin-test-2')
      .send({
        email: adminEmail,
        password: 'SuperSecureAdminPass!2026',
      });
    adminToken = adminLogin.body.accessToken;

    // Register compliance user
    const compEmail = `comp-${randomUUID()}@novabank.test`;
    const compReg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', 'device-comp-test-3')
      .send({
        email: compEmail,
        password: 'SuperSecureCompPass!2026',
        fullName: 'Compliance Officer',
      });
    await prisma.user.update({
      where: { id: compReg.body.user.id },
      data: { role: 'compliance' },
    });
    const compLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Device-Fingerprint', 'device-comp-test-3')
      .send({
        email: compEmail,
        password: 'SuperSecureCompPass!2026',
      });
    complianceToken = compLogin.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests to /admin endpoints with 401', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/admin/dashboard');
    expect(res.status).toBe(401);
  });

  it('rejects regular customer requests to /admin endpoints with 403', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(res.status).toBe(403);
  });

  it('allows admin to fetch dashboard stats', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('pendingKyc');
    expect(res.body).toHaveProperty('openAlerts');
    expect(res.body).toHaveProperty('totalUsers');
    expect(res.body).toHaveProperty('recentAudit');
    expect(Array.isArray(res.body.recentAudit)).toBe(true);
  });

  it('allows compliance user to query paginated hash-chained audit log', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/audit?page=1&pageSize=10')
      .set('Authorization', `Bearer ${complianceToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('total');
    expect(res.body).toHaveProperty('entries');
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(10);
    expect(Array.isArray(res.body.entries)).toBe(true);

    if (res.body.entries.length > 0) {
      const entry = res.body.entries[0];
      expect(entry).toHaveProperty('sequence');
      expect(entry).toHaveProperty('prevHash');
      expect(entry).toHaveProperty('entryHash');
      expect(entry).toHaveProperty('action');
      expect(entry).toHaveProperty('entityType');
    }
  });

  it('allows admin to list users with KYC status and account counts', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/users?role=customer')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('total');
    expect(res.body).toHaveProperty('users');
    expect(Array.isArray(res.body.users)).toBe(true);

    const foundCust = res.body.users.find((u: { id: string }) => u.id === customerUserId);
    expect(foundCust).toBeDefined();
    expect(foundCust.role).toBe('customer');
    expect(foundCust._count.accounts).toBeGreaterThanOrEqual(1);
  });

  it('allows admin to freeze user accounts and writes an audit log entry', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${customerUserId}/freeze-accounts`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);

    // Verify all active accounts are now frozen
    const accounts = await prisma.account.findMany({
      where: { userId: customerUserId },
    });
    for (const acc of accounts) {
      expect(acc.status).toBe('frozen');
    }

    // Verify audit log entry was created
    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'admin.freeze_user_accounts',
        entityId: customerUserId,
      },
    });
    expect(audit).toBeDefined();
    expect(audit?.actorUserId).toBe(adminUserId);
  });

  it('rejects compliance role from freezing accounts (admin only)', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${customerUserId}/freeze-accounts`)
      .set('Authorization', `Bearer ${complianceToken}`);

    expect(res.status).toBe(403);
  });
});
