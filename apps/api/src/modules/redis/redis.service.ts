import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import {
  closeSharedRedisClient,
  getSharedRedisClient,
  isRedisHealthy,
  safeRedis,
} from '../../redis/redis.provider';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAfterSeconds: number;
}

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client: Redis;
  private readonly memoryRateLimits = new Map<string, { count: number; expiresAt: number }>();

  constructor(configService: ConfigService) {
    const redisUrl = configService.getOrThrow<string>('REDIS_URL');
    this.client = getSharedRedisClient(redisUrl);
  }

  getClient(): Redis {
    return this.client;
  }

  isHealthy(): boolean {
    return isRedisHealthy();
  }

  async ping(): Promise<string> {
    return this.client.ping();
  }

  async consumeRateLimit(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<RateLimitResult> {
    return safeRedis(
      async () => {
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
      },
      () => this.consumeInMemoryRateLimit(key, limit, windowSeconds),
      'rate-limit',
    );
  }

  private consumeInMemoryRateLimit(
    key: string,
    limit: number,
    windowSeconds: number,
  ): RateLimitResult {
    const now = Date.now();
    // Periodically prune expired entries
    if (this.memoryRateLimits.size > 500) {
      for (const [k, entry] of this.memoryRateLimits.entries()) {
        if (entry.expiresAt <= now) {
          this.memoryRateLimits.delete(k);
        }
      }
    }

    const existing = this.memoryRateLimits.get(key);
    if (!existing || existing.expiresAt <= now) {
      const expiresAt = now + windowSeconds * 1000;
      this.memoryRateLimits.set(key, { count: 1, expiresAt });
      return {
        allowed: 1 <= limit,
        remaining: Math.max(limit - 1, 0),
        resetAfterSeconds: windowSeconds,
      };
    }

    existing.count += 1;
    const resetAfterSeconds = Math.max(Math.ceil((existing.expiresAt - now) / 1000), 1);
    return {
      allowed: existing.count <= limit,
      remaining: Math.max(limit - existing.count, 0),
      resetAfterSeconds,
    };
  }

  async onModuleDestroy(): Promise<void> {
    await closeSharedRedisClient();
  }
}
