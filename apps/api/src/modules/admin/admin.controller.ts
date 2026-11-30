import {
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
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AdminService } from './admin.service';
import { AuditQueryDto, ListUsersQueryDto } from './dto/admin.dto';

@ApiTags('Admin Back-Office')
@ApiBearerAuth()
@Roles('admin', 'compliance', 'support')
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Admin dashboard statistics' })
  dashboard() {
    return this.adminService.dashboardStats();
  }

  @Get('audit')
  @ApiOperation({ summary: 'Paginated hash-chained audit log (admin/compliance/support)' })
  auditLog(@Query() query: AuditQueryDto) {
    return this.adminService.queryAuditLog({
      actorUserId: query.actorUserId,
      entityType: query.entityType,
      action: query.action,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      page: query.page ? Number(query.page) : 1,
      pageSize: query.pageSize ? Number(query.pageSize) : 50,
    });
  }

  @Get('users')
  @ApiOperation({ summary: 'List users with KYC and account summary' })
  listUsers(@Query() query: ListUsersQueryDto) {
    return this.adminService.listUsers({
      role: query.role,
      kycStatus: query.kycStatus,
      page: query.page ? Number(query.page) : 1,
    });
  }

  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  @Post('users/:id/freeze-accounts')
  @ApiOperation({ summary: 'Freeze all active accounts for a user (admin only)' })
  freezeAccounts(@CurrentUser() actor: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.freezeUserAccounts(id, actor);
  }
}
