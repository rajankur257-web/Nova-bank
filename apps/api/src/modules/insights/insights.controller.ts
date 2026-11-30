import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import {
  ForecastQueryDto,
  InsightsTransactionsQueryDto,
  OverrideCategoryDto,
  SpendingQueryDto,
  UpsertBudgetDto,
} from './insights.dto';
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

  @Get('insights/transactions')
  @ApiOperation({
    summary: 'List categorized transactions with rule-based and overridden categories',
  })
  transactions(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: InsightsTransactionsQueryDto,
  ) {
    return this.insightsService.listCategorizedTransactions(user.sub, query);
  }

  @Put('insights/transactions/:journalId/category')
  @ApiOperation({ summary: 'Override the spending category for a transaction journal' })
  overrideCategory(
    @CurrentUser() user: AccessTokenPayload,
    @Param('journalId', ParseUUIDPipe) journalId: string,
    @Body() dto: OverrideCategoryDto,
  ) {
    return this.insightsService.overrideTransactionCategory(user.sub, user.role, journalId, dto);
  }

  @Get('insights/forecast')
  @ApiOperation({ summary: 'Get simple cash-flow forecast from recurring scheduled payments' })
  forecast(@CurrentUser() user: AccessTokenPayload, @Query() query: ForecastQueryDto) {
    return this.insightsService.getCashFlowForecast(user.sub, query.days ?? 30);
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
