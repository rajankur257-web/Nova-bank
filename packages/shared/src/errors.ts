/**
 * Stable API error codes returned by NovaBank services.
 */
export const ERROR_CODES = {
  INSUFFICIENT_FUNDS: 'INSUFFICIENT_FUNDS',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  MFA_REQUIRED: 'MFA_REQUIRED',
  RISK_BLOCKED: 'RISK_BLOCKED',
  IDEMPOTENCY_MISMATCH: 'IDEMPOTENCY_MISMATCH',
  ACCOUNT_FROZEN: 'ACCOUNT_FROZEN',
  FORBIDDEN: 'FORBIDDEN',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface ApiErrorResponse {
  code: ErrorCode;
  message: string;
  requestId?: string;
  details?: Record<string, unknown>;
}
