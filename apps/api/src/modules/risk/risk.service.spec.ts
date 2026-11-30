import { describe, expect, it, vi } from 'vitest';
import { EncryptionService } from '../../common/crypto/encryption.service';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { RedisService } from '../redis/redis.service';
import { RiskService } from './risk.service';
import { DEFAULT_RISK_ENGINE_CONFIG, type RiskEvaluationContext } from './risk.types';

function createRiskServiceMocks(overrides?: {
  payee?: { coolingUntil: Date } | null;
  priorTransfer?: { id: string } | null;
  velocityCount?: number;
  avgCount?: number;
  avgSum?: bigint;
  knownDevice?: { id: string } | null;
  failedAttempts?: string | null;
  recentNearLimitAmounts?: bigint[];
}) {
  const redisClient = {
    incr: vi.fn().mockResolvedValue(overrides?.velocityCount ?? 1),
    expire: vi.fn().mockResolvedValue(1),
    get: vi.fn().mockResolvedValue(overrides?.failedAttempts ?? null),
  };

  const prismaMock = {
    payee: {
      findUnique: vi.fn().mockResolvedValue(overrides?.payee ?? null),
    },
    transfer: {
      findFirst: vi.fn().mockResolvedValue(overrides?.priorTransfer ?? null),
      aggregate: vi.fn().mockResolvedValue({
        _count: { id: overrides?.avgCount ?? 0 },
        _sum: { amountPaise: overrides?.avgSum ?? 0n },
      }),
      findMany: vi
        .fn()
        .mockResolvedValue(
          (overrides?.recentNearLimitAmounts ?? []).map((a) => ({ amountPaise: a })),
        ),
    },
    knownDevice: {
      findUnique: vi
        .fn()
        .mockResolvedValue(
          overrides?.knownDevice !== undefined ? overrides.knownDevice : { id: 'dev-1' },
        ),
    },
  } as unknown as PrismaService;

  const redisMock = {
    getClient: () => redisClient,
  } as unknown as RedisService;

  const encryptionMock = new EncryptionService({
    getOrThrow: () => '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  } as never);

  const auditMock = {
    record: vi.fn(),
  } as unknown as AuditService;

  return new RiskService(prismaMock, redisMock, encryptionMock, auditMock);
}

const BASE_CTX: RiskEvaluationContext = {
  userId: '00000000-0000-4000-8000-000000000001',
  fromAccountId: '00000000-0000-4000-8000-000000000002',
  toAccountId: '00000000-0000-4000-8000-000000000003',
  toAccountNumber: '400010000027',
  amountPaise: 50_000n,
  stepUpThresholdPaise: 1_000_000n,
  dailyLimitPaise: 10_000_000n,
  deviceFingerprint: 'known-device',
  now: new Date('2026-11-30T10:00:00.000Z'), // Normal hours (UTC 10)
};

describe('RiskService rule unit tests', () => {
  it('returns allow with 0 score when no rules fire', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
    });
    const res = await service.evaluateTransfer(BASE_CTX);
    expect(res.decision).toBe('allow');
    expect(res.score).toBe(0);
    expect(res.triggeredReasons).toEqual([]);
  });

  it('triggers NEW_PAYEE_LARGE_AMOUNT when payee is new and amount >= threshold', async () => {
    const service = createRiskServiceMocks({
      payee: null,
      priorTransfer: null,
    });
    const res = await service.evaluateTransfer({
      ...BASE_CTX,
      amountPaise: 600_000n,
    });
    expect(res.triggeredReasons).toContain('NEW_PAYEE_LARGE_AMOUNT');
    expect(res.score).toBeGreaterThanOrEqual(40);
  });

  it('triggers HIGH_VELOCITY when Redis transfer velocity exceeds max', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
      velocityCount: 6,
    });
    const res = await service.evaluateTransfer(BASE_CTX);
    expect(res.triggeredReasons).toContain('HIGH_VELOCITY');
    expect(res.score).toBe(DEFAULT_RISK_ENGINE_CONFIG.rules.HIGH_VELOCITY.weight);
  });

  it('triggers AMOUNT_ABOVE_AVG when amount exceeds 5x historical average', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
      avgCount: 5,
      avgSum: 100_000n, // avg = 20,000n; 5x = 100,000n
    });
    const res = await service.evaluateTransfer({
      ...BASE_CTX,
      amountPaise: 150_000n,
    });
    expect(res.triggeredReasons).toContain('AMOUNT_ABOVE_AVG');
    expect(res.decision).toBe('step_up');
  });

  it('triggers NEW_DEVICE when device fingerprint is unrecognized', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
      knownDevice: null,
    });
    const res = await service.evaluateTransfer({
      ...BASE_CTX,
      deviceFingerprint: 'unseen-phone-99',
    });
    expect(res.triggeredReasons).toContain('NEW_DEVICE');
  });

  it('triggers ODD_HOURS during configured night window', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
    });
    const res = await service.evaluateTransfer({
      ...BASE_CTX,
      now: new Date('2026-11-30T21:15:00.000Z'), // Within 19..23 UTC (~02:45 IST)
    });
    expect(res.triggeredReasons).toContain('ODD_HOURS');
  });

  it('triggers REPEATED_FAILED_ATTEMPTS when failed attempts >= threshold', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
      failedAttempts: '3',
    });
    const res = await service.evaluateTransfer(BASE_CTX);
    expect(res.triggeredReasons).toContain('REPEATED_FAILED_ATTEMPTS');
    expect(res.decision).toBe('step_up');
  });

  it('triggers ROUND_AMOUNT_STRUCTURING and holds transfer on repeated near-limit round amounts', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
      recentNearLimitAmounts: [900_000n],
    });
    const res = await service.evaluateTransfer({
      ...BASE_CTX,
      amountPaise: 900_000n, // 90% of 1,000,000n step-up threshold, round multiple
    });
    expect(res.triggeredReasons).toContain('ROUND_AMOUNT_STRUCTURING');
    expect(res.decision).toBe('hold');
  });

  it('blocks transfer when combined rule weights reach blockScore', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
      recentNearLimitAmounts: [900_000n],
      failedAttempts: '4',
    });
    const res = await service.evaluateTransfer({
      ...BASE_CTX,
      amountPaise: 900_000n,
    });
    expect(res.triggeredReasons).toContain('ROUND_AMOUNT_STRUCTURING');
    expect(res.triggeredReasons).toContain('REPEATED_FAILED_ATTEMPTS');
    expect(res.score).toBe(115);
    expect(res.decision).toBe('block');
  });

  it('supports runtime configurable rule weights and thresholds', async () => {
    const service = createRiskServiceMocks({
      priorTransfer: { id: 't-1' },
      knownDevice: null,
    });
    service.configure({
      rules: {
        ...DEFAULT_RISK_ENGINE_CONFIG.rules,
        NEW_DEVICE: { enabled: true, weight: 80 },
      },
    });
    const res = await service.evaluateTransfer({
      ...BASE_CTX,
      deviceFingerprint: 'custom-weight-device',
    });
    expect(res.score).toBe(80);
    expect(res.decision).toBe('hold');
  });
});
