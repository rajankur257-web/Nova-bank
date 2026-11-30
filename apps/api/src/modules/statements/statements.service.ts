import { createHash } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES, formatMoney } from '@novabank/shared';
import type { Queue } from 'bullmq';
import PDFDocument from 'pdfkit';
import { DomainException } from '../../common/exceptions/domain.exception';
import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

export const STATEMENTS_QUEUE = 'statements';

export interface StatementJobData {
  accountId: string;
  userId: string;
  month: string;
}

@Injectable()
export class StatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accountsService: AccountsService,
    private readonly audit: AuditService,
    @InjectQueue(STATEMENTS_QUEUE) private readonly queue: Queue<StatementJobData>,
  ) {}

  validateMonth(month: string): void {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Statement month must use YYYY-MM format',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  async enqueueGeneration(userId: string, accountId: string, month: string) {
    this.validateMonth(month);
    await this.accountsService.assertAccountOwnership(userId, accountId);

    const statement = await this.prisma.statement.upsert({
      where: { accountId_month: { accountId, month } },
      update: { status: 'pending' },
      create: {
        accountId,
        userId,
        month,
        status: 'pending',
      },
    });

    await this.queue.add(
      'generate-statement',
      { accountId, userId, month },
      {
        jobId: `stmt_${accountId}_${month}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 200 },
        removeOnComplete: false,
        removeOnFail: false,
      },
    );

    return {
      statementId: statement.id,
      accountId,
      month,
      status: statement.status,
    };
  }

  async generateStatementPdf(accountId: string, month: string) {
    this.validateMonth(month);
    const account = await this.prisma.account.findUniqueOrThrow({
      where: { id: accountId },
      include: { user: { select: { id: true, fullName: true, email: true, role: true } } },
    });

    const [yearStr, monthStr] = month.split('-');
    const year = Number(yearStr);
    const monthIndex = Number(monthStr) - 1;
    const periodStart = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0));
    const periodEnd = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0));

    const entries = await this.prisma.ledgerEntry.findMany({
      where: {
        accountId,
        createdAt: { gte: periodStart, lt: periodEnd },
      },
      include: {
        journal: { select: { reference: true, description: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    const pdfBytes = await this.renderPdfBuffer({
      accountNumber: account.accountNumber,
      accountType: account.type,
      currency: account.currency,
      currentBalancePaise: account.balancePaise,
      ownerName: account.user?.fullName ?? 'Customer',
      ownerEmail: account.user?.email ?? '',
      month,
      entries: entries.map((e) => ({
        date: e.createdAt.toISOString().slice(0, 10),
        reference: e.journal.reference,
        description: e.journal.description,
        direction: e.direction,
        amountPaise: e.amountPaise,
      })),
    });

    const fileName = `novabank-statement-${account.accountNumber}-${month}.pdf`;
    const sha256 = createHash('sha256').update(pdfBytes).digest('hex');

    const statement = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.statement.upsert({
        where: { accountId_month: { accountId, month } },
        update: {
          status: 'ready',
          fileName,
          sha256,
          pdfBytes: new Uint8Array(pdfBytes),
        },
        create: {
          accountId,
          userId: account.userId!,
          month,
          status: 'ready',
          fileName,
          sha256,
          pdfBytes: new Uint8Array(pdfBytes),
        },
      });

      await tx.outboxEvent.create({
        data: {
          eventType: 'statement.ready',
          aggregateType: 'statement',
          aggregateId: saved.id,
          payload: {
            statementId: saved.id,
            accountId,
            userId: account.userId,
            month,
            fileName,
          },
        },
      });

      if (account.user) {
        await this.audit.record(
          {
            actorUserId: account.user.id,
            actorRole: account.user.role,
            action: 'statement.generated',
            entityType: 'statement',
            entityId: saved.id,
            payload: { accountId, month, sha256, entriesCount: entries.length },
          },
          tx,
        );
      }

      return saved;
    });

    return {
      id: statement.id,
      fileName,
      sha256,
      pdfBytes,
    };
  }

  async getOrGenerateStatement(userId: string, accountId: string, month: string) {
    this.validateMonth(month);
    await this.accountsService.assertAccountOwnership(userId, accountId);

    const existing = await this.prisma.statement.findUnique({
      where: { accountId_month: { accountId, month } },
    });
    if (existing && existing.status === 'ready' && existing.pdfBytes && existing.fileName) {
      return {
        id: existing.id,
        fileName: existing.fileName,
        sha256: existing.sha256,
        pdfBytes: Buffer.from(existing.pdfBytes),
      };
    }

    return this.generateStatementPdf(accountId, month);
  }

  private renderPdfBuffer(data: {
    accountNumber: string;
    accountType: string;
    currency: string;
    currentBalancePaise: bigint;
    ownerName: string;
    ownerEmail: string;
    month: string;
    entries: Array<{
      date: string;
      reference: string;
      description: string;
      direction: string;
      amountPaise: bigint;
    }>;
  }): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        margin: 48,
        size: 'A4',
        compress: false,
        info: {
          Title: `NovaBank Monthly Account Statement (${data.month})`,
          Author: 'NovaBank',
          Subject: `Account ${data.accountNumber}`,
        },
      });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(18).text('NovaBank Monthly Account Statement', { align: 'left' });
      doc.moveDown(0.5);
      doc
        .fontSize(10)
        .text(`Statement Period: ${data.month}`)
        .text(`Account Holder: ${data.ownerName} (${data.ownerEmail})`)
        .text(`Account Number: ${data.accountNumber} (${data.accountType.toUpperCase()})`)
        .text(
          `Current Balance: ${formatMoney(data.currentBalancePaise, 'INR')} (${data.currency})`,
        );

      doc.moveDown(1);
      doc.fontSize(12).text('Ledger Entries');
      doc.moveDown(0.4);

      if (data.entries.length === 0) {
        doc.fontSize(10).text('No transactions recorded during this statement period.');
      } else {
        for (const entry of data.entries) {
          const sign = entry.direction === 'credit' ? '+' : '-';
          const formattedAmount = formatMoney(entry.amountPaise, 'INR');
          doc
            .fontSize(9)
            .text(
              `${entry.date} | ${entry.direction.toUpperCase()} | ${sign}${formattedAmount} | ${entry.reference} | ${entry.description}`,
            );
        }
      }

      doc.moveDown(1.5);
      doc
        .fontSize(8)
        .text(
          'Simulated digital banking statement generated by NovaBank. For portfolio/testing only.',
        );
      doc.end();
    });
  }
}
