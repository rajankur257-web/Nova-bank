import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  SPENDING_CATEGORIES,
  type SpendingCategory,
  type SpendingQueryDto,
  type UpsertBudgetDto,
} from './insights.dto';

function categorizeDescription(description: string): SpendingCategory {
  const lower = description.toLowerCase();
  if (/rent|lease|housing|mortgage|apartment/.test(lower)) return 'housing';
  if (/swiggy|zomato|food|cafe|coffee|dinner|lunch|grocery|restaurant/.test(lower)) return 'food';
  if (/electric|water|wifi|broadband|internet|mobile|gas|bill|utility/.test(lower))
    return 'utilities';
  if (/uber|ola|metro|fuel|petrol|flight|train|cab|travel/.test(lower)) return 'transport';
  if (/amazon|flipkart|mall|store|shop|retail|cloth|electronics/.test(lower)) return 'shopping';
  if (/transfer|payee|send|remit/.test(lower)) return 'transfers';
  return 'other';
}

@Injectable()
export class InsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getSpendingInsights(userId: string, query: SpendingQueryDto) {
    const now = new Date();
    const fromDate = query.from
      ? new Date(query.from)
      : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
    const toDate = query.to ? new Date(query.to) : now;

    const accounts = await this.prisma.account.findMany({
      where: { userId, isSystem: false },
      select: { id: true },
    });
    const accountIds = accounts.map((a) => a.id);

    const entries =
      accountIds.length > 0
        ? await this.prisma.ledgerEntry.findMany({
            where: {
              accountId: { in: accountIds },
              createdAt: { gte: fromDate, lte: toDate },
            },
            include: {
              journal: { select: { description: true } },
            },
            orderBy: { createdAt: 'asc' },
          })
        : [];

    const byCategory = new Map<SpendingCategory, bigint>();
    for (const cat of SPENDING_CATEGORIES) {
      byCategory.set(cat, 0n);
    }

    const byDay = new Map<string, { spentPaise: bigint; incomePaise: bigint }>();
    let totalSpentPaise = 0n;
    let totalIncomePaise = 0n;

    for (const entry of entries) {
      const dayKey = entry.createdAt.toISOString().slice(0, 10);
      const dayBucket = byDay.get(dayKey) ?? { spentPaise: 0n, incomePaise: 0n };
      if (entry.direction === 'debit') {
        totalSpentPaise += entry.amountPaise;
        dayBucket.spentPaise += entry.amountPaise;
        const category = categorizeDescription(entry.journal.description);
        byCategory.set(category, (byCategory.get(category) ?? 0n) + entry.amountPaise);
      } else {
        totalIncomePaise += entry.amountPaise;
        dayBucket.incomePaise += entry.amountPaise;
      }
      byDay.set(dayKey, dayBucket);
    }

    return {
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      currency: 'INR',
      totalSpentPaise: totalSpentPaise.toString(),
      totalIncomePaise: totalIncomePaise.toString(),
      categories: SPENDING_CATEGORIES.map((category) => ({
        category,
        spentPaise: (byCategory.get(category) ?? 0n).toString(),
      })),
      dailySeries: [...byDay.entries()].map(([date, totals]) => ({
        date,
        spentPaise: totals.spentPaise.toString(),
        incomePaise: totals.incomePaise.toString(),
      })),
    };
  }

  async listBudgets(userId: string) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));

    const [budgets, spending] = await Promise.all([
      this.prisma.budget.findMany({
        where: { userId },
        orderBy: { category: 'asc' },
      }),
      this.getSpendingInsights(userId, {
        from: monthStart.toISOString(),
        to: now.toISOString(),
      }),
    ]);

    const spentMap = new Map(spending.categories.map((c) => [c.category, BigInt(c.spentPaise)]));

    return {
      items: budgets.map((b) => {
        const spent = spentMap.get(b.category as SpendingCategory) ?? 0n;
        const utilizationPct =
          b.monthlyLimitPaise > 0n ? Number((spent * 100n) / b.monthlyLimitPaise) : 0;
        return {
          id: b.id,
          category: b.category,
          monthlyLimitPaise: b.monthlyLimitPaise.toString(),
          spentPaise: spent.toString(),
          alertThresholdPct: b.alertThresholdPct,
          utilizationPct,
          alertTriggered: utilizationPct >= b.alertThresholdPct,
          updatedAt: b.updatedAt.toISOString(),
        };
      }),
    };
  }

  async upsertBudget(userId: string, role: string, dto: UpsertBudgetDto) {
    const monthlyLimitPaise = BigInt(dto.monthlyLimitPaise);
    const alertThresholdPct = dto.alertThresholdPct ?? 80;

    const budget = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.budget.upsert({
        where: { userId_category: { userId, category: dto.category } },
        update: { monthlyLimitPaise, alertThresholdPct },
        create: {
          userId,
          category: dto.category,
          monthlyLimitPaise,
          alertThresholdPct,
        },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'budget.upserted',
          entityType: 'budget',
          entityId: saved.id,
          payload: {
            category: saved.category,
            monthlyLimitPaise: saved.monthlyLimitPaise.toString(),
            alertThresholdPct: saved.alertThresholdPct,
          },
        },
        tx,
      );

      return saved;
    });

    return {
      id: budget.id,
      category: budget.category,
      monthlyLimitPaise: budget.monthlyLimitPaise.toString(),
      alertThresholdPct: budget.alertThresholdPct,
      updatedAt: budget.updatedAt.toISOString(),
    };
  }
}
