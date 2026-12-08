import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { DOMAIN_EVENTS_QUEUE, type DomainEventJobData } from './outbox-relay.service';
import { RealtimeService } from './realtime.service';

@Processor(DOMAIN_EVENTS_QUEUE, {
  autorun: process.env.DISABLE_BULLMQ_WORKERS !== 'true',
  concurrency: 2,
  drainDelay: 30,
  stalledInterval: 120_000,
  lockDuration: 60_000,
  maxStalledCount: 1,
})
export class DomainEventsProcessor extends WorkerHost {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {
    super();
  }

  async process(job: Job<DomainEventJobData>): Promise<void> {
    const { outboxEventId, eventType, payload } = job.data;

    const realtimeFanout: Array<{
      userId: string;
      event: 'balance.updated' | 'transfer.completed' | 'alert.raised';
      data: Record<string, unknown>;
    }> = [];

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.$executeRaw`
        INSERT INTO "processed_events" ("id", "event_id", "consumer")
        VALUES (gen_random_uuid(), ${outboxEventId}::uuid, 'domain_events_fanout')
        ON CONFLICT ("event_id", "consumer") DO NOTHING
      `;

      if (claimed === 0) {
        return;
      }

      if (eventType === 'transfer.completed') {
        const fromUserId = typeof payload.fromUserId === 'string' ? payload.fromUserId : null;
        const toUserId = typeof payload.toUserId === 'string' ? payload.toUserId : null;
        const amountPaise = String(payload.amountPaise ?? '0');

        if (fromUserId) {
          await this.notifications.deliverForEvent(
            {
              userId: fromUserId,
              sourceEventId: outboxEventId,
              eventType,
              title: 'Transfer sent',
              body: `Transfer of ${amountPaise} paise completed.`,
            },
            tx,
          );
          realtimeFanout.push(
            { userId: fromUserId, event: 'balance.updated', data: payload },
            { userId: fromUserId, event: 'transfer.completed', data: payload },
          );
        }

        if (toUserId && toUserId !== fromUserId) {
          await this.notifications.deliverForEvent(
            {
              userId: toUserId,
              sourceEventId: outboxEventId,
              eventType,
              title: 'Funds received',
              body: `You received ${amountPaise} paise.`,
            },
            tx,
          );
          realtimeFanout.push(
            { userId: toUserId, event: 'balance.updated', data: payload },
            { userId: toUserId, event: 'transfer.completed', data: payload },
          );
        }
      } else if (eventType === 'transfer.held' || eventType === 'transfer.blocked') {
        const userId = typeof payload.userId === 'string' ? payload.userId : null;
        if (userId) {
          await this.notifications.deliverForEvent(
            {
              userId,
              sourceEventId: outboxEventId,
              eventType,
              title:
                eventType === 'transfer.held'
                  ? 'Transfer held for review'
                  : 'Transfer blocked by security policy',
              body: `Transfer ${String(payload.transferId ?? '')} status updated (${eventType}).`,
            },
            tx,
          );
          realtimeFanout.push({ userId, event: 'alert.raised', data: payload });
        }
      } else if (
        eventType === 'login.new_device' ||
        eventType === 'card.frozen' ||
        eventType === 'statement.ready' ||
        eventType === 'scheduled_payment.failed' ||
        eventType === 'scheduled_payment.exhausted'
      ) {
        const userId = typeof payload.userId === 'string' ? payload.userId : null;
        if (userId) {
          await this.notifications.deliverForEvent(
            {
              userId,
              sourceEventId: outboxEventId,
              eventType,
              title: `NovaBank alert: ${eventType}`,
              body: `Event ${eventType} recorded for your account.`,
            },
            tx,
          );
          if (eventType !== 'statement.ready') {
            realtimeFanout.push({ userId, event: 'alert.raised', data: payload });
          }
        }
      }
    });

    for (const msg of realtimeFanout) {
      await this.realtime.publishToUser(msg.userId, msg.event, msg.data);
    }
  }
}
