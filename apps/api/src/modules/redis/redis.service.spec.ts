import type { ConfigService } from '@nestjs/config';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { closeSharedRedisClient, safeRedis } from '../../redis/redis.provider';
import { RedisService } from './redis.service';

describe('RedisService & safeRedis resilience', () => {
  afterAll(async () => {
    await closeSharedRedisClient();
  });

  it('safeRedis returns fallback when Redis call throws', async () => {
    const result = await safeRedis(
      async () => {
        throw new Error('ECONNREFUSED');
      },
      'fallback-value',
      'unit-test',
    );
    expect(result).toBe('fallback-value');
  });

  it('falls back to in-memory rate limiter when Redis throws', async () => {
    const configMock = {
      getOrThrow: vi.fn().mockReturnValue('redis://127.0.0.1:6399'),
    } as unknown as ConfigService;

    const service = new RedisService(configMock);
    const client = service.getClient();
    vi.spyOn(client, 'eval').mockRejectedValue(new Error('ERR max requests limit exceeded'));

    const r1 = await service.consumeRateLimit('rl:test:1', 2, 60);
    const r2 = await service.consumeRateLimit('rl:test:1', 2, 60);
    const r3 = await service.consumeRateLimit('rl:test:1', 2, 60);

    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(1);
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);
    expect(r3.allowed).toBe(false);
  });
});
