import { Logger } from '@nestjs/common';
import type { ConnectionOptions } from 'bullmq';
import Redis, { type RedisOptions } from 'ioredis';

const logger = new Logger('RedisProvider');

const SAFE_REDIS_TIMEOUT_MS = 500;
const WARN_THROTTLE_MS = 30_000;

let sharedClient: Redis | null = null;
let lastWarnAt = 0;

function parseValidatedRedisUrl(rawUrl?: string): URL {
  const url = (rawUrl ?? process.env.REDIS_URL ?? '').trim();
  if (!url) {
    throw new Error('REDIS_URL environment variable is required');
  }
  return new URL(url);
}

function buildBaseOptions(parsed: URL): RedisOptions {
  const useTls = parsed.protocol === 'rediss:' || parsed.hostname.includes('.upstash.io');
  return {
    enableReadyCheck: true,
    connectTimeout: 5_000,
    keepAlive: 30_000,
    retryStrategy: (times: number) => Math.min(times * 200, 5_000),
    ...(useTls ? { tls: {} } : {}),
  };
}

/**
 * Returns BullMQ-compatible connection options (requires maxRetriesPerRequest: null).
 */
export function getBullMqConnectionOptions(rawUrl?: string): ConnectionOptions {
  const parsed = parseValidatedRedisUrl(rawUrl);
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    maxRetriesPerRequest: null,
    ...buildBaseOptions(parsed),
  } as ConnectionOptions;
}

/**
 * Returns the singleton general-purpose ioredis client (maxRetriesPerRequest: 2).
 */
export function getSharedRedisClient(rawUrl?: string): Redis {
  if (sharedClient) {
    return sharedClient;
  }

  const parsed = parseValidatedRedisUrl(rawUrl);
  const client = new Redis(parsed.toString(), {
    maxRetriesPerRequest: 2,
    lazyConnect: false,
    ...buildBaseOptions(parsed),
  });

  client.on('error', (err) => {
    logThrottledRedisWarning(`Redis client error: ${err.message}`);
  });

  sharedClient = client;
  return client;
}

export function isRedisHealthy(): boolean {
  return sharedClient?.status === 'ready';
}

export async function closeSharedRedisClient(): Promise<void> {
  if (!sharedClient) return;
  const client = sharedClient;
  sharedClient = null;
  if (client.status !== 'ready') {
    client.disconnect();
    return;
  }
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

export function logThrottledRedisWarning(message: string): void {
  const now = Date.now();
  if (now - lastWarnAt >= WARN_THROTTLE_MS) {
    lastWarnAt = now;
    logger.warn(message);
  }
}

/**
 * Runs a Redis operation with a 500ms timeout and fail-open fallback.
 * Never throws; logs at most once per 30s.
 */
export async function safeRedis<T>(
  fn: () => Promise<T>,
  fallback: T | (() => Promise<T> | T),
  context = 'redis',
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`${context} timed out after ${SAFE_REDIS_TIMEOUT_MS}ms`));
      }, SAFE_REDIS_TIMEOUT_MS);
    });

    return await Promise.race([fn(), timeoutPromise]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown error';
    logThrottledRedisWarning(`safeRedis fallback (${context}): ${msg}`);
    return typeof fallback === 'function' ? (fallback as () => Promise<T> | T)() : fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
