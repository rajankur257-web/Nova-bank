import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { AuthModule } from '../auth/auth.module';
import { TransfersModule } from '../transfers/transfers.module';
import { ScheduledPaymentsController } from './scheduled-payments.controller';
import { ScheduledPaymentsProcessor } from './scheduled-payments.processor';
import { SCHEDULED_PAYMENTS_QUEUE, ScheduledPaymentsService } from './scheduled-payments.service';

@Module({
  imports: [
    AuthModule,
    AccountsModule,
    TransfersModule,
    BullModule.registerQueue({ name: SCHEDULED_PAYMENTS_QUEUE }),
  ],
  controllers: [ScheduledPaymentsController],
  providers: [ScheduledPaymentsService, ScheduledPaymentsProcessor],
  exports: [ScheduledPaymentsService],
})
export class ScheduledPaymentsModule {}
