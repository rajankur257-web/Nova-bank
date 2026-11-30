import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { StatementsService } from './statements.service';

@ApiTags('Statements')
@ApiBearerAuth()
@Controller('accounts/:id/statements')
export class StatementsController {
  constructor(private readonly statementsService: StatementsService) {}

  @HttpCode(HttpStatus.ACCEPTED)
  @Post(':yyyyMm/generate')
  @ApiOperation({ summary: 'Enqueue monthly PDF statement generation job' })
  enqueue(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) accountId: string,
    @Param('yyyyMm') yyyyMm: string,
  ) {
    return this.statementsService.enqueueGeneration(user.sub, accountId, yyyyMm);
  }

  @Get(':yyyyMm')
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Download monthly PDF statement for an owned account' })
  async download(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) accountId: string,
    @Param('yyyyMm') yyyyMm: string,
    @Res() res: Response,
  ) {
    const stmt = await this.statementsService.getOrGenerateStatement(user.sub, accountId, yyyyMm);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${stmt.fileName}"`);
    res.status(HttpStatus.OK).send(stmt.pdfBytes);
  }
}
