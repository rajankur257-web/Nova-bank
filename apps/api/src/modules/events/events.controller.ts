import { Controller, MessageEvent, Sse } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Observable } from 'rxjs';
import type { AccessTokenPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RealtimeService } from './realtime.service';

@ApiTags('Realtime Events')
@ApiBearerAuth()
@Controller('events')
export class EventsController {
  constructor(private readonly realtimeService: RealtimeService) {}

  @Sse('stream')
  @ApiOperation({ summary: 'Subscribe to per-user realtime SSE events' })
  stream(@CurrentUser() user: AccessTokenPayload): Observable<MessageEvent> {
    return this.realtimeService.subscribeUserStream(user.sub);
  }
}
