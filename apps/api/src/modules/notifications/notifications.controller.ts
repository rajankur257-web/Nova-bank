import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'List in-app notifications for authenticated user' })
  list(@CurrentUser() user: AccessTokenPayload) {
    return this.notificationsService.listForUser(user.sub);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/read')
  @ApiOperation({ summary: 'Mark an owned notification as read' })
  markRead(@CurrentUser() user: AccessTokenPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.notificationsService.markRead(user.sub, id);
  }
}
