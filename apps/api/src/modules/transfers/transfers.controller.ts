import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RateLimit } from '../../common/guards/rate-limit.decorator';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateTransferDto, ReverseTransferDto } from './dto/transfers.dto';
import { TransfersService } from './transfers.service';

@ApiTags('Payments')
@ApiBearerAuth()
@Controller()
export class TransfersController {
  constructor(private readonly transfersService: TransfersService) {}

  @RateLimit({ keyPrefix: 'transfers_create', limit: 300, windowSeconds: 60 })
  @Post('transfers')
  @ApiOperation({ summary: 'Execute an idempotent double-entry transfer' })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiHeader({ name: 'X-Step-Up-Token', required: false })
  @ApiResponse({ status: 201, description: 'Transfer completed or replayed' })
  async create(
    @CurrentUser() user: AccessTokenPayload,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Headers('x-step-up-token') stepUpToken: string | undefined,
    @Headers('x-device-fingerprint') deviceFingerprint: string | undefined,
    @Body() dto: CreateTransferDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.transfersService.createTransfer(
      user,
      idempotencyKey,
      dto,
      stepUpToken,
      deviceFingerprint,
    );
    res.status(result.statusCode);
    return result.body;
  }

  @Get('transfers/:id')
  @ApiOperation({ summary: 'Get transfer details and ledger journals' })
  getById(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfersService.getTransfer(user, id);
  }

  @Roles('admin', 'compliance')
  @HttpCode(HttpStatus.OK)
  @Post('admin/transfers/:id/reverse')
  @ApiOperation({ summary: 'Reverse a completed transfer via compensating journal' })
  reverse(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseTransferDto,
  ) {
    return this.transfersService.reverseTransfer(id, admin, dto.reason);
  }
}
