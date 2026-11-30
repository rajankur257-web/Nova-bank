import type { RiskDecision } from '@novabank/shared';

export type RiskRuleCode =
  | 'NEW_PAYEE_LARGE_AMOUNT'
  | 'HIGH_VELOCITY'
  | 'AMOUNT_ABOVE_AVG'
  | 'NEW_DEVICE'
  | 'ODD_HOURS'
  | 'REPEATED_FAILED_ATTEMPTS'
  | 'ROUND_AMOUNT_STRUCTURING';

export interface RiskRuleConfig {
  enabled: boolean;
  weight: number;
}

export interface RiskEngineConfig {
  thresholds: {
    stepUpScore: number;
    holdScore: number;
    blockScore: number;
  };
  newPayeeLargeAmountPaise: bigint;
  velocityWindowSeconds: number;
  velocityMaxTransfers: number;
  amountAboveAvgMultiplier: bigint;
  amountAboveAvgMinPaise: bigint;
  minHistoryForAvg: number;
  oddHoursStartUtc: number;
  oddHoursEndUtc: number;
  failedAttemptThreshold: number;
  structuringNearLimitMinPct: number;
  structuringRecentCountThreshold: number;
  rules: Record<RiskRuleCode, RiskRuleConfig>;
}

export interface RiskEvaluationContext {
  userId: string;
  fromAccountId: string;
  toAccountId: string;
  toAccountNumber: string;
  amountPaise: bigint;
  stepUpThresholdPaise: bigint;
  dailyLimitPaise: bigint;
  deviceFingerprint?: string;
  now?: Date;
}

export interface RiskRuleResult {
  ruleCode: RiskRuleCode;
  triggered: boolean;
  weight: number;
  scoreAwarded: number;
  reason: string;
}

export interface RiskEvaluationResult {
  decision: RiskDecision;
  score: number;
  rules: RiskRuleResult[];
  triggeredReasons: string[];
}

export const DEFAULT_RISK_ENGINE_CONFIG: RiskEngineConfig = {
  thresholds: {
    stepUpScore: 45,
    holdScore: 65,
    blockScore: 95,
  },
  newPayeeLargeAmountPaise: 500_000n, // ₹5,000
  velocityWindowSeconds: 60,
  velocityMaxTransfers: 5,
  amountAboveAvgMultiplier: 5n,
  amountAboveAvgMinPaise: 100_000n, // ₹1,000
  minHistoryForAvg: 3,
  oddHoursStartUtc: 19, // ~00:30 IST
  oddHoursEndUtc: 23, // ~04:30 IST
  failedAttemptThreshold: 3,
  structuringNearLimitMinPct: 80,
  structuringRecentCountThreshold: 2,
  rules: {
    NEW_PAYEE_LARGE_AMOUNT: { enabled: true, weight: 40 },
    HIGH_VELOCITY: { enabled: true, weight: 25 },
    AMOUNT_ABOVE_AVG: { enabled: true, weight: 45 },
    NEW_DEVICE: { enabled: true, weight: 25 },
    ODD_HOURS: { enabled: true, weight: 15 },
    REPEATED_FAILED_ATTEMPTS: { enabled: true, weight: 45 },
    ROUND_AMOUNT_STRUCTURING: { enabled: true, weight: 70 },
  },
};
