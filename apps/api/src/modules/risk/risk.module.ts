import { Module } from '@nestjs/common';
import { RiskAdminController } from './risk-admin.controller';
import { RiskService } from './risk.service';

@Module({
  controllers: [RiskAdminController],
  providers: [RiskService],
  exports: [RiskService],
})
export class RiskModule {}
