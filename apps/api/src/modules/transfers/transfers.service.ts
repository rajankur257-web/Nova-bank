import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ERROR_CODES, idempotencyKeySchema } from '@novabank/shared';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AccessTokenPayload, StepUpTokenPayload } from '../auth/auth.types';
import { InsightsService } from '../insights/insights.service';
import { MetricsService } from '../observability/metrics.service';
import { PrismaService } from '../prisma/prisma.service';
import { RiskService } from '../risk/risk.service';
import type { CreateTransferDto } from './dto/transfers.dto';

interface LockedAccountRow {
  id: string;
  user_id: string | null;
  is_system: boolean;
  status: 'active' | 'frozen' | 'closed';
  account_number: string;
  currency: string;
  balance_paise: bigint | string | number;
}

interface LockedIdempotencyRow {
  id: string;
  request_hash: string;
  status: 'in_progress' | 'completed' | 'failed';
  status_code: number | null;
  response_body: Prisma.JsonValue | null;
}

interface LockedTransferRow {
  id: string;
  from_account_id: string;
  to_account_id: string;
  amount_paise: bigint | string | number;
  currency: string;
  state: 'initiated' | 'held_for_review' | 'completed' | 'failed' | 'reversed';
}

const UNVERIFIED_DAILY_LIMIT_PAISE = 100_000n;
const PAYEE_COOLING_MAX_AMOUNT_PAISE = 100_000n;

export interface TransferExecutionOptions {
  trustedScheduleExecution?: boolean;
}

