import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { SpendingQueryDto, UpsertBudgetDto } from './insights.dto';
import { InsightsService } from './insights.service';

@ApiTags('Insights')
@ApiBearerAuth()
@Controller()
export class InsightsController {
  constructor(private readonly insightsService: InsightsService) {}

  @Get('insights/spending')
  @ApiOperation({ summary: 'Get categorized spending summary for a date range' })
  spending(@CurrentUser() user: AccessTokenPayload, @Query() query: SpendingQueryDto) {
    return this.insightsService.getSpendingInsights(user.sub, query);
  }

  @Get('budgets')
  @ApiOperation({ summary: 'List monthly spending budgets with utilization' })
  listBudgets(@CurrentUser() user: AccessTokenPayload) {
    return this.insightsService.listBudgets(user.sub);
  }

  @Put('budgets')
  @ApiOperation({ summary: 'Create or update a category spending budget' })
  upsertBudget(@CurrentUser() user: AccessTokenPayload, @Body() dto: UpsertBudgetDto) {
    return this.insightsService.upsertBudget(user.sub, user.role, dto);
  }
}
