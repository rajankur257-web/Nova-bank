import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  @Get('live')
  @ApiOperation({ summary: 'Liveness probe' })
  @ApiResponse({ status: 200, description: 'Service process is alive' })
  live() {
    return {
      status: 'ok',
      service: 'novabank-api',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe' })
  @ApiResponse({ status: 200, description: 'Service is ready to accept traffic' })
  ready() {
    return {
      status: 'ready',
      checks: {
        database: 'pending_m1',
        redis: 'pending_m2',
      },
      timestamp: new Date().toISOString(),
    };
  }
}
