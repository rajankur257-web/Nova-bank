import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERROR_CODES } from '@novabank/shared';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { Account, KycStatus, Prisma } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { generateAccountNumber } from './account-number.util';
import {
  type CreateAccountDto,
  type ListTransactionsQueryDto,
  OpenAccountTypeDto,
} from './dto/accounts.dto';

const LIMITED_UNVERIFIED_DAILY_LIMIT_PAISE = 100_000n; // ₹1,000.00 until KYC approved

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async listForUser(userId: string) {
    const [user, accounts] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { kycStatus: true },
      }),
      this.prisma.account.findMany({
        where: { userId, isSystem: false },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const limits = this.getAccountLimits(user.kycStatus);
    return {
      accounts: accounts.map((acc) => this.serializeAccount(acc, user.kycStatus)),
      limits,
    };
  }

  async openAccount(userId: string, role: string, dto: CreateAccountDto) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, role: true, kycStatus: true },
    });

    const existingCount = await this.prisma.account.count({
      where: { userId, isSystem: false, status: { not: 'closed' } },
    });

    if (user.kycStatus !== 'approved') {
      if (dto.type === OpenAccountTypeDto.current) {
        throw new DomainException(
          ERROR_CODES.FORBIDDEN,
          'KYC approval is required before opening a current account',
          HttpStatus.FORBIDDEN,
        );
      }
      if (existingCount >= 1) {
        throw new DomainException(
          ERROR_CODES.LIMIT_EXCEEDED,
          'Unverified accounts are limited to 1 savings account until KYC is approved',
          HttpStatus.FORBIDDEN,
        );
      }
    } else if (existingCount >= 5) {
      throw new DomainException(
        ERROR_CODES.LIMIT_EXCEEDED,
        'Maximum number of open accounts reached',
        HttpStatus.BAD_REQUEST,
      );
    }

    let createdAccount: Account | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidateNumber = generateAccountNumber();
      try {
        createdAccount = await this.prisma.$transaction(async (tx) => {
          const account = await tx.account.create({
            data: {
              userId,
              isSystem: false,
              type: dto.type,
              status: 'active',
              accountNumber: candidateNumber,
              currency: 'INR',
              balancePaise: 0n,
            },
          });

          await this.audit.record(
            {
              actorUserId: userId,
              actorRole: role,
              action: 'account.opened',
              entityType: 'account',
              entityId: account.id,
              payload: {
                type: account.type,
                accountNumber: account.accountNumber,
                kycStatus: user.kycStatus,
              },
            },
            tx,
          );

          return account;
        });
        break;
      } catch (error) {
        const isUniqueCollision =
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: string }).code === 'P2002';
        if (!isUniqueCollision || attempt === 4) {
          throw error;
        }
      }
    }

    if (!createdAccount) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Unable to allocate unique account number',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    return this.serializeAccount(createdAccount, user.kycStatus);
  }

  async getOwnedAccount(userId: string, accountId: string) {
    const account = await this.assertAccountOwnership(userId, accountId);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { kycStatus: true },
    });
    return this.serializeAccount(account, user.kycStatus);
  }

  async getOwnedTransactions(
    userId: string,
    accountId: string,
    limit = 20,
    filters?: Omit<ListTransactionsQueryDto, 'limit'>,
  ) {
    await this.assertAccountOwnership(userId, accountId);

    const createdAtFilter: Prisma.DateTimeFilter = {};
    if (filters?.from) {
      createdAtFilter.gte = new Date(filters.from);
    }
    if (filters?.to) {
      createdAtFilter.lte = new Date(filters.to);
    }

    const search = filters?.search?.trim();
    const where: Prisma.LedgerEntryWhereInput = {
      accountId,
      ...(filters?.direction ? { direction: filters.direction } : {}),
      ...(filters?.from || filters?.to ? { createdAt: createdAtFilter } : {}),
      ...(search
        ? {
            journal: {
              OR: [
                { description: { contains: search, mode: 'insensitive' } },
                { reference: { contains: search, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };

    const entries = await this.prisma.ledgerEntry.findMany({
      where,
      include: {
        journal: {
          select: {
            id: true,
            reference: true,
            description: true,
            transferId: true,
            createdAt: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return {
      accountId,
      transactions: entries.map((entry) => ({
        id: entry.id,
        journalId: entry.journalId,
        reference: entry.journal.reference,
        description: entry.journal.description,
        transferId: entry.journal.transferId,
        direction: entry.direction,
        amountPaise: entry.amountPaise.toString(),
        currency: entry.currency,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }

  async closeOwnedAccount(userId: string, role: string, accountId: string) {
    const account = await this.assertAccountOwnership(userId, accountId);

    if (account.status === 'closed') {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Account is already closed',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (account.balancePaise !== 0n) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Account balance must be zero before closing',
        HttpStatus.BAD_REQUEST,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const closed = await tx.account.update({
        where: { id: account.id },
        data: { status: 'closed' },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'account.closed',
          entityType: 'account',
          entityId: account.id,
          payload: { accountNumber: account.accountNumber },
        },
        tx,
      );

      return closed;
    });

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { kycStatus: true },
    });

    return this.serializeAccount(updated, user.kycStatus);
  }

  async assertAccountOwnership(userId: string, accountId: string): Promise<Account> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
    });

    if (!account) {
      throw new DomainException(ERROR_CODES.FORBIDDEN, 'Account not found', HttpStatus.NOT_FOUND);
    }

    if (account.isSystem || account.userId !== userId) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'You do not have access to this account',
        HttpStatus.FORBIDDEN,
      );
    }

    return account;
  }

  getAccountLimits(kycStatus: KycStatus) {
    const fullDailyLimit = this.configService.getOrThrow<bigint>('DAILY_LIMIT_PAISE');
    const isApproved = kycStatus === 'approved';
    return {
      kycLimited: !isApproved,
      maxOpenAccounts: isApproved ? 5 : 1,
      canOpenCurrentAccount: isApproved,
      dailyTransferLimitPaise: (isApproved
        ? fullDailyLimit
        : LIMITED_UNVERIFIED_DAILY_LIMIT_PAISE
      ).toString(),
    };
  }

  private serializeAccount(account: Account, kycStatus: KycStatus) {
    return {
      id: account.id,
      userId: account.userId,
      type: account.type,
      status: account.status,
      accountNumber: account.accountNumber,
      currency: account.currency,
      balancePaise: account.balancePaise.toString(),
      limitedByKyc: kycStatus !== 'approved',
      createdAt: account.createdAt.toISOString(),
      updatedAt: account.updatedAt.toISOString(),
    };
  }
}
