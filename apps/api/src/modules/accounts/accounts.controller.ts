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
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AccountsService } from './accounts.service';
import { CreateAccountDto, ListTransactionsQueryDto } from './dto/accounts.dto';

@ApiTags('Accounts')
@ApiBearerAuth()
@Controller('accounts')
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get()
  @ApiOperation({ summary: 'List accounts owned by the authenticated user' })
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.accountsService.listForUser(user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Open a new savings or current account' })
  @ApiResponse({ status: 201, description: 'Account opened' })
  open(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreateAccountDto) {
    return this.accountsService.openAccount(user.sub, user.role, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get details for an owned account' })
  getById(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.accountsService.getOwnedAccount(user.sub, id);
  }

  @Get(':id/transactions')
  @ApiOperation({ summary: 'Get ledger transactions for an owned account' })
  getTransactions(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListTransactionsQueryDto,
  ) {
    return this.accountsService.getOwnedTransactions(user.sub, id, query.limit ?? 20, query);
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close an owned zero-balance account' })
  close(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.accountsService.closeOwnedAccount(user.sub, user.role, id);
  }
}
