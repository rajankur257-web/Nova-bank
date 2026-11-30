import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CreateScheduledPaymentDto } from './dto/scheduled-payments.dto';
import { ScheduledPaymentsService } from './scheduled-payments.service';

@ApiTags('Scheduled Payments')
@ApiBearerAuth()
@Controller('scheduled-payments')
export class ScheduledPaymentsController {
  constructor(private readonly scheduledPaymentsService: ScheduledPaymentsService) {}

  @Get()
  @ApiOperation({ summary: 'List scheduled and recurring payments' })
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.scheduledPaymentsService.listForUser(user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Create a scheduled or recurring payment' })
  create(
    @CurrentUser() user: AccessTokenPayload,
    @Headers('x-step-up-token') stepUpToken: string | undefined,
    @Body() dto: CreateScheduledPaymentDto,
  ) {
    return this.scheduledPaymentsService.create(user, dto, stepUpToken);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Cancel an owned scheduled payment' })
  cancel(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.scheduledPaymentsService.cancel(user.sub, user.role, id);
  }
}
