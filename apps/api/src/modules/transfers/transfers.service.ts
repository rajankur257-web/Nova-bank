import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ERROR_CODES, idempotencyKeySchema } from '@novabank/shared';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AccessTokenPayload, StepUpTokenPayload } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateTransferDto } from './dto/transfers.dto';

interface LockedAccountRow {
  id: string;
  user_id: string | null;
  is_system: boolean;
  status: 'active' | 'frozen' | 'closed';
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

@Injectable()
export class TransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  async createTransfer(
    user: AccessTokenPayload,
    rawIdempotencyKey: string | undefined,
    dto: CreateTransferDto,
    stepUpToken?: string,
  ) {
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

    return this.prisma.$transaction(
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

        if (idemRow.status === 'completed' && idemRow.response_body !== null) {
          return {
            statusCode: idemRow.status_code ?? HttpStatus.CREATED,
            body: idemRow.response_body as Record<string, unknown>,
          };
        }

        if (amountPaise > stepUpThreshold) {
          await this.verifyStepUpToken(stepUpToken, jwtSecret, user);
        }

        const [firstId, secondId] = [dto.fromAccountId, dto.toAccountId].sort();
        const lockedAccounts = await tx.$queryRaw<LockedAccountRow[]>`
          SELECT "id", "user_id", "is_system", "status", "currency", "balance_paise"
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
          throw new DomainException(
            ERROR_CODES.LIMIT_EXCEEDED,
            'Daily transfer limit exceeded',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        const transfer = await tx.transfer.create({
          data: {
            fromAccountId: fromAccount.id,
            toAccountId: toAccount.id,
            initiatedByUserId: user.sub,
            amountPaise,
            currency,
            state: 'completed',
            riskDecision: 'allow',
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

        const nextFromBalance = fromBalance - amountPaise;
        const nextToBalance = toBalance + amountPaise;

        await tx.account.update({
          where: { id: fromAccount.id },
          data: { balancePaise: nextFromBalance },
        });
        await tx.account.update({
          where: { id: toAccount.id },
          data: { balancePaise: nextToBalance },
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
        };
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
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
    return this.prisma.$transaction(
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
          SELECT "id", "user_id", "is_system", "status", "currency", "balance_paise"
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
        };
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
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
