import { Injectable } from '@nestjs/common';
import type { KycStatus, Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuditQueryOptions } from '../audit/audit.service';
import type { AccessTokenPayload } from '../auth/auth.types';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  /** Paginated audit log. */
  queryAuditLog(opts: AuditQueryOptions) {
    return this.auditService.query(opts);
  }

  /** List users with KYC and account summary. */
  async listUsers(opts: { role?: string; kycStatus?: string; page?: number }) {
    const page = Math.max(1, opts.page ?? 1);
    const pageSize = 20;
    const skip = (page - 1) * pageSize;

    const where: Prisma.UserWhereInput = {
      ...(opts.role ? { role: opts.role as UserRole } : {}),
      ...(opts.kycStatus ? { kycStatus: opts.kycStatus as KycStatus } : {}),
    };

    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          kycStatus: true,
          kycSubmittedAt: true,
          kycReviewedAt: true,
          lockedUntil: true,
          createdAt: true,
          _count: { select: { accounts: true } },
        },
      }),
    ]);

    const mappedUsers = users.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      role: u.role,
      kycStatus: u.kycStatus,
      kycSubmittedAt: u.kycSubmittedAt,
      kycReviewedAt: u.kycReviewedAt,
      isLocked: Boolean(u.lockedUntil && u.lockedUntil > new Date()),
      createdAt: u.createdAt,
      _count: u._count,
    }));

    return { total, page, pageSize, users: mappedUsers };
  }

  /** Freeze all accounts for a user (admin action). */
  async freezeUserAccounts(targetUserId: string, actor: AccessTokenPayload) {
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.account.updateMany({
        where: { userId: targetUserId, status: 'active' },
        data: { status: 'frozen' },
      });

      return tx.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, email: true, fullName: true },
      });
    });

    await this.auditService.record({
      actorUserId: actor.sub,
      actorRole: actor.role,
      action: 'admin.freeze_user_accounts',
      entityType: 'user',
      entityId: targetUserId,
      payload: { targetUserId },
    });

    return result;
  }

  /** Admin dashboard stats. */
  async dashboardStats() {
    const [pendingKyc, openAlerts, recentAudit, totalUsers] = await this.prisma.$transaction([
      this.prisma.user.count({ where: { kycStatus: 'pending' } }),
      this.prisma.alert.count({ where: { status: 'open' } }),
      this.prisma.auditLog.findMany({
        orderBy: { sequence: 'desc' },
        take: 5,
        select: {
          id: true,
          actorUserId: true,
          actorRole: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
        },
      }),
      this.prisma.user.count(),
    ]);

    return { pendingKyc, openAlerts, totalUsers, recentAudit };
  }
}
