import { randomBytes, randomInt } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@novabank/shared';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { Card } from '../../generated/prisma/client';
import { computeLuhnCheckDigit } from '../accounts/account-number.util';
import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { safeRedis } from '../../redis/redis.provider';
import { RedisService } from '../redis/redis.service';
import type { AuthorizeCardChargeDto, CreateCardDto, UpdateCardLimitsDto } from './dto/cards.dto';

const DEFAULT_CARD_DAILY_LIMIT_PAISE = 500_000n;
const DEFAULT_CARD_PER_TX_LIMIT_PAISE = 100_000n;
const TEST_BIN_PREFIX = '400000';

export function isLuhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) {
    return false;
  }
  const base = digits.slice(0, -1);
  const check = digits.slice(-1);
  return computeLuhnCheckDigit(base) === check;
}

@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accountsService: AccountsService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  async listForUser(userId: string) {
    const cards = await this.prisma.card.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      items: cards.map((card) => this.serializeCard(card)),
    };
  }

  async issueCard(userId: string, role: string, dto: CreateCardDto) {
    const account = await this.accountsService.assertAccountOwnership(userId, dto.accountId);
    if (account.status !== 'active') {
      throw new DomainException(
        ERROR_CODES.ACCOUNT_FROZEN,
        'Cannot issue card on an inactive account',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const dailyLimitPaise = dto.dailyLimitPaise
      ? BigInt(dto.dailyLimitPaise)
      : DEFAULT_CARD_DAILY_LIMIT_PAISE;
    const perTxLimitPaise = dto.perTxLimitPaise
      ? BigInt(dto.perTxLimitPaise)
      : DEFAULT_CARD_PER_TX_LIMIT_PAISE;

    if (perTxLimitPaise > dailyLimitPaise) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'perTxLimitPaise cannot exceed dailyLimitPaise',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Generate transient test-BIN Luhn-valid number only to extract last4; never persisted
    const body = String(randomInt(0, 1_000_000_000)).padStart(9, '0');
    const base = `${TEST_BIN_PREFIX}${body}`;
    const transientPan = `${base}${computeLuhnCheckDigit(base)}`;
    if (!isLuhnValid(transientPan)) {
      throw new Error('Generated virtual card failed Luhn check');
    }
    const last4 = transientPan.slice(-4);
    const cardToken = `tok_card_${randomBytes(16).toString('hex')}`;

    const card = await this.prisma.$transaction(async (tx) => {
      const created = await tx.card.create({
        data: {
          userId,
          accountId: account.id,
          cardToken,
          last4,
          status: 'active',
          dailyLimitPaise,
          perTxLimitPaise,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'card.issued',
          entityType: 'card',
          entityId: created.id,
          payload: {
            accountId: created.accountId,
            last4: created.last4,
            dailyLimitPaise: created.dailyLimitPaise.toString(),
            perTxLimitPaise: created.perTxLimitPaise.toString(),
          },
        },
        tx,
      );

      return created;
    });

    return this.serializeCard(card);
  }

  async freeze(userId: string, role: string, cardId: string) {
    const card = await this.assertCardOwnership(userId, cardId);
    if (card.status === 'cancelled') {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Cancelled card cannot be frozen',
        HttpStatus.BAD_REQUEST,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.card.update({
        where: { id: card.id },
        data: { status: 'frozen' },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'card.frozen',
          entityType: 'card',
          entityId: card.id,
          payload: { last4: card.last4 },
        },
        tx,
      );

      await tx.outboxEvent.create({
        data: {
          eventType: 'card.frozen',
          aggregateType: 'card',
          aggregateId: card.id,
          payload: {
            cardId: card.id,
            userId,
            last4: card.last4,
          },
        },
      });

      return saved;
    });

    return this.serializeCard(updated);
  }

  async unfreeze(userId: string, role: string, cardId: string) {
    const card = await this.assertCardOwnership(userId, cardId);
    if (card.status === 'cancelled') {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Cancelled card cannot be unfrozen',
        HttpStatus.BAD_REQUEST,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.card.update({
        where: { id: card.id },
        data: { status: 'active' },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'card.unfrozen',
          entityType: 'card',
          entityId: card.id,
          payload: { last4: card.last4 },
        },
        tx,
      );

      return saved;
    });

    return this.serializeCard(updated);
  }

  async updateLimits(userId: string, role: string, cardId: string, dto: UpdateCardLimitsDto) {
    const card = await this.assertCardOwnership(userId, cardId);
    const dailyLimitPaise = BigInt(dto.dailyLimitPaise);
    const perTxLimitPaise = BigInt(dto.perTxLimitPaise);

    if (perTxLimitPaise > dailyLimitPaise) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'perTxLimitPaise cannot exceed dailyLimitPaise',
        HttpStatus.BAD_REQUEST,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.card.update({
        where: { id: card.id },
        data: {
          dailyLimitPaise,
          perTxLimitPaise,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'card.limits_updated',
          entityType: 'card',
          entityId: card.id,
          payload: {
            dailyLimitPaise: dailyLimitPaise.toString(),
            perTxLimitPaise: perTxLimitPaise.toString(),
          },
        },
        tx,
      );

      return saved;
    });

    return this.serializeCard(updated);
  }

  async authorizeCharge(userId: string, role: string, cardId: string, dto: AuthorizeCardChargeDto) {
    const card = await this.assertCardOwnership(userId, cardId);
    const amountPaise = BigInt(dto.amountPaise);

    if (card.status !== 'active') {
      await this.audit.record({
        actorUserId: userId,
        actorRole: role,
        action: 'card.authorization_declined',
        entityType: 'card',
        entityId: card.id,
        payload: { reason: `card_${card.status}`, amountPaise: amountPaise.toString() },
      });
      throw new DomainException(
        ERROR_CODES.ACCOUNT_FROZEN,
        `Card is ${card.status}; authorization declined`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (amountPaise > card.perTxLimitPaise) {
      throw new DomainException(
        ERROR_CODES.LIMIT_EXCEEDED,
        'Transaction exceeds card per-transaction limit',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const dayKey = new Date().toISOString().slice(0, 10);
    const spendKey = `card:spend:${card.id}:${dayKey}`;
    const spentSoFarRaw = await safeRedis(
      () => this.redis.getClient().get(spendKey),
      null,
      'card-spend-get',
    );
    const spentSoFar = spentSoFarRaw ? BigInt(spentSoFarRaw) : 0n;

    if (spentSoFar + amountPaise > card.dailyLimitPaise) {
      throw new DomainException(
        ERROR_CODES.LIMIT_EXCEEDED,
        'Transaction exceeds card daily spend limit',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const account = await this.accountsService.assertAccountOwnership(userId, card.accountId);
    if (account.status !== 'active') {
      throw new DomainException(
        ERROR_CODES.ACCOUNT_FROZEN,
        'Underlying account is not active',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (account.balancePaise < amountPaise) {
      throw new DomainException(
        ERROR_CODES.INSUFFICIENT_FUNDS,
        'Insufficient funds on linked account',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const nextTotal = (spentSoFar + amountPaise).toString();
    await safeRedis(
      () => this.redis.getClient().set(spendKey, nextTotal, 'EX', 24 * 60 * 60),
      'OK',
      'card-spend-set',
    );

    return {
      authorized: true,
      cardId: card.id,
      last4: card.last4,
      amountPaise: amountPaise.toString(),
      dailySpentPaise: nextTotal,
      merchant: dto.merchant ?? 'Simulated Merchant',
    };
  }

  private async assertCardOwnership(userId: string, cardId: string): Promise<Card> {
    const card = await this.prisma.card.findUnique({ where: { id: cardId } });
    if (!card) {
      throw new DomainException(ERROR_CODES.FORBIDDEN, 'Card not found', HttpStatus.NOT_FOUND);
    }
    if (card.userId !== userId) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'You do not have access to this card',
        HttpStatus.FORBIDDEN,
      );
    }
    return card;
  }

  private serializeCard(card: Card) {
    return {
      id: card.id,
      accountId: card.accountId,
      cardToken: card.cardToken,
      last4: card.last4,
      maskedPan: `4000-00XX-XXXX-${card.last4}`,
      status: card.status,
      dailyLimitPaise: card.dailyLimitPaise.toString(),
      perTxLimitPaise: card.perTxLimitPaise.toString(),
      createdAt: card.createdAt.toISOString(),
      updatedAt: card.updatedAt.toISOString(),
    };
  }
}
