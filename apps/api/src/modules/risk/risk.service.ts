import { HttpStatus, Injectable } from '@nestjs/common';
import type { RiskDecision } from '@novabank/shared';
import { ERROR_CODES } from '@novabank/shared';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AccessTokenPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { safeRedis } from '../../redis/redis.provider';
import { RedisService } from '../redis/redis.service';
import {
  DEFAULT_RISK_ENGINE_CONFIG,
  type RiskEngineConfig,
  type RiskEvaluationContext,
  type RiskEvaluationResult,
  type RiskRuleCode,
  type RiskRuleResult,
} from './risk.types';

const FAILED_ATTEMPTS_WINDOW_SECONDS = 900; // 15 minutes

@Injectable()
export class RiskService {
  private config: RiskEngineConfig = structuredClone(DEFAULT_RISK_ENGINE_CONFIG);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  getConfig(): RiskEngineConfig {
    return this.config;
  }

  configure(partial: Partial<RiskEngineConfig>): void {
    this.config = {
      ...this.config,
      ...partial,
      thresholds: {
        ...this.config.thresholds,
        ...partial.thresholds,
      },
      rules: {
        ...this.config.rules,
        ...partial.rules,
      },
    };
  }

  resetConfig(): void {
    this.config = structuredClone(DEFAULT_RISK_ENGINE_CONFIG);
  }

  private readonly memoryFailedAttempts = new Map<string, { count: number; expiresAt: number }>();

  async recordFailedAttempt(userId: string): Promise<number> {
    const key = `risk:failed:user:${userId}`;
    return safeRedis(
      async () => {
        const client = this.redis.getClient();
        const count = await client.incr(key);
        if (count === 1) {
          await client.expire(key, FAILED_ATTEMPTS_WINDOW_SECONDS);
        }
        return count;
      },
      () => {
        const now = Date.now();
        const existing = this.memoryFailedAttempts.get(key);
        if (!existing || existing.expiresAt <= now) {
          this.memoryFailedAttempts.set(key, {
            count: 1,
            expiresAt: now + FAILED_ATTEMPTS_WINDOW_SECONDS * 1000,
          });
          return 1;
        }
        existing.count += 1;
        return existing.count;
      },
      'risk-failed-attempt',
    );
  }