@Injectable()
export class TransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
    private readonly riskService: RiskService,
    @Optional() private readonly insights?: InsightsService,
    @Optional() private readonly metrics?: MetricsService,
  ) {}

  async createTransfer(
    user: AccessTokenPayload,
    rawIdempotencyKey: string | undefined,
    dto: CreateTransferDto,
    stepUpToken?: string,
    deviceFingerprint?: string,
    options?: TransferExecutionOptions,
  ) {
    const startMs = Date.now();
    const parsedKey = idempotencyKeySchema.safeParse(rawIdempotencyKey);
    if (!parsedKey.success) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Missing or invalid Idempotency-Key header',
        HttpStatus.BAD_REQUEST,
      );
    }
    const idempotencyKey = parsedKey.data;

    if (dto.fromAccountId === dto.toAccountId) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Source and destination accounts must differ',
        HttpStatus.BAD_REQUEST,
      );
    }

    const amountPaise = BigInt(dto.amountPaise);
    const currency = dto.currency ?? 'INR';
    const description = dto.description?.trim() || 'Account transfer';

    const requestHash = this.encryption.sha256Hex(
      JSON.stringify({
        fromAccountId: dto.fromAccountId,
        toAccountId: dto.toAccountId,
        amountPaise: amountPaise.toString(),
        currency,
        description,
      }),
    );

    const stepUpThreshold = this.configService.getOrThrow<bigint>('STEP_UP_THRESHOLD_PAISE');
    const fullDailyLimit = this.configService.getOrThrow<bigint>('DAILY_LIMIT_PAISE');
    const jwtSecret = this.configService.getOrThrow<string>('JWT_SECRET');

    const txOutcome = await this.prisma.$transaction(
      async (tx) => {
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await tx.$executeRaw`
          INSERT INTO "idempotency_keys" (
            "id", "user_id", "idempotency_key", "endpoint", "request_hash", "status", "expires_at"
          )
          VALUES (
            gen_random_uuid(),
            ${user.sub}::uuid,
            ${idempotencyKey},
            'POST /api/v1/transfers',
            ${requestHash},
            'in_progress'::"IdempotencyStatus",
            ${expiresAt}
          )
          ON CONFLICT ("user_id", "idempotency_key") DO NOTHING
        `;

        const idemRows = await tx.$queryRaw<LockedIdempotencyRow[]>`
          SELECT "id", "request_hash", "status", "status_code", "response_body"
          FROM "idempotency_keys"
          WHERE "user_id" = ${user.sub}::uuid AND "idempotency_key" = ${idempotencyKey}
          FOR UPDATE
        `;
        const idemRow = idemRows[0];
        if (!idemRow) {
          throw new DomainException(
            ERROR_CODES.VALIDATION_FAILED,
            'Failed to acquire idempotency lock',
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        }

        if (idemRow.request_hash !== requestHash) {
          throw new DomainException(
            ERROR_CODES.IDEMPOTENCY_MISMATCH,
            'Idempotency-Key was already used with a different request payload',
            HttpStatus.CONFLICT,
          );
        }

        if (idemRow.status !== 'in_progress' && idemRow.response_body !== null) {
          return {
            statusCode: idemRow.status_code ?? HttpStatus.CREATED,
            body: idemRow.response_body as Record<string, unknown>,
            blockedError: idemRow.status === 'failed',
          };
        }

        const [firstId, secondId] = [dto.fromAccountId, dto.toAccountId].sort();
        const lockedAccounts = await tx.$queryRaw<LockedAccountRow[]>`
          SELECT "id", "user_id", "is_system", "status", "account_number", "currency", "balance_paise"
          FROM "accounts"
          WHERE "id" IN (${firstId}::uuid, ${secondId}::uuid)
          ORDER BY "id" ASC
          FOR UPDATE
        `;

        const fromAccount = lockedAccounts.find((a) => a.id === dto.fromAccountId);
        const toAccount = lockedAccounts.find((a) => a.id === dto.toAccountId);

        if (!fromAccount || !toAccount) {
          throw new DomainException(
            ERROR_CODES.VALIDATION_FAILED,
            'Source or destination account not found',
            HttpStatus.NOT_FOUND,
          );
        }

        if (fromAccount.is_system || fromAccount.user_id !== user.sub) {
          throw new DomainException(
            ERROR_CODES.FORBIDDEN,
            'You do not own the source account',
            HttpStatus.FORBIDDEN,
          );
        }

        if (toAccount.is_system) {
          throw new DomainException(
            ERROR_CODES.VALIDATION_FAILED,
            'Cannot transfer directly to a system account',
            HttpStatus.BAD_REQUEST,
          );
        }

        if (fromAccount.status !== 'active' || toAccount.status !== 'active') {
          await this.riskService.recordFailedAttempt(user.sub);
          throw new DomainException(
            ERROR_CODES.ACCOUNT_FROZEN,
            'Source or destination account is not active',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        if (fromAccount.currency !== currency || toAccount.currency !== currency) {
          throw new DomainException(
            ERROR_CODES.VALIDATION_FAILED,
            'Account currency mismatch',
            HttpStatus.BAD_REQUEST,
          );
        }

        const fromBalance = BigInt(fromAccount.balance_paise);
        const toBalance = BigInt(toAccount.balance_paise);

        if (fromBalance < amountPaise) {
          await this.riskService.recordFailedAttempt(user.sub);
          throw new DomainException(
            ERROR_CODES.INSUFFICIENT_FUNDS,
            'Insufficient funds for transfer',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        const sender = await tx.user.findUniqueOrThrow({
          where: { id: user.sub },
          select: { kycStatus: true },
        });
        const dailyLimit =
          sender.kycStatus === 'approved' ? fullDailyLimit : UNVERIFIED_DAILY_LIMIT_PAISE;

        const now = new Date();
        const startOfUtcDay = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
        );
        const dailyAggregate = await tx.transfer.aggregate({
          where: {
            initiatedByUserId: user.sub,
            createdAt: { gte: startOfUtcDay },
            state: { in: ['completed', 'held_for_review', 'initiated'] },
          },
          _sum: { amountPaise: true },
        });
        const spentToday = dailyAggregate._sum.amountPaise ?? 0n;
        if (spentToday + amountPaise > dailyLimit) {
          await this.riskService.recordFailedAttempt(user.sub);
          throw new DomainException(
            ERROR_CODES.LIMIT_EXCEEDED,
            'Daily transfer limit exceeded',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        // Enforce payee cooling-off cap before first large transfer
        const payeeRecord = await tx.payee.findUnique({
          where: {
            userId_accountNumber: {
              userId: user.sub,
              accountNumber: toAccount.account_number,
            },
          },
          select: { coolingUntil: true },
        });
        if (
          payeeRecord &&
          payeeRecord.coolingUntil > now &&
          amountPaise > PAYEE_COOLING_MAX_AMOUNT_PAISE
        ) {
          await this.riskService.recordFailedAttempt(user.sub);
          throw new DomainException(
            ERROR_CODES.LIMIT_EXCEEDED,
            'Payee is in cooling-off period; large transfers are restricted until cooling ends',
            HttpStatus.UNPROCESSABLE_ENTITY,
            { coolingUntil: payeeRecord.coolingUntil.toISOString() },
          );
        }

        // Evaluate configurable risk rules before committing (reusing tx connection)
        const risk = await this.riskService.evaluateTransfer(
          {
            userId: user.sub,
            fromAccountId: fromAccount.id,
            toAccountId: toAccount.id,
            toAccountNumber: toAccount.account_number,
            amountPaise,
            stepUpThresholdPaise: stepUpThreshold,
            dailyLimitPaise: dailyLimit,
            ...(deviceFingerprint ? { deviceFingerprint } : {}),
          },
          undefined,
          tx,
        );

        const riskAuditPayload = {
          decision: risk.decision,
          score: risk.score,
          triggeredReasons: risk.triggeredReasons,
          rules: risk.rules,
        };

        if (risk.decision === 'block') {
          const transfer = await tx.transfer.create({
            data: {
              fromAccountId: fromAccount.id,
              toAccountId: toAccount.id,
              initiatedByUserId: user.sub,
              amountPaise,
              currency,
              state: 'failed',
              riskDecision: 'block',
              riskScore: risk.score,
              riskReasons: risk.rules as unknown as Prisma.InputJsonValue,
              idempotencyKey,
              failureReason: `Blocked by risk engine: ${risk.triggeredReasons.join(', ')}`,
            },
          });

          await tx.alert.create({
            data: {
              userId: user.sub,
              transferId: transfer.id,
              type: 'risk_block',
              severity: 'high',
              status: 'open',
              reasonCode: risk.triggeredReasons[0] ?? 'RISK_BLOCKED',
              details: riskAuditPayload as unknown as Prisma.InputJsonValue,
            },
          });

          await this.audit.record(
            {
              actorUserId: user.sub,
              actorRole: user.role,
              action: 'transfer.blocked',
              entityType: 'transfer',
              entityId: transfer.id,
              payload: {
                amountPaise: amountPaise.toString(),
                ...riskAuditPayload,
              },
            },
            tx,
          );

          await tx.outboxEvent.create({
            data: {
              eventType: 'transfer.blocked',
              aggregateType: 'transfer',
              aggregateId: transfer.id,
              payload: {
                transferId: transfer.id,
                userId: user.sub,
                amountPaise: amountPaise.toString(),
                riskScore: risk.score,
                reasons: risk.triggeredReasons,
              },
            },
          });

          const blockBody = {
            code: ERROR_CODES.RISK_BLOCKED,
            message: 'Transfer blocked by risk policy',
            transferId: transfer.id,
            riskDecision: 'block',
            riskScore: risk.score,
            reasons: risk.triggeredReasons,
          };

          await tx.idempotencyKey.update({
            where: { id: idemRow.id },
            data: {
              status: 'failed',
              statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
              responseBody: blockBody as Prisma.InputJsonValue,
            },
          });

          return {
            statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
            body: blockBody,
            blockedError: true,
          };
        }

        if (risk.decision === 'hold') {
          const transfer = await tx.transfer.create({
            data: {
              fromAccountId: fromAccount.id,
              toAccountId: toAccount.id,
              initiatedByUserId: user.sub,
              amountPaise,
              currency,
              state: 'held_for_review',
              riskDecision: 'hold',
              riskScore: risk.score,
              riskReasons: risk.rules as unknown as Prisma.InputJsonValue,
              idempotencyKey,
            },
          });

          const alert = await tx.alert.create({
            data: {
              userId: user.sub,
              transferId: transfer.id,
              type: 'risk_hold',
              severity: 'medium',
              status: 'open',
              reasonCode: risk.triggeredReasons[0] ?? 'RISK_HOLD',
              details: riskAuditPayload as unknown as Prisma.InputJsonValue,
            },
          });

          await this.audit.record(
            {
              actorUserId: user.sub,
              actorRole: user.role,
              action: 'transfer.held',
              entityType: 'transfer',
              entityId: transfer.id,
              payload: {
                alertId: alert.id,
                amountPaise: amountPaise.toString(),
                ...riskAuditPayload,
              },
            },
            tx,
          );

          await tx.outboxEvent.create({
            data: {
              eventType: 'transfer.held',
              aggregateType: 'transfer',
              aggregateId: transfer.id,
              payload: {
                transferId: transfer.id,
                alertId: alert.id,
                userId: user.sub,
                amountPaise: amountPaise.toString(),
                riskScore: risk.score,
                reasons: risk.triggeredReasons,
              },
            },
          });

          const holdBody = {
            id: transfer.id,
            fromAccountId: transfer.fromAccountId,
            toAccountId: transfer.toAccountId,
            amountPaise: transfer.amountPaise.toString(),
            currency: transfer.currency,
            state: transfer.state,
            riskDecision: transfer.riskDecision,
            riskScore: transfer.riskScore,
            reasons: risk.triggeredReasons,
            alertId: alert.id,
            createdAt: transfer.createdAt.toISOString(),
          };

          await tx.idempotencyKey.update({
            where: { id: idemRow.id },
            data: {
              status: 'completed',
              statusCode: HttpStatus.CREATED,
              responseBody: holdBody as Prisma.InputJsonValue,
            },
          });

          return {
            statusCode: HttpStatus.CREATED,
            body: holdBody,
            blockedError: false,
          };
        }

        if (
          !options?.trustedScheduleExecution &&
          (amountPaise > stepUpThreshold || risk.decision === 'step_up')
        ) {
          try {
            await this.verifyStepUpToken(stepUpToken, jwtSecret, user);
          } catch (err) {
            await this.riskService.recordFailedAttempt(user.sub);
            throw err;
          }
        }

        const transfer = await tx.transfer.create({
          data: {
            fromAccountId: fromAccount.id,
            toAccountId: toAccount.id,
            initiatedByUserId: user.sub,
            amountPaise,
            currency,
            state: 'completed',
            riskDecision: risk.decision,
            riskScore: risk.score,
            riskReasons: risk.rules as unknown as Prisma.InputJsonValue,
            idempotencyKey,
          },
        });

        const journal = await tx.ledgerJournal.create({
          data: {
            reference: `tx_${transfer.id}`,
            description,
            transferId: transfer.id,
            entries: {
              create: [
                {
                  accountId: fromAccount.id,
                  direction: 'debit',
                  amountPaise,
                  currency,
                },
                {
                  accountId: toAccount.id,
                  direction: 'credit',
                  amountPaise,
                  currency,
                },
              ],
            },
          },
        });

        await tx.account.update({
          where: { id: fromAccount.id },
          data: { balancePaise: fromBalance - amountPaise },
        });
        await tx.account.update({
          where: { id: toAccount.id },
          data: { balancePaise: toBalance + amountPaise },
        });

        await this.audit.record(
          {
            actorUserId: user.sub,
            actorRole: user.role,
            action: 'transfer.completed',
            entityType: 'transfer',
            entityId: transfer.id,
            payload: {
              fromAccountId: fromAccount.id,
              toAccountId: toAccount.id,
              amountPaise: amountPaise.toString(),
              currency,
              journalId: journal.id,
              ...riskAuditPayload,
            },
          },
          tx,
        );

        await tx.outboxEvent.create({
          data: {
            eventType: 'transfer.completed',
            aggregateType: 'transfer',
            aggregateId: transfer.id,
            payload: {
              transferId: transfer.id,
              journalId: journal.id,
              fromAccountId: fromAccount.id,
              toAccountId: toAccount.id,
              fromUserId: fromAccount.user_id,
              toUserId: toAccount.user_id,
              amountPaise: amountPaise.toString(),
              currency,
            },
          },
        });

        const responseBody = {
          id: transfer.id,
          fromAccountId: transfer.fromAccountId,
          toAccountId: transfer.toAccountId,
          amountPaise: transfer.amountPaise.toString(),
          currency: transfer.currency,
          state: transfer.state,
          riskDecision: transfer.riskDecision,
          riskScore: transfer.riskScore,
          journalId: journal.id,
          createdAt: transfer.createdAt.toISOString(),
        };

        await tx.idempotencyKey.update({
          where: { id: idemRow.id },
          data: {
            status: 'completed',
            statusCode: HttpStatus.CREATED,
            responseBody: responseBody as Prisma.InputJsonValue,
          },
        });

        return {
          statusCode: HttpStatus.CREATED,
          body: responseBody,
          blockedError: false,
          affectedUserIds: [fromAccount.user_id, toAccount.user_id].filter((id): id is string =>
            Boolean(id),
          ),
        };
      },
      { timeout: 25_000, maxWait: 25_000 },
    );

    const durationMs = Date.now() - startMs;
    if (txOutcome.blockedError) {
      this.metrics?.recordTransfer('blocked', 'block', durationMs);
      throw new DomainException(
        ERROR_CODES.RISK_BLOCKED,
        'Transfer blocked by risk policy',
        HttpStatus.UNPROCESSABLE_ENTITY,
        txOutcome.body,
      );
    }

    const bodyRecord = txOutcome.body as Record<string, unknown> | null;
    const state = typeof bodyRecord?.state === 'string' ? bodyRecord.state : 'completed';
    const decision =
      typeof bodyRecord?.riskDecision === 'string' ? bodyRecord.riskDecision : 'allow';
    this.metrics?.recordTransfer(state, decision, durationMs);

    if (
      'affectedUserIds' in txOutcome &&
      Array.isArray(txOutcome.affectedUserIds) &&
      this.insights
    ) {
      const uniqueIds = new Set(txOutcome.affectedUserIds);
      for (const uid of uniqueIds) {
        await this.insights.onTransactionPosted(uid);
      }
    }

    return {
      statusCode: txOutcome.statusCode,
      body: txOutcome.body,
    };
  }

  async getTransfer(user: AccessTokenPayload, transferId: string) {
    const transfer = await this.prisma.transfer.findUnique({
      where: { id: transferId },
      include: {
        fromAccount: { select: { userId: true } },
        toAccount: { select: { userId: true } },
        journals: {
          select: { id: true, reference: true, reversesJournalId: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!transfer) {
      throw new DomainException(ERROR_CODES.FORBIDDEN, 'Transfer not found', HttpStatus.NOT_FOUND);
    }

    const isAdminOrStaff = ['admin', 'compliance', 'support'].includes(user.role);
    const isParty =
      transfer.initiatedByUserId === user.sub ||
      transfer.fromAccount.userId === user.sub ||
      transfer.toAccount.userId === user.sub;

    if (!isAdminOrStaff && !isParty) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'You do not have access to this transfer',
        HttpStatus.FORBIDDEN,
      );
    }

    return {
      id: transfer.id,
      fromAccountId: transfer.fromAccountId,
      toAccountId: transfer.toAccountId,
      amountPaise: transfer.amountPaise.toString(),
      currency: transfer.currency,
      state: transfer.state,
      riskDecision: transfer.riskDecision,
      riskScore: transfer.riskScore,
      riskReasons: transfer.riskReasons,
      journals: transfer.journals.map((j) => ({
        id: j.id,
        reference: j.reference,
        reversesJournalId: j.reversesJournalId,
        createdAt: j.createdAt.toISOString(),
      })),
      createdAt: transfer.createdAt.toISOString(),
    };
  }

  async reverseTransfer(transferId: string, actor: AccessTokenPayload, reason: string) {
    const result = await this.prisma.$transaction(
      async (tx) => {
        const lockedTransfers = await tx.$queryRaw<LockedTransferRow[]>`
          SELECT "id", "from_account_id", "to_account_id", "amount_paise", "currency", "state"
          FROM "transfers"
          WHERE "id" = ${transferId}::uuid
          FOR UPDATE
        `;
        const transfer = lockedTransfers[0];
        if (!transfer) {
          throw new DomainException(
            ERROR_CODES.FORBIDDEN,
            'Transfer not found',
            HttpStatus.NOT_FOUND,
          );
        }

        if (transfer.state !== 'completed') {
          throw new DomainException(
            ERROR_CODES.VALIDATION_FAILED,
            `Only completed transfers can be reversed (current state: ${transfer.state})`,
            HttpStatus.BAD_REQUEST,
          );
        }

        const originalJournal = await tx.ledgerJournal.findFirst({
          where: { transferId: transfer.id, reversesJournalId: null },
          include: { reversedBy: true },
        });
        if (!originalJournal) {
          throw new DomainException(
            ERROR_CODES.VALIDATION_FAILED,
            'Original ledger journal not found for transfer',
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        }
        if (originalJournal.reversedBy) {
          throw new DomainException(
            ERROR_CODES.VALIDATION_FAILED,
            'Transfer has already been reversed',
            HttpStatus.CONFLICT,
          );
        }

        const amountPaise = BigInt(transfer.amount_paise);
        const [firstId, secondId] = [transfer.from_account_id, transfer.to_account_id].sort();
        const lockedAccounts = await tx.$queryRaw<LockedAccountRow[]>`
          SELECT "id", "user_id", "is_system", "status", "account_number", "currency", "balance_paise"
          FROM "accounts"
          WHERE "id" IN (${firstId}::uuid, ${secondId}::uuid)
          ORDER BY "id" ASC
          FOR UPDATE
        `;

        const fromAccount = lockedAccounts.find((a) => a.id === transfer.from_account_id);
        const toAccount = lockedAccounts.find((a) => a.id === transfer.to_account_id);
        if (!fromAccount || !toAccount) {
          throw new DomainException(
            ERROR_CODES.VALIDATION_FAILED,
            'Transfer accounts not found',
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        }

        const toBalance = BigInt(toAccount.balance_paise);
        const fromBalance = BigInt(fromAccount.balance_paise);

        if (!toAccount.is_system && toBalance < amountPaise) {
          throw new DomainException(
            ERROR_CODES.INSUFFICIENT_FUNDS,
            'Recipient account has insufficient funds to reverse transfer',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        const compensatingJournal = await tx.ledgerJournal.create({
          data: {
            reference: `rev_${transfer.id}`,
            description: `Reversal: ${reason.trim()}`,
            transferId: transfer.id,
            reversesJournalId: originalJournal.id,
            entries: {
              create: [
                {
                  accountId: toAccount.id,
                  direction: 'debit',
                  amountPaise,
                  currency: transfer.currency,
                },
                {
                  accountId: fromAccount.id,
                  direction: 'credit',
                  amountPaise,
                  currency: transfer.currency,
                },
              ],
            },
          },
        });

        await tx.account.update({
          where: { id: toAccount.id },
          data: { balancePaise: toBalance - amountPaise },
        });
        await tx.account.update({
          where: { id: fromAccount.id },
          data: { balancePaise: fromBalance + amountPaise },
        });

        await tx.transfer.update({
          where: { id: transfer.id },
          data: { state: 'reversed' },
        });

        await this.audit.record(
          {
            actorUserId: actor.sub,
            actorRole: actor.role,
            action: 'transfer.reversed',
            entityType: 'transfer',
            entityId: transfer.id,
            payload: {
              reason: reason.trim(),
              originalJournalId: originalJournal.id,
              compensatingJournalId: compensatingJournal.id,
              amountPaise: amountPaise.toString(),
            },
          },
          tx,
        );

        await tx.outboxEvent.create({
          data: {
            eventType: 'transfer.reversed',
            aggregateType: 'transfer',
            aggregateId: transfer.id,
            payload: {
              transferId: transfer.id,
              compensatingJournalId: compensatingJournal.id,
              fromAccountId: fromAccount.id,
              toAccountId: toAccount.id,
              amountPaise: amountPaise.toString(),
              currency: transfer.currency,
            },
          },
        });

        return {
          transferId: transfer.id,
          state: 'reversed' as const,
          originalJournalId: originalJournal.id,
          compensatingJournalId: compensatingJournal.id,
          affectedUserIds: [fromAccount.user_id, toAccount.user_id].filter((id): id is string =>
            Boolean(id),
          ),
        };
      },
      { timeout: 25_000, maxWait: 25_000 },
    );

    if (this.insights) {
      for (const uid of new Set(result.affectedUserIds)) {
        await this.insights.onTransactionPosted(uid);
      }
    }

    return {
      transferId: result.transferId,
      state: result.state,
      originalJournalId: result.originalJournalId,
      compensatingJournalId: result.compensatingJournalId,
    };
  }

  private async verifyStepUpToken(
    stepUpToken: string | undefined,
    jwtSecret: string,
    user: AccessTokenPayload,
  ): Promise<void> {
    if (!stepUpToken) {
      throw new DomainException(
        ERROR_CODES.MFA_REQUIRED,
        'Step-up token required for transfers above threshold',
        HttpStatus.FORBIDDEN,
      );
    }

    let payload: StepUpTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<StepUpTokenPayload>(stepUpToken, {
        secret: jwtSecret,
      });
    } catch {
      throw new DomainException(
        ERROR_CODES.MFA_REQUIRED,
        'Invalid or expired step-up token',
        HttpStatus.FORBIDDEN,
      );
    }

    if (payload.tokenType !== 'step_up' || payload.sub !== user.sub || payload.sid !== user.sid) {
      throw new DomainException(
        ERROR_CODES.MFA_REQUIRED,
        'Step-up token does not match active session',
        HttpStatus.FORBIDDEN,
      );
    }
  }
}
