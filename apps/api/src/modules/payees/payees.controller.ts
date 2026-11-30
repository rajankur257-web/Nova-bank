import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CreatePayeeDto } from './dto/payees.dto';
import { PayeesService } from './payees.service';

@ApiTags('Payees')
@ApiBearerAuth()
@Controller('payees')
export class PayeesController {
  constructor(private readonly payeesService: PayeesService) {}

  @Get()
  @ApiOperation({ summary: 'List payees for authenticated user' })
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.payeesService.listForUser(user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Add a payee with cooling-off period' })
  create(@CurrentUser() user: AccessTokenPayload, @Body() dto: CreatePayeeDto) {
    return this.payeesService.create(user.sub, user.role, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an owned payee' })
  remove(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.payeesService.remove(user.sub, user.role, id);
  }
}
