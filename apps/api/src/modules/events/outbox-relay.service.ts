import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';

export const DOMAIN_EVENTS_QUEUE = 'domain-events';

export interface DomainEventJobData {
  outboxEventId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

interface PendingOutboxRow {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
  private pollTimer: NodeJS.Timeout | null = null;
  private emptyPolls = 0;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(DOMAIN_EVENTS_QUEUE) private readonly queue: Queue<DomainEventJobData>,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV !== 'test' && process.env.DISABLE_BULLMQ_WORKERS !== 'true') {
      this.scheduleNextPoll(5_000);
    }
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private scheduleNextPoll(delayMs: number): void {
    if (this.stopped) return;
    this.pollTimer = setTimeout(() => {
      void this.pollTick();
    }, delayMs);
  }

  private async pollTick(): Promise<void> {
    try {
      const relayed = await this.relayPendingBatch(50);
      if (relayed > 0) {
        this.emptyPolls = 0;
      } else {
        this.emptyPolls += 1;
      }
    } catch {
      this.emptyPolls += 1;
    }
    const nextDelay = this.emptyPolls >= 10 ? 15_000 : 5_000;
    this.scheduleNextPoll(nextDelay);
  }

  async relayPendingBatch(batchSize = 50): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const pending = await tx.$queryRaw<PendingOutboxRow[]>`
        SELECT "id", "event_type", "aggregate_type", "aggregate_id", "payload"
        FROM "outbox_events"
        WHERE "status" = 'pending'::"OutboxStatus"
        ORDER BY "created_at" ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      `;

      if (pending.length === 0) {
        return 0;
      }

      await this.queue.addBulk(
        pending.map((event) => ({
          name: event.event_type,
          data: {
            outboxEventId: event.id,
            eventType: event.event_type,
            aggregateType: event.aggregate_type,
            aggregateId: event.aggregate_id,
            payload: event.payload,
          },
          opts: {
            jobId: `outbox_${event.id}`,
            attempts: 3,
            backoff: {
              type: 'exponential',
              delay: 2_000,
            },
          },
        })),
      );

      await tx.outboxEvent.updateMany({
        where: { id: { in: pending.map((e) => e.id) } },
        data: {
          status: 'published',
          publishedAt: new Date(),
          attempts: { increment: 1 },
        },
      });

      return pending.length;
    });
  }
}
