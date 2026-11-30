export const SUPPORTED_CURRENCIES = ['INR'] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

export const TRANSFER_STATES = [
  'initiated',
  'held_for_review',
  'completed',
  'failed',
  'reversed',
] as const;
export type TransferState = (typeof TRANSFER_STATES)[number];

export const RISK_DECISIONS = ['allow', 'step_up', 'hold', 'block'] as const;
export type RiskDecision = (typeof RISK_DECISIONS)[number];

export const DOMAIN_EVENTS = [
  'transfer.completed',
  'transfer.held',
  'transfer.blocked',
  'login.new_device',
  'card.frozen',
  'statement.ready',
] as const;
export type DomainEventType = (typeof DOMAIN_EVENTS)[number];

export const REALTIME_EVENTS = ['balance.updated', 'transfer.completed', 'alert.raised'] as const;
export type RealtimeEventType = (typeof REALTIME_EVENTS)[number];

export const ADMIN_ROLES = ['support', 'compliance', 'admin'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
