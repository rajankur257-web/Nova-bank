import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ERROR_CODES } from '@novabank/shared';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface SentEmailRecord {
  to: string;
  subject: string;
  body: string;
  sourceEventId?: string;
  sentAt: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly devEmailOutbox: SentEmailRecord[] = [];

  constructor(private readonly prisma: PrismaService) {}

  getDevEmailOutbox(): SentEmailRecord[] {
    return this.devEmailOutbox;
  }

  async deliverForEvent(
    input: {
      userId: string;
      sourceEventId: string;
      eventType: string;
      title: string;
      body: string;
      sendEmail?: boolean;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;

    await db.$executeRaw`
      INSERT INTO "notifications" ("id", "user_id", "source_event_id", "channel", "event_type", "title", "body")
      VALUES (
        gen_random_uuid(),
        ${input.userId}::uuid,
        ${input.sourceEventId}::uuid,
        'in_app'::"NotificationChannel",
        ${input.eventType},
        ${input.title},
        ${input.body}
      )
      ON CONFLICT ("user_id", "source_event_id", "channel") DO NOTHING
    `;

    if (input.sendEmail !== false) {
      const insertedEmailCount = await db.$executeRaw`
        INSERT INTO "notifications" ("id", "user_id", "source_event_id", "channel", "event_type", "title", "body")
        VALUES (
          gen_random_uuid(),
          ${input.userId}::uuid,
          ${input.sourceEventId}::uuid,
          'email'::"NotificationChannel",
          ${input.eventType},
          ${input.title},
          ${input.body}
        )
        ON CONFLICT ("user_id", "source_event_id", "channel") DO NOTHING
      `;

      if (insertedEmailCount > 0) {
        const user = await db.user.findUnique({
          where: { id: input.userId },
          select: { email: true },
        });
        if (user) {
          const record: SentEmailRecord = {
            to: user.email,
            subject: input.title,
            body: input.body,
            sourceEventId: input.sourceEventId,
            sentAt: new Date().toISOString(),
          };
          this.devEmailOutbox.push(record);
          this.logger.log(`[DevEmailTransport] to=${user.email} subject="${input.title}"`);
        }
      }
    }
  }

  async listForUser(userId: string) {
    const items = await this.prisma.notification.findMany({
      where: { userId, channel: 'in_app' },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return {
      items: items.map((n) => ({
        id: n.id,
        eventType: n.eventType,
        title: n.title,
        body: n.body,
        readAt: n.readAt?.toISOString() ?? null,
        createdAt: n.createdAt.toISOString(),
      })),
    };
  }

  async markRead(userId: string, notificationId: string) {
    const existing = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!existing) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'Notification not found',
        HttpStatus.NOT_FOUND,
      );
    }
    if (existing.userId !== userId) {
      throw new DomainException(
        ERROR_CODES.FORBIDDEN,
        'You do not have access to this notification',
        HttpStatus.FORBIDDEN,
      );
    }

    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { readAt: existing.readAt ?? new Date() },
    });

    return {
      id: updated.id,
      readAt: updated.readAt?.toISOString() ?? null,
    };
  }
}
