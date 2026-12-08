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
    const withTimeout = <T>(promise: Promise<T>, ms = 3000): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((_resolve, reject) =>
          setTimeout(() => reject(new Error('Healthcheck timeout')), ms),
        ),
      ]);

    let dbUp: boolean;
    let redisUp: boolean;
    try {
      await withTimeout(this.prisma.$queryRaw`SELECT 1`);
      dbUp = true;
    } catch {
      dbUp = false;
    }

    try {
      const pong = await withTimeout(this.redis.ping());
      redisUp = pong === 'PONG';
    } catch {
      redisUp = false;
    }

    if (!dbUp) {
      throw new ServiceUnavailableException({
        status: 'degraded',
        checks: {
          database: 'down',
          redis: redisUp ? 'up' : 'degraded',
        },
      });
    }

    return {
      status: redisUp ? 'ready' : 'degraded',
      checks: {
        database: 'up',
        redis: redisUp ? 'up' : 'degraded',
      },
      timestamp: new Date().toISOString(),
    };
  }
}
