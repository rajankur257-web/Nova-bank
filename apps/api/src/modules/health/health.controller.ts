import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

@ApiTags('Health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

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
  async ready() {
    let dbUp: boolean;
    let redisUp: boolean;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      dbUp = true;
    } catch {
      dbUp = false;
    }

    try {
      const pong = await this.redis.ping();
      redisUp = pong === 'PONG';
    } catch {
      redisUp = false;
    }

    if (!dbUp || !redisUp) {
      throw new ServiceUnavailableException({
        status: 'degraded',
        checks: {
          database: dbUp ? 'up' : 'down',
          redis: redisUp ? 'up' : 'down',
        },
      });
    }

    return {
      status: 'ready',
      checks: {
        database: 'up',
        redis: 'up',
      },
      timestamp: new Date().toISOString(),
    };
  }
}
