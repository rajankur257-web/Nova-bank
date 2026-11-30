import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { DomainEventsProcessor } from './domain-events.processor';
import { EventsController } from './events.controller';
import { DOMAIN_EVENTS_QUEUE, OutboxRelayService } from './outbox-relay.service';
import { RealtimeService } from './realtime.service';

@Module({
  imports: [NotificationsModule, BullModule.registerQueue({ name: DOMAIN_EVENTS_QUEUE })],
  controllers: [EventsController],
  providers: [OutboxRelayService, DomainEventsProcessor, RealtimeService],
  exports: [OutboxRelayService, RealtimeService],
})
export class EventsModule {}
