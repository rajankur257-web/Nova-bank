import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { StatementsController } from './statements.controller';
import { StatementsProcessor } from './statements.processor';
import { STATEMENTS_QUEUE, StatementsService } from './statements.service';

@Module({
  imports: [AccountsModule, BullModule.registerQueue({ name: STATEMENTS_QUEUE })],
  controllers: [StatementsController],
  providers: [StatementsService, StatementsProcessor],
  exports: [StatementsService],
})
export class StatementsModule {}
