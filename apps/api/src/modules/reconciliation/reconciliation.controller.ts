import { Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { ReconciliationService } from './reconciliation.service';

@ApiTags('Admin Reconciliation')
@ApiBearerAuth()
@Roles('admin', 'compliance')
@Controller('admin/reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliationService: ReconciliationService) {}

  @Get()
  @ApiOperation({ summary: 'List recent ledger reconciliation reports' })
  list() {
    return this.reconciliationService.listRuns();
  }

  @HttpCode(HttpStatus.OK)
  @Post('run')
  @ApiOperation({ summary: 'Run full ledger-to-balance reconciliation immediately' })
  run() {
    return this.reconciliationService.runReconciliation();
  }
}