  async evaluateTransfer(
    ctx: RiskEvaluationContext,
    overrideConfig?: RiskEngineConfig,
    tx?: Prisma.TransactionClient,
  ): Promise<RiskEvaluationResult> {
    const cfg = overrideConfig ?? this.config;
    const now = ctx.now ?? new Date();
    const db = tx ?? this.prisma;

    const [
      isNewPayeeLarge,
      velocityCount,
      avgStats,
      isNewDevice,
      failedAttempts,
      recentNearLimitCount,
    ] = await Promise.all([
      this.checkIsNewPayee(db, ctx.userId, ctx.toAccountId, ctx.toAccountNumber),
      this.incrementVelocityCounter(db, ctx.userId, cfg.velocityWindowSeconds, now),
      this.getCompletedTransferStats(db, ctx.userId),
      this.checkIsNewDevice(db, ctx.userId, ctx.deviceFingerprint),
      this.getFailedAttemptsCount(ctx.userId),
      this.getRecentNearLimitCount(
        db,
        ctx.userId,
        ctx.stepUpThresholdPaise,
        cfg.structuringNearLimitMinPct,
        now,
      ),
    ]);

    const results: RiskRuleResult[] = [];

    // 1. New payee + large amount
    const newPayeeTriggered = isNewPayeeLarge && ctx.amountPaise >= cfg.newPayeeLargeAmountPaise;
    results.push(
      this.scoreRule(
        cfg,
        'NEW_PAYEE_LARGE_AMOUNT',
        newPayeeTriggered,
        newPayeeTriggered
          ? `Large transfer (${ctx.amountPaise.toString()} paise) to unestablished payee`
          : 'Established payee or below large-amount threshold',
      ),
    );

    // 2. Velocity (Redis counter)
    const velocityTriggered = velocityCount > cfg.velocityMaxTransfers;
    results.push(
      this.scoreRule(
        cfg,
        'HIGH_VELOCITY',
        velocityTriggered,
        velocityTriggered
          ? `Velocity ${velocityCount} transfers within ${cfg.velocityWindowSeconds}s exceeded limit ${cfg.velocityMaxTransfers}`
          : `Velocity ${velocityCount}/${cfg.velocityMaxTransfers} within window`,
      ),
    );

    // 3. Amount far above user's average
    const avgTriggered =
      avgStats.count >= cfg.minHistoryForAvg &&
      ctx.amountPaise >= cfg.amountAboveAvgMinPaise &&
      avgStats.avgPaise > 0n &&
      ctx.amountPaise > avgStats.avgPaise * cfg.amountAboveAvgMultiplier;
    results.push(
      this.scoreRule(
        cfg,
        'AMOUNT_ABOVE_AVG',
        avgTriggered,
        avgTriggered
          ? `Amount ${ctx.amountPaise.toString()} exceeds ${cfg.amountAboveAvgMultiplier.toString()}x user average (${avgStats.avgPaise.toString()})`
          : 'Amount within historical baseline',
      ),
    );

    // 4. New device
    results.push(
      this.scoreRule(
        cfg,
        'NEW_DEVICE',
        isNewDevice,
        isNewDevice ? 'Transfer initiated from unrecognized device fingerprint' : 'Known device',
      ),
    );

    // 5. Odd hours
    const hourUtc = now.getUTCHours();
    const isOddHour =
      cfg.oddHoursStartUtc <= cfg.oddHoursEndUtc
        ? hourUtc >= cfg.oddHoursStartUtc && hourUtc <= cfg.oddHoursEndUtc
        : hourUtc >= cfg.oddHoursStartUtc || hourUtc <= cfg.oddHoursEndUtc;
    results.push(
      this.scoreRule(
        cfg,
        'ODD_HOURS',
        isOddHour,
        isOddHour ? `Transfer initiated during odd hours (UTC hour ${hourUtc})` : 'Normal hours',
      ),
    );

    // 6. Repeated failed attempts
    const failedTriggered = failedAttempts >= cfg.failedAttemptThreshold;
    results.push(
      this.scoreRule(
        cfg,
        'REPEATED_FAILED_ATTEMPTS',
        failedTriggered,
        failedTriggered
          ? `${failedAttempts} recent failed attempts reached threshold ${cfg.failedAttemptThreshold}`
          : 'No excessive failed attempts',
      ),
    );

    // 7. Round-amount structuring near limit
    const isNearStepUpLimit = this.isNearLimit(
      ctx.amountPaise,
      ctx.stepUpThresholdPaise,
      cfg.structuringNearLimitMinPct,
    );
    const isNearDailyLimit = this.isNearLimit(
      ctx.amountPaise,
      ctx.dailyLimitPaise,
      cfg.structuringNearLimitMinPct,
    );
    const isRoundAmount = ctx.amountPaise >= 10_000n && ctx.amountPaise % 10_000n === 0n;
    const structuringTriggered =
      isRoundAmount &&
      (isNearStepUpLimit || isNearDailyLimit) &&
      recentNearLimitCount + 1 >= cfg.structuringRecentCountThreshold;
    results.push(
      this.scoreRule(
        cfg,
        'ROUND_AMOUNT_STRUCTURING',
        structuringTriggered,
        structuringTriggered
          ? `Round-amount structuring pattern detected (${recentNearLimitCount + 1} near-limit round transfers in 24h)`
          : 'No structuring pattern detected',
      ),
    );

    const score = results.reduce((sum, r) => sum + r.scoreAwarded, 0);
    const decision = this.resolveDecision(score, cfg);
    const triggeredReasons = results.filter((r) => r.triggered).map((r) => r.ruleCode);

    return {
      decision,
      score,
      rules: results,
      triggeredReasons,
    };
  }

