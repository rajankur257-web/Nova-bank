import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAfterSeconds: number;
}

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;

  constructor(configService: ConfigService) {
    const redisUrl = configService.getOrThrow<string>('REDIS_URL');
    const useTls = redisUrl.startsWith('rediss://') || redisUrl.includes('.upstash.io');

    this.client = new Redis(redisUrl, {
      ...(useTls ? { tls: {} } : {}),
      keepAlive: 30_000,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      connectTimeout: 10_000,
      lazyConnect: false,
      retryStrategy: (times) => Math.min(times * 250, 5_000),
    });

    this.client.on('error', (err) => {
      this.logger.warn(`Redis client error: ${err.message}`);
    });
  }

  getClient(): Redis {
    return this.client;
  }

  async ping(): Promise<string> {
    return this.client.ping();
  }

  async consumeRateLimit(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<RateLimitResult> {
    const lua = `
      local current = redis.call("INCR", KEYS[1])
      if tonumber(current) == 1 then
        redis.call("EXPIRE", KEYS[1], ARGV[1])
      end
      local ttl = redis.call("TTL", KEYS[1])
      return {current, ttl}
    `;
    const result = (await this.client.eval(lua, 1, key, windowSeconds)) as [number, number];
    const current = Number(result[0] ?? 1);
    const ttl = Math.max(Number(result[1] ?? windowSeconds), 1);

    return {
      allowed: current <= limit,
      remaining: Math.max(limit - current, 0),
      resetAfterSeconds: ttl,
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }
}
