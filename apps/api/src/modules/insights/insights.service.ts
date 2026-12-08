import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@novabank/shared';
import { DomainException } from '../../common/exceptions/domain.exception';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { safeRedis } from '../../redis/redis.provider';
import { RedisService } from '../redis/redis.service';
import {
  SPENDING_CATEGORIES,
  type InsightsTransactionsQueryDto,
  type OverrideCategoryDto,
  type SpendingCategory,
  type SpendingQueryDto,
  type UpsertBudgetDto,
} from './insights.dto';

const INSIGHTS_CACHE_TTL_SECONDS = 300;
const BUDGET_ALERT_TTL_SECONDS = 32 * 24 * 60 * 60;

const CATEGORY_RULES: ReadonlyArray<{ category: SpendingCategory; pattern: RegExp }> = [
  { category: 'housing', pattern: /\b(rent|lease|housing|mortgage|apartment|society|nobroker)\b/ },
  {
    category: 'food',
    pattern:
      /\b(swiggy|zomato|blinkit|zepto|instamart|bigbasket|food|cafe|coffee|starbucks|dinner|lunch|grocery|restaurant|bakery)\b/,
  },
  {
    category: 'utilities',
    pattern:
      /\b(electric|bescom|tata\s*power|water|wifi|broadband|airtel|jio|act\s*fibernet|internet|mobile|gas|bill|utility|recharge)\b/,
  },
  {
    category: 'transport',
    pattern:
      /\b(uber|ola|rapido|metro|dmrc|irctc|indigo|fuel|petrol|diesel|shell|hpcl|bpcl|flight|train|cab|travel|fastag)\b/,
  },
  {
    category: 'shopping',
    pattern:
      /\b(amazon|flipkart|myntra|ajio|nykaa|croma|mall|store|shop|retail|cloth|electronics|decathlon)\b/,
  },
  { category: 'transfers', pattern: /\b(transfer|payee|send|remit|neft|imps|upi|scheduled)\b/ },
];

/** Rule-based merchant and keyword categorization for transaction descriptions. */
export function categorizeDescription(description: string): SpendingCategory {
  const lower = description.toLowerCase();
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(lower)) {
      return rule.category;
    }
  }
  return 'other';
}

function advanceScheduleDate(current: Date, frequency: string): Date | null {
  const next = new Date(current.getTime());
  switch (frequency) {
    case 'daily':
      next.setUTCDate(next.getUTCDate() + 1);
      return next;
    case 'weekly':
      next.setUTCDate(next.getUTCDate() + 7);
      return next;
    case 'monthly':
      next.setUTCMonth(next.getUTCMonth() + 1);
      return next;
    default:
      return null;
  }
}

