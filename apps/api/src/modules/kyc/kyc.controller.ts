import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { RejectKycDto, SubmitKycDto } from './dto/kyc.dto';
import { KycService } from './kyc.service';

@ApiTags('KYC')
@ApiBearerAuth()
@Controller()
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Post('kyc/submit')
  @ApiOperation({ summary: 'Submit simulated KYC identity details' })
  submit(@CurrentUser() user: AccessTokenPayload, @Body() dto: SubmitKycDto) {
    return this.kycService.submit(user.sub, user.role, dto);
  }

  @Get('kyc/status')
  @ApiOperation({ summary: 'Get authenticated user KYC status' })
  status(@CurrentUser() user: AccessTokenPayload) {
    return this.kycService.getStatus(user.sub);
  }

  @Roles('admin', 'compliance')
  @Get('admin/kyc')
  @ApiOperation({ summary: 'List pending KYC submissions (admin/compliance only)' })
  listPending() {
    return this.kycService.listPending();
  }

  @Roles('admin', 'compliance')
  @HttpCode(HttpStatus.OK)
  @Post('admin/kyc/:id/approve')
  @ApiOperation({ summary: 'Approve a pending KYC submission (admin/compliance only)' })
  approve(@CurrentUser() admin: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.kycService.approve(admin, id);
  }

  @Roles('admin', 'compliance')
  @HttpCode(HttpStatus.OK)
  @Post('admin/kyc/:id/reject')
  @ApiOperation({ summary: 'Reject a pending KYC submission (admin/compliance only)' })
  reject(
    @CurrentUser() admin: AccessTokenPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectKycDto,
  ) {
    return this.kycService.reject(admin, id, dto);
  }
}
