import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RiskService } from './risk.service';

export enum AlertResolutionDecision {
  approve = 'approve',
  reject = 'reject',
}

export class ResolveAlertDto {
  @IsEnum(AlertResolutionDecision)
  decision: AlertResolutionDecision;

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  note: string;
}

export class ListAlertsQueryDto {
  @IsOptional()
  @IsEnum(['open', 'resolved', 'dismissed'])
  status?: 'open' | 'resolved' | 'dismissed';
}

@ApiTags('Admin Risk & Alerts')
@ApiBearerAuth()
@Roles('admin', 'compliance')
@Controller('admin/alerts')
export class RiskAdminController {
  constructor(private readonly riskService: RiskService) {}

  @Get()
  @ApiOperation({ summary: 'List risk and compliance alerts (admin/compliance only)' })
  list(@Query() query: ListAlertsQueryDto) {
    return this.riskService.listAlerts(query.status);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/resolve')
  @ApiOperation({ summary: 'Approve or reject a held transfer alert' })
  resolve(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveAlertDto,
  ) {
    return this.riskService.resolveAlert(id, admin, dto.decision, dto.note);
  }
}
