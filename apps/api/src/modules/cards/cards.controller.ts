import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CardsService } from './cards.service';
import { AuthorizeCardChargeDto, CreateCardDto, UpdateCardLimitsDto } from './dto/cards.dto';

@ApiTags('Cards')
@ApiBearerAuth()
@Controller('cards')
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  @Get()
  @ApiOperation({ summary: 'List virtual cards for authenticated user' })
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.cardsService.listForUser(user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Issue a virtual test-BIN card (stores token and last4 only)' })
  create(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateCardDto) {
    return this.cardsService.issueCard(user.sub, user.role, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/freeze')
  @ApiOperation({ summary: 'Freeze a virtual card' })
  freeze(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.cardsService.freeze(user.sub, user.role, id);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/unfreeze')
  @ApiOperation({ summary: 'Unfreeze a virtual card' })
  unfreeze(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.cardsService.unfreeze(user.sub, user.role, id);
  }

  @Patch(':id/limits')
  @ApiOperation({ summary: 'Update daily and per-transaction card spend limits' })
  updateLimits(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCardLimitsDto,
  ) {
    return this.cardsService.updateLimits(user.sub, user.role, id, dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/authorize')
  @ApiOperation({ summary: 'Simulate a virtual card authorization against status and limits' })
  authorize(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AuthorizeCardChargeDto,
  ) {
    return this.cardsService.authorizeCharge(user.sub, user.role, id, dto);
  }
}
