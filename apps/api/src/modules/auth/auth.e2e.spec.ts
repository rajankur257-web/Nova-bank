import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ERROR_CODES } from '@novabank/shared';
import { config as loadDotenv } from 'dotenv';
import * as OTPAuth from 'otpauth';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule, LOG_REDACT_PATHS } from '../../app.module';
import { configureApp } from '../../app.setup';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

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

describe('Auth, Sessions, MFA, Rate Limits & Log Redaction (E2E)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  const createdEmails: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('registers with argon2id, enforces helmet & strict CORS, and serves /me', async () => {
    const email = `auth-e2e-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';
    createdEmails.push(email);

    const unauthRes = await request(app.getHttpServer()).get('/api/v1/me').expect(401);
    expect(unauthRes.body.code).toBe(ERROR_CODES.FORBIDDEN);

    const registerRes = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Origin', 'http://localhost:3000')
      .set('X-Device-Fingerprint', 'device-alpha')
      .send({
        email,
        password,
        fullName: 'Auth E2E Customer',
      })
      .expect(201);

    expect(registerRes.headers['x-content-type-options']).toBe('nosniff');
    expect(registerRes.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(registerRes.body.accessToken).toBeTruthy();
    expect(registerRes.body.refreshToken).toBeTruthy();

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(dbUser.passwordHash.startsWith('$argon2id$')).toBe(true);

    const meRes = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${registerRes.body.accessToken}`)
      .expect(200);
    expect(meRes.body.email).toBe(email);
    expect(meRes.body.passwordHash).toBeUndefined();

    // Disallowed CORS origin is not echoed
    const badCorsRes = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('Origin', 'https://evil.example.com');
    expect(badCorsRes.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rotates refresh tokens and revokes entire session family on reuse', async () => {
    const email = `reuse-e2e-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';
    createdEmails.push(email);

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'Reuse Test' })
      .expect(201);

    const token1 = reg.body.refreshToken as string;

    const rotated = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token1 })
      .expect(200);

    const token2 = rotated.body.refreshToken as string;
    const access2 = rotated.body.accessToken as string;
    expect(token2).not.toBe(token1);

    // Replay the already-used token1 -> triggers family revocation
    const reuseRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token1 })
      .expect(401);
    expect(reuseRes.body.code).toBe(ERROR_CODES.FORBIDDEN);

    // The legitimate newest token2 and access2 are now both revoked
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: token2 })
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${access2}`)
      .expect(401);
  });

  it('locks account after 5 failed logins and emits login.new_device on unseen device', async () => {
    const email = `lock-e2e-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';
    createdEmails.push(email);

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', 'known-device-1')
      .send({ email, password, fullName: 'Lockout Test' })
      .expect(201);

    // Login from a new device emits login.new_device
    const newDeviceLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Device-Fingerprint', 'brand-new-device-2')
      .send({ email, password })
      .expect(200);
    expect(newDeviceLogin.body.isNewDevice).toBe(true);

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { email } });
    const outbox = await prisma.outboxEvent.findFirst({
      where: { aggregateId: dbUser.id, eventType: 'login.new_device' },
    });
    expect(outbox).not.toBeNull();

    // 5 failed password attempts trigger lockout
    for (let attempt = 0; attempt < 5; attempt++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'WrongPassword!123' })
        .expect(401);
    }

    const lockedRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(423);
    expect(lockedRes.body.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it('completes TOTP MFA setup/verify, enforces MFA + recovery codes, and issues step-up token', async () => {
    const email = `mfa-e2e-${randomUUID()}@novabank.test`;
    const password = 'SuperSecureBankPass!2026';
    createdEmails.push(email);

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Device-Fingerprint', 'mfa-device')
      .send({ email, password, fullName: 'MFA Test' })
      .expect(201);

    const setupRes = await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${reg.body.accessToken}`)
      .expect(201);

    const secretBase32 = setupRes.body.secretBase32 as string;
    const recoveryCodes = setupRes.body.recoveryCodes as string[];
    expect(recoveryCodes).toHaveLength(8);

    // Verify encrypted in DB (secretBase32 never stored in plaintext)
    const dbUserBeforeVerify = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(dbUserBeforeVerify.mfaSecretCiphertext).toBeTruthy();
    expect(dbUserBeforeVerify.mfaSecretCiphertext).not.toContain(secretBase32);

    const totp = new OTPAuth.TOTP({
      issuer: 'NovaBank',
      label: email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });
    const code1 = totp.generate();

    await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', `Bearer ${reg.body.accessToken}`)
      .send({ code: code1 })
      .expect(200);

    // Password-only login now requires MFA
    const missingMfa = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(401);
    expect(missingMfa.body.code).toBe(ERROR_CODES.MFA_REQUIRED);

    // Login using a single-use recovery code succeeds
    const recoveryLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Device-Fingerprint', 'mfa-device')
      .send({ email, password, recoveryCode: recoveryCodes[0] })
      .expect(200);
    expect(recoveryLogin.body.accessToken).toBeTruthy();

    // Reusing the same recovery code is rejected
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password, recoveryCode: recoveryCodes[0] })
      .expect(401);

    // Step-up auth using a fresh TOTP counter token succeeds
    const futureCode = totp.generate({ timestamp: Date.now() + 30_000 });
    const stepUpRes = await request(app.getHttpServer())
      .post('/api/v1/auth/step-up')
      .set('Authorization', `Bearer ${recoveryLogin.body.accessToken}`)
      .send({ totpCode: futureCode, action: 'transfer' })
      .expect(200);
    expect(stepUpRes.body.stepUpToken).toBeTruthy();
    expect(stepUpRes.body.expiresIn).toBe(300);
  });

  it('enforces Redis rate limit on auth login', async () => {
    const email = `ratelimit-e2e-${randomUUID()}@novabank.test`;
    await redis.getClient().flushdb();

    for (let i = 0; i < 10; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'wrong-password' })
        .expect(401);
    }

    const rateLimited = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: 'wrong-password' })
      .expect(429);
    expect(rateLimited.body.code).toBe(ERROR_CODES.LIMIT_EXCEEDED);
    expect(rateLimited.headers['retry-after']).toBeDefined();
  });

  it('redacts passwords, tokens, OTPs, and secrets from pino logs', () => {
    const logChunks: string[] = [];
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(chunk.toString('utf8'));
        callback();
      },
    });

    const logger = pino(
      {
        redact: {
          paths: LOG_REDACT_PATHS,
          censor: '[REDACTED]',
        },
      },
      sink,
    );

    const secretPassword = 'MyUltraSecretPassword!99';
    const secretToken = 'jwt.secret.token.value.12345';
    const secretOtp = '654321';
    const secretKyc = 'ABCDE1234F';

    logger.info({
      req: {
        headers: {
          authorization: `Bearer ${secretToken}`,
          cookie: 'sid=secretcookie',
        },
        body: {
          email: 'aarav@novabank.test',
          password: secretPassword,
          totpCode: secretOtp,
          documentNumber: secretKyc,
        },
      },
      accessToken: secretToken,
      refreshToken: 'refresh-secret-hex-999',
    });

    const combinedLogs = logChunks.join('\n');
    expect(combinedLogs).toContain('[REDACTED]');
    expect(combinedLogs).not.toContain(secretPassword);
    expect(combinedLogs).not.toContain(secretToken);
    expect(combinedLogs).not.toContain(secretOtp);
    expect(combinedLogs).not.toContain(secretKyc);
    expect(combinedLogs).not.toContain('refresh-secret-hex-999');
  });
});
