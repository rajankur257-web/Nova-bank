import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@novabank/shared';
import { DomainException } from '../../common/exceptions/domain.exception';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CreatePayeeDto } from './dto/payees.dto';

const DEFAULT_COOLING_MINUTES = 30;

@Injectable()
export class PayeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listForUser(userId: string) {
    const payees = await this.prisma.payee.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    const accountNumbers = [...new Set(payees.map((p) => p.accountNumber))];
    const matchingAccounts =
      accountNumbers.length > 0
        ? await this.prisma.account.findMany({
            where: {
              accountNumber: { in: accountNumbers },
              isSystem: false,
              status: 'active',
            },
            select: { id: true, accountNumber: true },
          })
        : [];
    const destinationMap = new Map(matchingAccounts.map((a) => [a.accountNumber, a.id]));
    const now = new Date();
    return {
      items: payees.map((p) => ({
        id: p.id,
        name: p.name,
        accountNumber: p.accountNumber,
        ifscCode: p.ifscCode,
        destinationAccountId: destinationMap.get(p.accountNumber) ?? null,
        coolingUntil: p.coolingUntil.toISOString(),
        coolingActive: p.coolingUntil > now,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  }

  async create(userId: string, role: string, dto: CreatePayeeDto) {
    const accountNumber = dto.accountNumber.trim();
    const existing = await this.prisma.payee.findUnique({
      where: { userId_accountNumber: { userId, accountNumber } },
    });
    if (existing) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Payee with this account number already exists',
        HttpStatus.CONFLICT,
      );
    }

    const coolingUntil = new Date(Date.now() + DEFAULT_COOLING_MINUTES * 60 * 1000);
    const payee = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payee.create({
        data: {
          userId,
          name: dto.name.trim(),
          accountNumber,
          ifscCode: dto.ifscCode?.trim().toUpperCase() || 'NOVA0000001',
          coolingUntil,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'payee.created',
          entityType: 'payee',
          entityId: created.id,
          payload: {
            accountNumber: created.accountNumber,
            coolingUntil: created.coolingUntil.toISOString(),
          },
        },
        tx,
      );

      return created;
    });

    const destination = await this.prisma.account.findFirst({
      where: { accountNumber: payee.accountNumber, isSystem: false, status: 'active' },
      select: { id: true },
    });

    return {
      id: payee.id,
      name: payee.name,
      accountNumber: payee.accountNumber,
      ifscCode: payee.ifscCode,
      destinationAccountId: destination?.id ?? null,
      coolingUntil: payee.coolingUntil.toISOString(),
      coolingActive: true,
      createdAt: payee.createdAt.toISOString(),
    };
  }

  async remove(userId: string, role: string, payeeId: string) {
    const payee = await this.prisma.payee.findUnique({ where: { id: payeeId } });
    if (!payee) {
      throw new DomainException(ERROR_CODES.FORBIDDEN, 'Payee not found', HttpStatus.NOT_FOUND);
    }
    if (payee.userId !== userId) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'You do not have access to this payee',
        HttpStatus.FORBIDDEN,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.payee.delete({ where: { id: payeeId } });
      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'payee.deleted',
          entityType: 'payee',
          entityId: payeeId,
        },
        tx,
      );
    });

    return { deleted: true, id: payeeId };
  }
}
