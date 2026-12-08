import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../events/realtime.service';
import { MetricsService } from '../observability/metrics.service';
import { PrismaService } from '../prisma/prisma.service';

export const RECONCILIATION_QUEUE = 'reconciliation';

interface AccountLedgerSumRow {
  account_id: string;
  net_paise: bigint | string;
}

interface GlobalLedgerSumRow {
  total_debits: bigint | string;
  total_credits: bigint | string;
}

export interface ReconciliationMismatch {
  accountId: string;
  accountNumber: string;
  userId: string | null;
  cachedBalancePaise: string;
  ledgerBalancePaise: string;
  diffPaise: string;
}

@Injectable()
export class ReconciliationService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    @InjectQueue(RECONCILIATION_QUEUE) private readonly queue: Queue,
    @Optional() private readonly metrics?: MetricsService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV !== 'test' && process.env.DISABLE_BULLMQ_WORKERS !== 'true') {
      void this.queue
        .upsertJobScheduler(
          'nightly-reconciliation',
          { pattern: '0 2 * * *' },
          { name: 'run-reconciliation', data: {} },
        )
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`Reconciliation scheduler registration failed: ${msg}`);
        });
    }
  }

  async runReconciliation() {
    // Capture accounts, per-account ledger sums, and global ledger sums in a single
    // REPEATABLE READ snapshot so concurrent transfers never cause phantom drift.
    const { accounts, ledgerSums, globalSums } = await this.prisma.$transaction(
      async (tx) => {
        const snapshotAccounts = await tx.account.findMany({
          select: {
            id: true,
            userId: true,
            accountNumber: true,
            isSystem: true,
            balancePaise: true,
          },
          orderBy: { accountNumber: 'asc' },
        });
        const snapshotLedgerSums = await tx.$queryRaw<AccountLedgerSumRow[]>`
          SELECT
            "account_id",
            COALESCE(SUM(CASE WHEN "direction" = 'credit' THEN "amount_paise" ELSE -"amount_paise" END), 0) AS "net_paise"
          FROM "ledger_entries"
          GROUP BY "account_id"
        `;
        const snapshotGlobalSums = await tx.$queryRaw<GlobalLedgerSumRow[]>`
          SELECT
            COALESCE(SUM(CASE WHEN "direction" = 'debit' THEN "amount_paise" ELSE 0 END), 0) AS "total_debits",
            COALESCE(SUM(CASE WHEN "direction" = 'credit' THEN "amount_paise" ELSE 0 END), 0) AS "total_credits"
          FROM "ledger_entries"
        `;
        return {
          accounts: snapshotAccounts,
          ledgerSums: snapshotLedgerSums,
          globalSums: snapshotGlobalSums,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );

    const ledgerByAccount = new Map<string, bigint>();
    for (const row of ledgerSums) {
      ledgerByAccount.set(row.account_id, BigInt(row.net_paise));
    }

    const mismatches: ReconciliationMismatch[] = [];
    for (const account of accounts) {
      const ledgerBalance = ledgerByAccount.get(account.id) ?? 0n;
      if (account.balancePaise !== ledgerBalance) {
        mismatches.push({
          accountId: account.id,
          accountNumber: account.accountNumber,
          userId: account.userId,
          cachedBalancePaise: account.balancePaise.toString(),
          ledgerBalancePaise: ledgerBalance.toString(),
          diffPaise: (account.balancePaise - ledgerBalance).toString(),
        });
      }
    }

    const globalDebits = BigInt(globalSums[0]?.total_debits ?? 0);
    const globalCredits = BigInt(globalSums[0]?.total_credits ?? 0);
    const balanced = globalDebits === globalCredits && mismatches.length === 0;

    const run = await this.prisma.$transaction(async (tx) => {
      this.metrics?.recordReconciliationMismatches(mismatches.length);

      for (const mismatch of mismatches) {
        const alert = await tx.alert.create({
          data: {
            userId: mismatch.userId,
            type: 'reconciliation_mismatch',
            severity: 'critical',
            status: 'open',
            reasonCode: 'RECONCILIATION_MISMATCH',
            details: mismatch as unknown as Prisma.InputJsonValue,
          },
        });

        await this.audit.record(
          {
            actorUserId: null,
            actorRole: 'system',
            action: 'reconciliation.mismatch_detected',
            entityType: 'account',
            entityId: mismatch.accountId,
            payload: { alertId: alert.id, ...mismatch },
          },
          tx,
        );
      }

      const savedRun = await tx.reconciliationRun.create({
        data: {
          accountsChecked: accounts.length,
          mismatchesFound: mismatches.length,
          globalDebitSumPaise: globalDebits,
          globalCreditSumPaise: globalCredits,
          balanced,
          report: {
            accountsChecked: accounts.length,
            mismatchesFound: mismatches.length,
            mismatches,
          } as unknown as Prisma.InputJsonValue,
        },
      });

      await this.audit.record(
        {
          actorUserId: null,
          actorRole: 'system',
          action: 'reconciliation.completed',
          entityType: 'reconciliation_run',
          entityId: savedRun.id,
          payload: {
            accountsChecked: accounts.length,
            mismatchesFound: mismatches.length,
            balanced,
          },
        },
        tx,
      );

      return savedRun;
    });

    this.metrics?.recordReconciliationMismatches(mismatches.length);

    for (const mismatch of mismatches) {
      if (mismatch.userId) {
        await this.realtime.publishToUser(mismatch.userId, 'alert.raised', {
          reasonCode: 'RECONCILIATION_MISMATCH',
          accountId: mismatch.accountId,
        });
      }
    }

    return {
      runId: run.id,
      checkedAt: run.createdAt.toISOString(),
      accountsChecked: run.accountsChecked,
      mismatchesFound: run.mismatchesFound,
      globalDebitSumPaise: run.globalDebitSumPaise.toString(),
      globalCreditSumPaise: run.globalCreditSumPaise.toString(),
      balanced: run.balanced,
      mismatches,
    };
  }

  async listRuns(limit = 20) {
    const runs = await this.prisma.reconciliationRun.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return {
      items: runs.map((r) => ({
        runId: r.id,
        checkedAt: r.createdAt.toISOString(),
        accountsChecked: r.accountsChecked,
        mismatchesFound: r.mismatchesFound,
        globalDebitSumPaise: r.globalDebitSumPaise.toString(),
        globalCreditSumPaise: r.globalCreditSumPaise.toString(),
        balanced: r.balanced,
        report: r.report,
      })),
    };
  }
}
