import { Injectable, Logger, MessageEvent, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { RealtimeEventType } from '@novabank/shared';
import type Redis from 'ioredis';
import { Observable, Subject } from 'rxjs';
import { logThrottledRedisWarning, safeRedis } from '../../redis/redis.provider';
import { RedisService } from '../redis/redis.service';

@Injectable()
export class RealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private subscriber: Redis | null = null;
  private readonly rooms = new Map<string, Set<Subject<MessageEvent>>>();

  constructor(private readonly redis: RedisService) {}

  onModuleInit(): void {
    void this.initSubscriber();
  }

  private async initSubscriber(): Promise<void> {
    try {
      this.subscriber = this.redis.getClient().duplicate();
      this.subscriber.on('error', (err) => {
        logThrottledRedisWarning(`Redis subscriber error: ${err.message}`);
      });
      await this.subscriber.psubscribe('realtime:user:*');
      this.subscriber.on('pmessage', (_pattern, channel, rawMessage) => {
        const userId = channel.replace('realtime:user:', '');
        const listeners = this.rooms.get(userId);
        if (!listeners || listeners.size === 0) return;

        try {
          const parsed = JSON.parse(rawMessage) as {
            type: string;
            data: Record<string, unknown>;
            timestamp: string;
          };
          for (const subject of listeners) {
            subject.next({
              type: parsed.type,
              data: parsed,
            });
          }
        } catch {
          // Ignore malformed pubsub messages
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Realtime Redis subscriber init failed: ${msg}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    for (const listeners of this.rooms.values()) {
      for (const subject of listeners) {
        subject.complete();
      }
    }
    this.rooms.clear();
    if (this.subscriber) {
      if (this.subscriber.status !== 'ready') {
        this.subscriber.disconnect();
      } else {
        try {
          await this.subscriber.quit();
        } catch {
          this.subscriber.disconnect();
        }
      }
      this.subscriber = null;
    }
  }

  async publishToUser(
    userId: string,
    eventType: RealtimeEventType,
    data: Record<string, unknown>,
  ): Promise<void> {
    const payload = JSON.stringify({
      type: eventType,
      data,
      timestamp: new Date().toISOString(),
    });
    await safeRedis(
      () => this.redis.getClient().publish(`realtime:user:${userId}`, payload),
      0,
      'realtime-publish',
    );
  }

  subscribeUserStream(userId: string): Observable<MessageEvent> {
    return new Observable<MessageEvent>((observer) => {
      const subject = new Subject<MessageEvent>();
      let room = this.rooms.get(userId);
      if (!room) {
        room = new Set();
        this.rooms.set(userId, room);
      }
      room.add(subject);

      const subscription = subject.subscribe(observer);

      // Emit initial connected heartbeat event
      observer.next({
        type: 'connected',
        data: { userId, connectedAt: new Date().toISOString() },
      });

      return () => {
        subscription.unsubscribe();
        const currentRoom = this.rooms.get(userId);
        if (currentRoom) {
          currentRoom.delete(subject);
          if (currentRoom.size === 0) {
            this.rooms.delete(userId);
          }
        }
        subject.complete();
      };
    });
  }
}
