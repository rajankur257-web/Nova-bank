import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ERROR_CODES } from '@novabank/shared';
import argon2 from 'argon2';
import * as OTPAuth from 'otpauth';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { safeRedis } from '../../redis/redis.provider';
import { RedisService } from '../redis/redis.service';
import type { AccessTokenPayload, StepUpTokenPayload } from './auth.types';
import type {
  LoginDto,
  LogoutDto,
  MfaVerifyDto,
  RefreshDto,
  RegisterDto,
  StepUpDto,
} from './dto/auth.dto';

export interface RequestMeta {
  ipAddress: string;
  userAgent: string;
  deviceFingerprint?: string;
}

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const STEP_UP_TOKEN_TTL_SECONDS = 5 * 60;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  async register(dto: RegisterDto, meta: RequestMeta) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'An account with this email already exists',
        HttpStatus.CONFLICT,
      );
    }

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });

    const fingerprintHash = this.computeFingerprint(meta, dto.deviceFingerprint);

    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
          fullName: dto.fullName.trim(),
          role: 'customer',
        },
      });

      await tx.knownDevice.create({
        data: {
          userId: user.id,
          fingerprintHash,
          label: meta.userAgent.slice(0, 120) || 'Initial device',
        },
      });

      const tokens = await this.createSessionAndTokens(tx, user, fingerprintHash, meta);

      await this.audit.record(
        {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'auth.register',
          entityType: 'user',
          entityId: user.id,
          payload: { email: user.email },
        },
        tx,
      );

      return {
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          kycStatus: user.kycStatus,
          mfaEnabled: user.mfaEnabled,
        },
        ...tokens,
      };
    });

    return result;
  }

  async login(dto: LoginDto, meta: RequestMeta) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Invalid email or password',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Account temporarily locked due to repeated failed login attempts',
        HttpStatus.LOCKED,
        { lockedUntil: user.lockedUntil.toISOString() },
      );
    }

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) {
      await this.recordFailedLogin(user.id, user.role, user.failedLoginAttempts);
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Invalid email or password',
        HttpStatus.UNAUTHORIZED,
      );
    }

    let updatedCounter: number | undefined;
    let usedRecoveryCodeId: string | undefined;

    if (user.mfaEnabled) {
      if (!dto.totpCode && !dto.recoveryCode) {
        throw new DomainException(
          ERROR_CODES.MFA_REQUIRED,
          'MFA code or recovery code is required',
          HttpStatus.UNAUTHORIZED,
        );
      }

      if (dto.totpCode) {
        if (!user.mfaSecretCiphertext) {
          throw new DomainException(
            ERROR_CODES.FORBIDDEN,
            'MFA configuration invalid',
            HttpStatus.UNAUTHORIZED,
          );
        }
        const secretBase32 = this.encryption.decrypt(user.mfaSecretCiphertext);
        const totp = this.buildTotp(user.email, secretBase32);
        const delta = totp.validate({
          token: dto.totpCode,
          window: 1,
          ...(user.mfaLastCounter !== null ? { afterCounter: user.mfaLastCounter } : {}),
        });
        if (delta === null) {
          await this.recordFailedLogin(user.id, user.role, user.failedLoginAttempts);
          throw new DomainException(
            ERROR_CODES.MFA_REQUIRED,
            'Invalid MFA code',
            HttpStatus.UNAUTHORIZED,
          );
        }
        updatedCounter = totp.counter() + delta;
      } else if (dto.recoveryCode) {
        const normalized = dto.recoveryCode.trim().toUpperCase();
        const codeHash = this.encryption.sha256Hex(normalized);
        const matchingCode = await this.prisma.mfaRecoveryCode.findFirst({
          where: {
            userId: user.id,
            codeHash,
            usedAt: null,
          },
        });
        if (!matchingCode) {
          await this.recordFailedLogin(user.id, user.role, user.failedLoginAttempts);
          throw new DomainException(
            ERROR_CODES.MFA_REQUIRED,
            'Invalid MFA recovery code',
            HttpStatus.UNAUTHORIZED,
          );
        }
        usedRecoveryCodeId = matchingCode.id;
      }
    }

    const fingerprintHash = this.computeFingerprint(meta, dto.deviceFingerprint);

    return this.prisma.$transaction(async (tx) => {
      if (usedRecoveryCodeId) {
        const claimed = await tx.mfaRecoveryCode.updateMany({
          where: { id: usedRecoveryCodeId, usedAt: null },
          data: { usedAt: now },
        });
        if (claimed.count !== 1) {
          throw new DomainException(
            ERROR_CODES.MFA_REQUIRED,
            'Invalid MFA recovery code',
            HttpStatus.UNAUTHORIZED,
          );
        }
      }

      await tx.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          ...(updatedCounter !== undefined ? { mfaLastCounter: updatedCounter } : {}),
        },
      });

      const knownDevice = await tx.knownDevice.findUnique({
        where: {
          userId_fingerprintHash: {
            userId: user.id,
            fingerprintHash,
          },
        },
      });

      let isNewDevice = false;
      if (!knownDevice) {
        isNewDevice = true;
        await tx.knownDevice.create({
          data: {
            userId: user.id,
            fingerprintHash,
            label: meta.userAgent.slice(0, 120) || 'Unknown device',
          },
        });

        await tx.outboxEvent.create({
          data: {
            eventType: 'login.new_device',
            aggregateType: 'user',
            aggregateId: user.id,
            payload: {
              userId: user.id,
              deviceFingerprintHash: fingerprintHash,
              userAgent: meta.userAgent.slice(0, 120),
              occurredAt: now.toISOString(),
            },
          },
        });
      } else {
        await tx.knownDevice.update({
          where: { id: knownDevice.id },
          data: { lastSeenAt: now },
        });
      }

      const tokens = await this.createSessionAndTokens(tx, user, fingerprintHash, meta);

      await this.audit.record(
        {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'auth.login',
          entityType: 'user',
          entityId: user.id,
          payload: { isNewDevice, mfaUsed: user.mfaEnabled },
        },
        tx,
      );

      return {
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          kycStatus: user.kycStatus,
          mfaEnabled: user.mfaEnabled,
        },
        isNewDevice,
        ...tokens,
      };
    });
  }

  async refresh(dto: RefreshDto) {
    const tokenHash = this.encryption.sha256Hex(dto.refreshToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { family: true, user: true },
    });

    if (!existing) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Invalid refresh token',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const now = new Date();
    if (
      existing.usedAt !== null ||
      existing.revokedAt !== null ||
      existing.family.revokedAt !== null
    ) {
      await this.revokeSessionFamily(
        existing.familyId,
        existing.userId,
        existing.user.role,
        'refresh_token_reuse_detected',
      );
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Refresh token reuse detected; session family revoked',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (existing.expiresAt <= now) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Refresh token expired',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const rotated = await this.prisma.$transaction(async (tx) => {
      const marked = await tx.refreshToken.updateMany({
        where: {
          id: existing.id,
          usedAt: null,
          revokedAt: null,
        },
        data: { usedAt: now },
      });

      if (marked.count !== 1) {
        return null;
      }

      const nextRawToken = randomBytes(32).toString('hex');
      const nextTokenHash = this.encryption.sha256Hex(nextRawToken);
      await tx.refreshToken.create({
        data: {
          familyId: existing.familyId,
          userId: existing.userId,
          tokenHash: nextTokenHash,
          expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000),
        },
      });

      return nextRawToken;
    });

    if (!rotated) {
      await this.revokeSessionFamily(
        existing.familyId,
        existing.userId,
        existing.user.role,
        'refresh_token_concurrent_reuse_detected',
      );
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Refresh token reuse detected; session family revoked',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const accessToken = await this.signAccessToken({
      sub: existing.user.id,
      email: existing.user.email,
      role: existing.user.role,
      sid: existing.familyId,
      tokenType: 'access',
    });

    return {
      accessToken,
      refreshToken: rotated,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  async logout(user: AccessTokenPayload, dto: LogoutDto) {
    let familyId = user.sid;
    if (dto.refreshToken) {
      const tokenHash = this.encryption.sha256Hex(dto.refreshToken);
      const token = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { familyId: true, userId: true },
      });
      if (token && token.userId === user.sub) {
        familyId = token.familyId;
      }
    }

    await this.revokeSessionFamily(familyId, user.sub, user.role, 'user_logout');
    return { loggedOut: true };
  }

  async setupMfa(user: AccessTokenPayload) {
    const dbUser = await this.prisma.user.findUniqueOrThrow({ where: { id: user.sub } });
    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = this.buildTotp(dbUser.email, secret.base32);
    const encryptedSecret = this.encryption.encrypt(secret.base32);

    const recoveryCodes = Array.from({ length: 8 }, () => {
      const bytes = randomBytes(6).toString('hex').toUpperCase();
      return `${bytes.slice(0, 4)}-${bytes.slice(4, 8)}-${bytes.slice(8, 12)}`;
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: dbUser.id },
        data: {
          mfaSecretCiphertext: encryptedSecret,
          mfaEnabled: false,
          mfaLastCounter: null,
        },
      });

      await tx.mfaRecoveryCode.deleteMany({ where: { userId: dbUser.id } });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((code) => ({
          userId: dbUser.id,
          codeHash: this.encryption.sha256Hex(code),
        })),
      });

      await this.audit.record(
        {
          actorUserId: dbUser.id,
          actorRole: dbUser.role,
          action: 'auth.mfa_setup_initiated',
          entityType: 'user',
          entityId: dbUser.id,
        },
        tx,
      );
    });

    return {
      otpauthUrl: totp.toString(),
      secretBase32: secret.base32,
      recoveryCodes,
    };
  }

  async verifyMfa(user: AccessTokenPayload, dto: MfaVerifyDto) {
    const dbUser = await this.prisma.user.findUniqueOrThrow({ where: { id: user.sub } });
    if (!dbUser.mfaSecretCiphertext) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'MFA setup has not been initiated',
        HttpStatus.BAD_REQUEST,
      );
    }

    const secretBase32 = this.encryption.decrypt(dbUser.mfaSecretCiphertext);
    const totp = this.buildTotp(dbUser.email, secretBase32);
    const delta = totp.validate({ token: dto.code, window: 1 });
    if (delta === null) {
      throw new DomainException(
        ERROR_CODES.MFA_REQUIRED,
        'Invalid TOTP verification code',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const usedCounter = totp.counter() + delta;
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: dbUser.id },
        data: {
          mfaEnabled: true,
          mfaLastCounter: usedCounter,
        },
      });

      await this.audit.record(
        {
          actorUserId: dbUser.id,
          actorRole: dbUser.role,
          action: 'auth.mfa_enabled',
          entityType: 'user',
          entityId: dbUser.id,
        },
        tx,
      );
    });

    return { mfaEnabled: true };
  }

  async stepUp(user: AccessTokenPayload, dto: StepUpDto) {
    const dbUser = await this.prisma.user.findUniqueOrThrow({ where: { id: user.sub } });

    if (dbUser.mfaEnabled) {
      if (!dto.totpCode || !dbUser.mfaSecretCiphertext) {
        throw new DomainException(
          ERROR_CODES.MFA_REQUIRED,
          'TOTP code is required for step-up authentication',
          HttpStatus.UNAUTHORIZED,
        );
      }
      const secretBase32 = this.encryption.decrypt(dbUser.mfaSecretCiphertext);
      const totp = this.buildTotp(dbUser.email, secretBase32);
      const delta = totp.validate({
        token: dto.totpCode,
        window: 1,
        ...(dbUser.mfaLastCounter !== null ? { afterCounter: dbUser.mfaLastCounter } : {}),
      });
      if (delta === null) {
        throw new DomainException(
          ERROR_CODES.MFA_REQUIRED,
          'Invalid step-up MFA code',
          HttpStatus.UNAUTHORIZED,
        );
      }
      await this.prisma.user.update({
        where: { id: dbUser.id },
        data: { mfaLastCounter: totp.counter() + delta },
      });
    } else {
      if (!dto.password) {
        throw new DomainException(
          ERROR_CODES.FORBIDDEN,
          'Password is required for step-up authentication',
          HttpStatus.UNAUTHORIZED,
        );
      }
      const valid = await argon2.verify(dbUser.passwordHash, dto.password);
      if (!valid) {
        throw new DomainException(
          ERROR_CODES.FORBIDDEN,
          'Invalid credentials for step-up authentication',
          HttpStatus.UNAUTHORIZED,
        );
      }
    }

    const action = dto.action ?? 'sensitive_action';
    const stepUpPayload: StepUpTokenPayload = {
      sub: user.sub,
      sid: user.sid,
      action,
      tokenType: 'step_up',
    };

    const stepUpToken = await this.jwtService.signAsync(stepUpPayload, {
      secret: this.configService.getOrThrow<string>('JWT_SECRET'),
      expiresIn: STEP_UP_TOKEN_TTL_SECONDS,
    });

    await this.audit.record({
      actorUserId: dbUser.id,
      actorRole: dbUser.role,
      action: 'auth.step_up_issued',
      entityType: 'user',
      entityId: dbUser.id,
      payload: { action },
    });

    return {
      stepUpToken,
      expiresIn: STEP_UP_TOKEN_TTL_SECONDS,
    };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        kycStatus: true,
        mfaEnabled: true,
        createdAt: true,
      },
    });
    return user;
  }

  private async createSessionAndTokens(
    tx: Prisma.TransactionClient,
    user: { id: string; email: string; role: string },
    fingerprintHash: string,
    meta: RequestMeta,
  ) {
    const family = await tx.sessionFamily.create({
      data: {
        userId: user.id,
        deviceFingerprint: fingerprintHash,
        userAgent: meta.userAgent.slice(0, 256),
        ipAddress: meta.ipAddress,
      },
    });

    const refreshToken = randomBytes(32).toString('hex');
    const refreshTokenHash = this.encryption.sha256Hex(refreshToken);

    await tx.refreshToken.create({
      data: {
        familyId: family.id,
        userId: user.id,
        tokenHash: refreshTokenHash,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
      },
    });

    const accessToken = await this.signAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      sid: family.id,
      tokenType: 'access',
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  private async signAccessToken(payload: AccessTokenPayload): Promise<string> {
    return this.jwtService.signAsync(payload, {
      secret: this.configService.getOrThrow<string>('JWT_SECRET'),
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    });
  }

  private async revokeSessionFamily(
    familyId: string,
    userId: string,
    actorRole: string,
    reason: string,
  ): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.sessionFamily.updateMany({
        where: { id: familyId, revokedAt: null },
        data: { revokedAt: now, revokedReason: reason },
      });
      await tx.refreshToken.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: now },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole,
          action: `auth.${reason}`,
          entityType: 'session_family',
          entityId: familyId,
          payload: { reason },
        },
        tx,
      );
    });

    await safeRedis(
      () =>
        this.redis
          .getClient()
          .set(`revoked_session:${familyId}`, '1', 'EX', REFRESH_TOKEN_TTL_SECONDS),
      'OK',
      'auth-revoke-session',
    );
  }

  private async recordFailedLogin(
    userId: string,
    role: string,
    previousAttempts: number,
  ): Promise<void> {
    const nextAttempts = previousAttempts + 1;
    const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
    const lockedUntil = shouldLock ? new Date(Date.now() + LOCKOUT_DURATION_MS) : null;

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          failedLoginAttempts: nextAttempts,
          ...(lockedUntil ? { lockedUntil } : {}),
        },
      });

      if (shouldLock) {
        await this.audit.record(
          {
            actorUserId: userId,
            actorRole: role,
            action: 'auth.account_locked',
            entityType: 'user',
            entityId: userId,
            payload: { failedAttempts: nextAttempts },
          },
          tx,
        );
      }
    });
  }

  private computeFingerprint(meta: RequestMeta, explicit?: string): string {
    const raw =
      explicit?.trim() || meta.deviceFingerprint?.trim() || `${meta.userAgent}|${meta.ipAddress}`;
    return this.encryption.sha256Hex(raw);
  }

  private buildTotp(email: string, secretBase32: string): OTPAuth.TOTP {
    return new OTPAuth.TOTP({
      issuer: 'NovaBank',
      label: email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });
  }
}