  async listAlerts(status?: 'open' | 'resolved' | 'dismissed') {
    const alerts = await this.prisma.alert.findMany({
      where: status ? { status } : undefined,
      include: {
        user: { select: { id: true, email: true, fullName: true } },
        transfer: {
          select: {
            id: true,
            fromAccountId: true,
            toAccountId: true,
            amountPaise: true,
            currency: true,
            state: true,
            riskDecision: true,
            riskScore: true,
            riskReasons: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      items: alerts.map((a) => ({
        id: a.id,
        userId: a.userId,
        user: a.user,
        transferId: a.transferId,
        transfer: a.transfer
          ? {
              ...a.transfer,
              amountPaise: a.transfer.amountPaise.toString(),
            }
          : null,
        type: a.type,
        severity: a.severity,
        status: a.status,
        reasonCode: a.reasonCode,
        details: a.details,
        resolutionNote: a.resolutionNote,
        resolvedAt: a.resolvedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async resolveAlert(
    alertId: string,
    admin: AccessTokenPayload,
    decision: 'approve' | 'reject',
    note: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const alert = await tx.alert.findUnique({
        where: { id: alertId },
        include: { transfer: true },
      });

      if (!alert) {
        throw new DomainException(ERROR_CODES.FORBIDDEN, 'Alert not found', HttpStatus.NOT_FOUND);
      }

      if (alert.status !== 'open') {
        throw new DomainException(
          ERROR_CODES.VALIDATION_FAILED,
          'Alert is already resolved',
          HttpStatus.BAD_REQUEST,
        );
      }

      const now = new Date();
      let transferState = alert.transfer?.state ?? null;

      if (alert.transfer && alert.transfer.state === 'held_for_review') {
        const transfer = alert.transfer;
        if (decision === 'approve') {
          const [firstId, secondId] = [transfer.fromAccountId, transfer.toAccountId].sort();
          const locked = await tx.$queryRaw<
            Array<{ id: string; status: string; balance_paise: bigint | string; user_id: string }>
          >`
            SELECT "id", "status", "balance_paise", "user_id"
            FROM "accounts"
            WHERE "id" IN (${firstId}::uuid, ${secondId}::uuid)
            ORDER BY "id" ASC
            FOR UPDATE
          `;

          const fromAcc = locked.find((a) => a.id === transfer.fromAccountId);
          const toAcc = locked.find((a) => a.id === transfer.toAccountId);
          if (!fromAcc || !toAcc || fromAcc.status !== 'active' || toAcc.status !== 'active') {
            throw new DomainException(
              ERROR_CODES.ACCOUNT_FROZEN,
              'One of the transfer accounts is no longer active',
              HttpStatus.UNPROCESSABLE_ENTITY,
            );
          }

          const fromBal = BigInt(fromAcc.balance_paise);
          const toBal = BigInt(toAcc.balance_paise);
          if (fromBal < transfer.amountPaise) {
            throw new DomainException(
              ERROR_CODES.INSUFFICIENT_FUNDS,
              'Insufficient funds to release held transfer',
              HttpStatus.UNPROCESSABLE_ENTITY,
            );
          }

          const journal = await tx.ledgerJournal.create({
            data: {
              reference: `tx_${transfer.id}`,
              description: `Approved held transfer ${transfer.id}`,
              transferId: transfer.id,
              entries: {
                create: [
                  {
                    accountId: transfer.fromAccountId,
                    direction: 'debit',
                    amountPaise: transfer.amountPaise,
                    currency: transfer.currency,
                  },
                  {
                    accountId: transfer.toAccountId,
                    direction: 'credit',
                    amountPaise: transfer.amountPaise,
                    currency: transfer.currency,
                  },
                ],
              },
            },
          });

          await tx.account.update({
            where: { id: transfer.fromAccountId },
            data: { balancePaise: fromBal - transfer.amountPaise },
          });
          await tx.account.update({
            where: { id: transfer.toAccountId },
            data: { balancePaise: toBal + transfer.amountPaise },
          });

          await tx.transfer.update({
            where: { id: transfer.id },
            data: { state: 'completed' },
          });
          transferState = 'completed';

          await tx.outboxEvent.create({
            data: {
              eventType: 'transfer.completed',
              aggregateType: 'transfer',
              aggregateId: transfer.id,
              payload: {
                transferId: transfer.id,
                journalId: journal.id,
                fromAccountId: transfer.fromAccountId,
                toAccountId: transfer.toAccountId,
                amountPaise: transfer.amountPaise.toString(),
                currency: transfer.currency,
                releasedFromHold: true,
              },
            },
          });
        } else {
          await tx.transfer.update({
            where: { id: transfer.id },
            data: {
              state: 'failed',
              failureReason: note.trim(),
            },
          });
          transferState = 'failed';
        }
      }

      const resolvedAlert = await tx.alert.update({
        where: { id: alert.id },
        data: {
          status: decision === 'approve' ? 'resolved' : 'dismissed',
          resolvedById: admin.sub,
          resolutionNote: note.trim(),
          resolvedAt: now,
        },
      });

      await this.audit.record(
        {
          actorUserId: admin.sub,
          actorRole: admin.role,
          action: 'alert.resolved',
          entityType: 'alert',
          entityId: alert.id,
          payload: {
            decision,
            note: note.trim(),
            transferId: alert.transferId,
            transferState,
          } as Prisma.InputJsonValue as Record<string, unknown>,
        },
        tx,
      );

      return {
        alertId: resolvedAlert.id,
        status: resolvedAlert.status,
        transferId: resolvedAlert.transferId,
        transferState,
        resolvedAt: resolvedAlert.resolvedAt?.toISOString() ?? null,
      };
    });
  }

  private scoreRule(
    cfg: RiskEngineConfig,
    ruleCode: RiskRuleCode,
    triggered: boolean,
    reason: string,
  ): RiskRuleResult {
    const ruleCfg = cfg.rules[ruleCode];
    const active = ruleCfg.enabled && triggered;
    return {
      ruleCode,
      triggered: active,
      weight: ruleCfg.weight,
      scoreAwarded: active ? ruleCfg.weight : 0,
      reason,
    };
  }

  private resolveDecision(score: number, cfg: RiskEngineConfig): RiskDecision {
    if (score >= cfg.thresholds.blockScore) return 'block';
    if (score >= cfg.thresholds.holdScore) return 'hold';
    if (score >= cfg.thresholds.stepUpScore) return 'step_up';
    return 'allow';
  }

  private isNearLimit(amountPaise: bigint, limitPaise: bigint, minPct: number): boolean {
    if (limitPaise <= 0n) return false;
    const minAmount = (limitPaise * BigInt(minPct)) / 100n;
    return amountPaise >= minAmount && amountPaise <= limitPaise;
  }

  private async checkIsNewPayee(
    db: Prisma.TransactionClient | PrismaService,
    userId: string,
    toAccountId: string,
    toAccountNumber: string,
  ): Promise<boolean> {
    const payee = await db.payee.findUnique({
      where: { userId_accountNumber: { userId, accountNumber: toAccountNumber } },
      select: { coolingUntil: true },
    });
    if (payee && payee.coolingUntil <= new Date()) {
      return false;
    }

    const priorTransfer = await db.transfer.findFirst({
      where: {
        initiatedByUserId: userId,
        toAccountId,
        state: 'completed',
      },
      select: { id: true },
    });

    return !priorTransfer;
  }

  private async incrementVelocityCounter(
    db: Prisma.TransactionClient | PrismaService,
    userId: string,
    windowSeconds: number,
    now: Date,
  ): Promise<number> {
    const key = `risk:velocity:user:${userId}`;
    return safeRedis(
      async () => {
        const client = this.redis.getClient();
        const count = await client.incr(key);
        if (count === 1) {
          await client.expire(key, windowSeconds);
        }
        return count;
      },
      async () => {
        const since = new Date(now.getTime() - windowSeconds * 1000);
        const recentCount = await db.transfer.count({
          where: {
            initiatedByUserId: userId,
            createdAt: { gte: since },
          },
        });
        return recentCount + 1;
      },
      'risk-velocity',
    );
  }

  private async getCompletedTransferStats(
    db: Prisma.TransactionClient | PrismaService,
    userId: string,
  ): Promise<{ count: number; avgPaise: bigint }> {
    const agg = await db.transfer.aggregate({
      where: {
        initiatedByUserId: userId,
        state: 'completed',
      },
      _count: { id: true },
      _sum: { amountPaise: true },
    });
    const count = agg._count.id;
    const sum = agg._sum.amountPaise ?? 0n;
    return {
      count,
      avgPaise: count > 0 ? sum / BigInt(count) : 0n,
    };
  }

  private async checkIsNewDevice(
    db: Prisma.TransactionClient | PrismaService,
    userId: string,
    deviceFingerprint?: string,
  ): Promise<boolean> {
    if (!deviceFingerprint || !deviceFingerprint.trim()) {
      return false;
    }
    const fingerprintHash = this.encryption.sha256Hex(deviceFingerprint.trim());
    const known = await db.knownDevice.findUnique({
      where: {
        userId_fingerprintHash: {
          userId,
          fingerprintHash,
        },
      },
      select: { id: true },
    });
    return !known;
  }

  private async getFailedAttemptsCount(userId: string): Promise<number> {
    const key = `risk:failed:user:${userId}`;
    return safeRedis(
      async () => {
        const raw = await this.redis.getClient().get(key);
        return raw ? Number(raw) : 0;
      },
      () => {
        const existing = this.memoryFailedAttempts.get(key);
        if (!existing || existing.expiresAt <= Date.now()) {
          return 0;
        }
        return existing.count;
      },
      'risk-failed-count',
    );
  }

  private async getRecentNearLimitCount(
    db: Prisma.TransactionClient | PrismaService,
    userId: string,
    stepUpThresholdPaise: bigint,
    minPct: number,
    now: Date,
  ): Promise<number> {
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const minAmount = (stepUpThresholdPaise * BigInt(minPct)) / 100n;
    const recent = await db.transfer.findMany({
      where: {
        initiatedByUserId: userId,
        createdAt: { gte: since },
        amountPaise: { gte: minAmount, lte: stepUpThresholdPaise },
        state: { in: ['completed', 'held_for_review', 'initiated'] },
      },
      select: { amountPaise: true },
    });

    return recent.filter((t) => t.amountPaise % 10_000n === 0n).length;
  }
}
