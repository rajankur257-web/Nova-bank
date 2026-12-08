import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import type { RedisService } from '../redis/redis.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns liveness and readiness payloads', async () => {
    const prismaMock = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const redisMock = {
      ping: vi.fn().mockResolvedValue('PONG'),
    } as unknown as RedisService;

    const controller = new HealthController(prismaMock, redisMock);
    expect(controller.live().status).toBe('ok');
    const ready = await controller.ready();
    expect(ready.status).toBe('ready');
    expect(ready.checks.database).toBe('up');
    expect(ready.checks.redis).toBe('up');
  });

  it('returns 200 degraded when Postgres is up and Redis is down', async () => {
    const prismaMock = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const redisMock = {
      ping: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    } as unknown as RedisService;

    const controller = new HealthController(prismaMock, redisMock);
    const ready = await controller.ready();
    expect(ready.status).toBe('degraded');
    expect(ready.checks.database).toBe('up');
    expect(ready.checks.redis).toBe('degraded');
  });
});
