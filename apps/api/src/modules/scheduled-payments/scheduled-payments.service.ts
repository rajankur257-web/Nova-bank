import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ERROR_CODES } from '@novabank/shared';
import type { Queue } from 'bullmq';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { ScheduledPayment } from '../../generated/prisma/client';
import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../audit/audit.service';
import type { AccessTokenPayload, StepUpTokenPayload } from '../auth/auth.types';
import { InsightsService } from '../insights/insights.service';
import { PrismaService } from '../prisma/prisma.service';
import { TransfersService } from '../transfers/transfers.service';
import type { CreateScheduledPaymentDto } from './dto/scheduled-payments.dto';

export const SCHEDULED_PAYMENTS_QUEUE = 'scheduled-payments';

export interface ScheduledPaymentJobData {
  scheduleId: string;
  runDateKey: string;
}

@Injectable()
export class ScheduledPaymentsService implements OnModuleInit, OnModuleDestroy {
  private pollTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly accountsService: AccountsService,
    private readonly transfersService: TransfersService,
    private readonly audit: AuditService,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    @InjectQueue(SCHEDULED_PAYMENTS_QUEUE) private readonly queue: Queue<ScheduledPaymentJobData>,
    @Optional() private readonly insights?: InsightsService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV !== 'test' && process.env.DISABLE_BULLMQ_WORKERS !== 'true') {
      this.pollTimer = setInterval(() => {
        void this.dispatchDueSchedules();
      }, 30_000);
    }
  }

  onModuleDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async listForUser(userId: string) {
    const schedules = await this.prisma.scheduledPayment.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      items: schedules.map((s) => this.serializeSchedule(s)),
    };
  }

  async create(user: AccessTokenPayload, dto: CreateScheduledPaymentDto, stepUpToken?: string) {
    if (dto.fromAccountId === dto.toAccountId) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Source and destination accounts must differ',
        HttpStatus.BAD_REQUEST,
      );
    }

    const fromAccount = await this.accountsService.assertAccountOwnership(
      user.sub,
      dto.fromAccountId,
    );
    if (fromAccount.status !== 'active') {
      throw new DomainException(
        ERROR_CODES.ACCOUNT_FROZEN,
        'Source account is not active',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const toAccount = await this.prisma.account.findUnique({ where: { id: dto.toAccountId } });
    if (!toAccount || toAccount.isSystem) {
      throw new DomainException(
        ERROR_CODES.VALIDATION_FAILED,
        'Invalid destination account',
        HttpStatus.BAD_REQUEST,
      );
    }

    const amountPaise = BigInt(dto.amountPaise);
    const stepUpThreshold = this.configService.getOrThrow<bigint>('STEP_UP_THRESHOLD_PAISE');
    if (amountPaise > stepUpThreshold) {
      if (!stepUpToken) {
        throw new DomainException(
          ERROR_CODES.MFA_REQUIRED,
          'Step-up token required to schedule payments above threshold',
          HttpStatus.FORBIDDEN,
        );
      }
      try {
        const payload = await this.jwtService.verifyAsync<StepUpTokenPayload>(stepUpToken, {
          secret: this.configService.getOrThrow<string>('JWT_SECRET'),
        });
        if (
          payload.tokenType !== 'step_up' ||
          payload.sub !== user.sub ||
          payload.sid !== user.sid
        ) {
          throw new Error('Mismatch');
        }
      } catch {
        throw new DomainException(
          ERROR_CODES.MFA_REQUIRED,
          'Invalid or expired step-up token',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    const nextRunAt = dto.nextRunAt ? new Date(dto.nextRunAt) : new Date();
    const schedule = await this.prisma.$transaction(async (tx) => {
      const created = await tx.scheduledPayment.create({
        data: {
          userId: user.sub,
          fromAccountId: dto.fromAccountId,
          toAccountId: dto.toAccountId,
          amountPaise,
          currency: dto.currency ?? 'INR',
          frequency: dto.frequency,
          nextRunAt,
          status: 'active',
        },
      });

      await this.audit.record(
        {
          actorUserId: user.sub,
          actorRole: user.role,
          action: 'scheduled_payment.created',
          entityType: 'scheduled_payment',
          entityId: created.id,
          payload: {
            fromAccountId: created.fromAccountId,
            toAccountId: created.toAccountId,
            amountPaise: created.amountPaise.toString(),
            frequency: created.frequency,
            nextRunAt: created.nextRunAt.toISOString(),
          },
        },
        tx,
      );

      return created;
    });

    if (nextRunAt <= new Date()) {
      await this.enqueueSchedule(schedule.id, nextRunAt.toISOString().slice(0, 10));
    }

    await this.insights?.invalidateUserCache(user.sub);

    return this.serializeSchedule(schedule);
  }

  async cancel(userId: string, role: string, scheduleId: string) {
    const schedule = await this.prisma.scheduledPayment.findUnique({ where: { id: scheduleId } });
    if (!schedule) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Scheduled payment not found',
        HttpStatus.NOT_FOUND,
      );
    }
    if (schedule.userId !== userId) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'You do not have access to this scheduled payment',
        HttpStatus.FORBIDDEN,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.scheduledPayment.update({
        where: { id: scheduleId },
        data: { status: 'cancelled' },
      });
      await this.audit.record(
        {
          actorUserId: userId,
          actorRole: role,
          action: 'scheduled_payment.cancelled',
          entityType: 'scheduled_payment',
          entityId: scheduleId,
        },
        tx,
      );
      return saved;
    });

    await this.insights?.invalidateUserCache(userId);

    return this.serializeSchedule(updated);
  }

  async dispatchDueSchedules(now = new Date()): Promise<number> {
    const due = await this.prisma.scheduledPayment.findMany({
      where: {
        status: 'active',
        nextRunAt: { lte: now },
      },
      take: 100,
    });

    for (const schedule of due) {
      const runDateKey = schedule.nextRunAt.toISOString().slice(0, 10);
      await this.enqueueSchedule(schedule.id, runDateKey);
    }
    return due.length;
  }

  async enqueueSchedule(scheduleId: string, runDateKey: string) {
    const jobId = `schedule_${scheduleId}_${runDateKey}`;
    return this.queue.add(
      'execute-schedule',
      { scheduleId, runDateKey },
      {
        jobId,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 150,
        },
        removeOnComplete: false,
        removeOnFail: false,
      },
    );
  }

  async executeScheduleJob(scheduleId: string, runDateKey: string): Promise<void> {
    const schedule = await this.prisma.scheduledPayment.findUnique({
      where: { id: scheduleId },
      include: { user: true },
    });

    if (!schedule || schedule.status !== 'active') {
      return;
    }

    const actor: AccessTokenPayload = {
      sub: schedule.userId,
      email: schedule.user.email,
      role: schedule.user.role,
      sid: `schedule_${schedule.id}`,
      tokenType: 'access',
    };

    const idempotencyKey = `schedule:${schedule.id}:${runDateKey}`;

    try {
      await this.transfersService.createTransfer(
        actor,
        idempotencyKey,
        {
          fromAccountId: schedule.fromAccountId,
          toAccountId: schedule.toAccountId,
          amountPaise: schedule.amountPaise.toString(),
          currency: 'INR',
          description: `Scheduled (${schedule.frequency}) transfer`,
        },
        undefined,
        undefined,
        { trustedScheduleExecution: true },
      );

      const now = new Date();
      const nextRunAt = this.computeNextRunAt(schedule.nextRunAt, schedule.frequency);
      await this.prisma.scheduledPayment.update({
        where: { id: schedule.id },
        data: {
          lastRunAt: now,
          failureCount: 0,
          ...(schedule.frequency === 'once' ? { status: 'completed' } : { nextRunAt }),
        },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Scheduled payment failed';
      await this.prisma.$transaction(async (tx) => {
        await tx.scheduledPayment.update({
          where: { id: schedule.id },
          data: { failureCount: { increment: 1 } },
        });
        await tx.outboxEvent.create({
          data: {
            eventType: 'scheduled_payment.failed',
            aggregateType: 'scheduled_payment',
            aggregateId: schedule.id,
            payload: {
              scheduleId: schedule.id,
              userId: schedule.userId,
              runDateKey,
              reason,
            },
          },
        });
      });
      throw error;
    }
  }

  async notifyFinalFailure(scheduleId: string, runDateKey: string, reason: string): Promise<void> {
    const schedule = await this.prisma.scheduledPayment.findUnique({
      where: { id: scheduleId },
      select: { id: true, userId: true, user: { select: { role: true } } },
    });
    if (!schedule) return;

    await this.prisma.$transaction(async (tx) => {
      await tx.outboxEvent.create({
        data: {
          eventType: 'scheduled_payment.exhausted',
          aggregateType: 'scheduled_payment',
          aggregateId: schedule.id,
          payload: {
            scheduleId: schedule.id,
            userId: schedule.userId,
            runDateKey,
            reason,
          },
        },
      });
      await this.audit.record(
        {
          actorUserId: schedule.userId,
          actorRole: schedule.user.role,
          action: 'scheduled_payment.failed_permanently',
          entityType: 'scheduled_payment',
          entityId: schedule.id,
          payload: { runDateKey, reason },
        },
        tx,
      );
    });
  }

  private computeNextRunAt(current: Date, frequency: string): Date {
    const next = new Date(current.getTime());
    if (frequency === 'daily') {
      next.setUTCDate(next.getUTCDate() + 1);
    } else if (frequency === 'weekly') {
      next.setUTCDate(next.getUTCDate() + 7);
    } else if (frequency === 'monthly') {
      next.setUTCMonth(next.getUTCMonth() + 1);
    }
    return next;
  }

  private serializeSchedule(schedule: ScheduledPayment) {
    return {
      id: schedule.id,
      fromAccountId: schedule.fromAccountId,
      toAccountId: schedule.toAccountId,
      amountPaise: schedule.amountPaise.toString(),
      currency: schedule.currency,
      frequency: schedule.frequency,
      nextRunAt: schedule.nextRunAt.toISOString(),
      status: schedule.status,
      lastRunAt: schedule.lastRunAt?.toISOString() ?? null,
      failureCount: schedule.failureCount,
      createdAt: schedule.createdAt.toISOString(),
    };
  }
}
