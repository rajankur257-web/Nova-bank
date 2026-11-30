import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RiskModule } from '../risk/risk.module';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';

@Module({
  imports: [AuthModule, RiskModule],
  controllers: [TransfersController],
  providers: [TransfersService],
  exports: [TransfersService],
})
export class TransfersModule {}