@Injectable()
export class InsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  private versionKey(userId: string): string {
    return `insights:ver:${userId}`;
  }

  private async getCacheVersion(userId: string): Promise<string> {
    return safeRedis(
      async () => {
        const client = this.redis.getClient();
        const ver = await client.get(this.versionKey(userId));
        if (ver) return ver;
        await client.set(this.versionKey(userId), '1', 'EX', 86_400, 'NX');
        return '1';
      },
      '1',
      'insights-version',
    );
  }

  private async getCachedOrCompute<T>(
    userId: string,
    suffix: string,
    compute: () => Promise<T>,
  ): Promise<T> {
    const ver = await this.getCacheVersion(userId);
    const cacheKey = `insights:v${ver}:${userId}:${suffix}`;
    const cached = await safeRedis(
      () => this.redis.getClient().get(cacheKey),
      null,
      'insights-cache-get',
    );
    if (cached) {
      return JSON.parse(cached) as T;
    }

    const fresh = await compute();
    await safeRedis(
      () =>
        this.redis
          .getClient()
          .set(cacheKey, JSON.stringify(fresh), 'EX', INSIGHTS_CACHE_TTL_SECONDS),
      'OK',
      'insights-cache-set',
    );
    return fresh;
  }

  /** Invalidates all cached insights, budgets, and forecasts for a user. */
  async invalidateUserCache(userId: string): Promise<void> {
    await safeRedis(
      async () => {
        const client = this.redis.getClient();
        const key = this.versionKey(userId);
        await client.incr(key);
        await client.expire(key, 86_400);
      },
      undefined,
      'insights-invalidate',
    );
  }

  /** Invalidates cache on new transaction and checks if any category budget crossed its threshold. */
  async onTransactionPosted(userId: string): Promise<void> {
    await this.invalidateUserCache(userId);
    await this.evaluateBudgetAlerts(userId);
  }

  async getSpendingInsights(userId: string, query: SpendingQueryDto) {
    const now = new Date();
    const fromDate = query.from
      ? new Date(query.from)
      : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
    const toDate = query.to ? new Date(query.to) : now;

    // Truncate to minute when `to` is omitted so consecutive requests share the cache key
    const cacheToKey = query.to ? toDate.toISOString() : toDate.toISOString().slice(0, 16);
    const suffix = `spending:${fromDate.toISOString()}:${cacheToKey}`;

    return this.getCachedOrCompute(userId, suffix, async () => {
      const accounts = await this.prisma.account.findMany({
        where: { userId, isSystem: false },
        select: { id: true },
      });
      const accountIds = accounts.map((a) => a.id);

      const [entries, overrides] = await Promise.all([
        accountIds.length > 0
          ? this.prisma.ledgerEntry.findMany({
              where: {
                accountId: { in: accountIds },
                createdAt: { gte: fromDate, lte: toDate },
              },
              include: {
                journal: { select: { id: true, description: true } },
              },
              orderBy: { createdAt: 'asc' },
            })
          : Promise.resolve([]),
        this.prisma.transactionCategoryOverride.findMany({
          where: { userId },
          select: { journalId: true, category: true },
        }),
      ]);

      const overrideMap = new Map(
        overrides.map((o) => [o.journalId, o.category as SpendingCategory]),
      );

      const byCategory = new Map<SpendingCategory, bigint>();
      for (const cat of SPENDING_CATEGORIES) {
        byCategory.set(cat, 0n);
      }

      const byDay = new Map<string, { spentPaise: bigint; incomePaise: bigint }>();
      const byMonth = new Map<string, { spentPaise: bigint; incomePaise: bigint }>();
      let totalSpentPaise = 0n;
      let totalIncomePaise = 0n;

      for (const entry of entries) {
        const dayKey = entry.createdAt.toISOString().slice(0, 10);
        const monthKey = dayKey.slice(0, 7);
        const dayBucket = byDay.get(dayKey) ?? { spentPaise: 0n, incomePaise: 0n };
        const monthBucket = byMonth.get(monthKey) ?? { spentPaise: 0n, incomePaise: 0n };

        if (entry.direction === 'debit') {
          totalSpentPaise += entry.amountPaise;
          dayBucket.spentPaise += entry.amountPaise;
          monthBucket.spentPaise += entry.amountPaise;
          const category =
            overrideMap.get(entry.journal.id) ?? categorizeDescription(entry.journal.description);
          byCategory.set(category, (byCategory.get(category) ?? 0n) + entry.amountPaise);
        } else {
          totalIncomePaise += entry.amountPaise;
          dayBucket.incomePaise += entry.amountPaise;
          monthBucket.incomePaise += entry.amountPaise;
        }
        byDay.set(dayKey, dayBucket);
        byMonth.set(monthKey, monthBucket);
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
        monthlySummary: [...byMonth.entries()].map(([month, totals]) => ({
          month,
          spentPaise: totals.spentPaise.toString(),
          incomePaise: totals.incomePaise.toString(),
          netPaise: (totals.incomePaise - totals.spentPaise).toString(),
        })),
      };
    });
  }

  /** Lists categorized transactions for the user with override status. */
  async listCategorizedTransactions(userId: string, query: InsightsTransactionsQueryDto) {
    const now = new Date();
    const fromDate = query.from
      ? new Date(query.from)
      : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
    const toDate = query.to ? new Date(query.to) : now;
    const limit = query.limit ?? 50;

    const accounts = await this.prisma.account.findMany({
      where: { userId, isSystem: false },
      select: { id: true },
    });
    const accountIds = accounts.map((a) => a.id);
    if (accountIds.length === 0) {
      return { items: [] };
    }

    const [entries, overrides] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where: {
          accountId: { in: accountIds },
          createdAt: { gte: fromDate, lte: toDate },
        },
        include: {
          journal: { select: { id: true, reference: true, description: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      this.prisma.transactionCategoryOverride.findMany({
        where: { userId },
        select: { journalId: true, category: true },
      }),
    ]);

    const overrideMap = new Map(
      overrides.map((o) => [o.journalId, o.category as SpendingCategory]),
    );

    return {
      items: entries.map((entry) => {
        const autoCategory = categorizeDescription(entry.journal.description);
        const overridden = overrideMap.get(entry.journal.id);
        return {
          entryId: entry.id,
          journalId: entry.journal.id,
          reference: entry.journal.reference,
          description: entry.journal.description,
          direction: entry.direction,
          amountPaise: entry.amountPaise.toString(),
          currency: entry.currency,
          autoCategory,
          category: overridden ?? autoCategory,
          isOverridden: Boolean(overridden),
          createdAt: entry.createdAt.toISOString(),
        };
      }),
    };
  }

  /** Stores a user category override without mutating the append-only ledger. */
  async overrideTransactionCategory(
    userId: string,
    role: string,
    journalId: string,
    dto: OverrideCategoryDto,
  ) {
    const ownedEntry = await this.prisma.ledgerEntry.findFirst({
      where: {
        journalId,
        account: { userId, isSystem: false },
      },
      select: { id: true },
    });

    if (!ownedEntry) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Transaction not found for user',
        HttpStatus.FORBIDDEN,
      );
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const override = await tx.transactionCategoryOverride.upsert({
        where: { userId_journalId: { userId, journalId } },
        update: { category: dto.category },
        create: { userId, journalId, category: dto.category },
      });

      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'insights.category_overridden',
          entityType: 'ledger_journal',
          entityId: journalId,
          payload: { category: dto.category },
        },
        tx,
      );

      return override;
    });

    await this.onTransactionPosted(userId);

    return {
      journalId: saved.journalId,
      category: saved.category,
      updatedAt: saved.updatedAt.toISOString(),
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

    await this.invalidateUserCache(userId);
    await this.evaluateBudgetAlerts(userId);

    return {
      id: budget.id,
      category: budget.category,
      monthlyLimitPaise: budget.monthlyLimitPaise.toString(),
      alertThresholdPct: budget.alertThresholdPct,
      updatedAt: budget.updatedAt.toISOString(),
    };
  }

  /** Creates an idempotent in-app notification when a budget reaches its threshold. */
  async evaluateBudgetAlerts(userId: string): Promise<void> {
    const { items } = await this.listBudgets(userId);
    const yyyyMm = new Date().toISOString().slice(0, 7);

    for (const budget of items) {
      if (!budget.alertTriggered) continue;
      const dedupeKey = `budget:alerted:${userId}:${yyyyMm}:${budget.category}`;
      const acquired = await safeRedis(
        () => this.redis.getClient().set(dedupeKey, '1', 'EX', BUDGET_ALERT_TTL_SECONDS, 'NX'),
        null,
        'budget-alert-dedupe',
      );
      if (acquired !== 'OK') continue;

      await this.prisma.notification.create({
        data: {
          userId,
          channel: 'in_app',
          eventType: 'budget.threshold',
          title: `Budget alert: ${budget.category}`,
          body: `Your ${budget.category} spending reached ${budget.utilizationPct}% of your monthly budget (threshold ${budget.alertThresholdPct}%).`,
        },
      });
    }
  }

  /** Projects cash flow over the next N days from active recurring scheduled payments. */
  async getCashFlowForecast(userId: string, days = 30) {
    const boundedDays = Math.min(90, Math.max(7, days));
    return this.getCachedOrCompute(userId, `forecast:${boundedDays}`, async () => {
      const now = new Date();
      const horizon = new Date(now.getTime() + boundedDays * 24 * 60 * 60 * 1000);

      const [accounts, schedules] = await Promise.all([
        this.prisma.account.findMany({
          where: { userId, isSystem: false, status: 'active' },
          select: { balancePaise: true },
        }),
        this.prisma.scheduledPayment.findMany({
          where: { userId, status: 'active' },
          include: {
            toAccount: { select: { accountNumber: true } },
          },
          orderBy: { nextRunAt: 'asc' },
        }),
      ]);

      const currentBalancePaise = accounts.reduce((sum, a) => sum + a.balancePaise, 0n);

      const upcomingPayments: Array<{
        scheduleId: string;
        toAccountNumber: string;
        frequency: string;
        amountPaise: string;
        scheduledDate: string;
      }> = [];

      let projectedOutflowPaise = 0n;

      for (const sched of schedules) {
        let cursor: Date | null = new Date(sched.nextRunAt.getTime());
        let safety = 0;
        while (cursor && cursor <= horizon && safety < 100) {
          if (cursor >= now) {
            projectedOutflowPaise += sched.amountPaise;
            upcomingPayments.push({
              scheduleId: sched.id,
              toAccountNumber: sched.toAccount.accountNumber,
              frequency: sched.frequency,
              amountPaise: sched.amountPaise.toString(),
              scheduledDate: cursor.toISOString(),
            });
          }
          cursor = advanceScheduleDate(cursor, sched.frequency);
          safety += 1;
        }
      }

      upcomingPayments.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
      const projectedEndBalancePaise = currentBalancePaise - projectedOutflowPaise;

      return {
        days: boundedDays,
        currency: 'INR',
        currentBalancePaise: currentBalancePaise.toString(),
        projectedOutflowPaise: projectedOutflowPaise.toString(),
        projectedEndBalancePaise: projectedEndBalancePaise.toString(),
        shortfallRisk: projectedEndBalancePaise < 0n,
        upcomingPayments,
      };
    });
  }
}
