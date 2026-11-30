import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditQueryOptions {
  actorUserId?: string;
  entityType?: string;
  action?: string;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
}

export interface WriteAuditInput {
  actorUserId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  payload?: Record<string, unknown>;
}

const AUDIT_LOCK_ID = 987654321;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: WriteAuditInput, tx?: Prisma.TransactionClient): Promise<void> {
    if (tx) {
      await this.writeInTx(tx, input);
      return;
    }

    await this.prisma.$transaction(async (innerTx) => {
      await this.writeInTx(innerTx, input);
    });
  }

  private async writeInTx(tx: Prisma.TransactionClient, input: WriteAuditInput): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_LOCK_ID})`;

    const latest = await tx.auditLog.findFirst({
      orderBy: { sequence: 'desc' },
      select: { entryHash: true },
    });

    const prevHash = latest?.entryHash ?? 'GENESIS';
    const payload = input.payload ?? {};
    const entryHash = createHash('sha256')
      .update(
        JSON.stringify({
          actorUserId: input.actorUserId ?? null,
          actorRole: input.actorRole,
          action: input.action,
          entityType: input.entityType,
          entityId: input.entityId,
          payload,
          prevHash,
        }),
      )
      .digest('hex');

    await tx.auditLog.create({
      data: {
        actorUserId: input.actorUserId ?? null,
        actorRole: input.actorRole,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        payload: payload as Prisma.InputJsonValue,
        prevHash,
        entryHash,
      },
    });
  }

  /** Paginated audit log query for the admin back-office. */
  async query(opts: AuditQueryOptions = {}) {
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 50));
    const skip = (page - 1) * pageSize;

    const where: Prisma.AuditLogWhereInput = {
      ...(opts.actorUserId ? { actorUserId: opts.actorUserId } : {}),
      ...(opts.entityType ? { entityType: opts.entityType } : {}),
      ...(opts.action ? { action: { contains: opts.action, mode: 'insensitive' } } : {}),
      ...(opts.from || opts.to
        ? {
            createdAt: {
              ...(opts.from ? { gte: opts.from } : {}),
              ...(opts.to ? { lte: opts.to } : {}),
            },
          }
        : {}),
    };

    const [total, entries] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { sequence: 'desc' },
        skip,
        take: pageSize,
        select: {
          id: true,
          sequence: true,
          actorUserId: true,
          actorRole: true,
          action: true,
          entityType: true,
          entityId: true,
          prevHash: true,
          entryHash: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      entries: entries.map((entry) => ({
        ...entry,
        sequence: Number(entry.sequence),
      })),
    };
  }
}
