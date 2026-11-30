import { Injectable, Logger } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { captureAlertMessage } from './otel';

const ERROR_SPIKE_WINDOW_MS = 60_000;
const ERROR_SPIKE_THRESHOLD = 5;

@Injectable()
export class MetricsService {
  private readonly logger = new Logger(MetricsService.name);
  private readonly registry = new Registry();
  private readonly recent5xxTimestamps: number[] = [];

  private readonly transfersTotal: Counter<'state' | 'risk_decision'>;
  private readonly transferDurationSeconds: Histogram<'state'>;
  private readonly riskDecisionsTotal: Counter<'decision'>;
  private readonly reconciliationMismatchesGauge: Gauge;
  private readonly http5xxErrorsTotal: Counter;

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: 'novabank_' });

    this.transfersTotal = new Counter({
      name: 'novabank_transfers_total',
      help: 'Total transfers processed partitioned by state and risk decision',
      labelNames: ['state', 'risk_decision'],
      registers: [this.registry],
    });

    this.transferDurationSeconds = new Histogram({
      name: 'novabank_transfer_duration_seconds',
      help: 'Transfer endpoint latency in seconds',
      labelNames: ['state'],
      buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [this.registry],
    });

    this.riskDecisionsTotal = new Counter({
      name: 'novabank_risk_decisions_total',
      help: 'Total risk engine decisions partitioned by allow/step_up/hold/block',
      labelNames: ['decision'],
      registers: [this.registry],
    });

    this.reconciliationMismatchesGauge = new Gauge({
      name: 'novabank_reconciliation_mismatches_total',
      help: 'Number of account ledger mismatches detected in the latest reconciliation run',
      registers: [this.registry],
    });

    this.http5xxErrorsTotal = new Counter({
      name: 'novabank_http_5xx_errors_total',
      help: 'Total unhandled 5xx HTTP errors',
      registers: [this.registry],
    });
  }

  recordTransfer(state: string, riskDecision: string, durationMs: number): void {
    this.transfersTotal.inc({ state, risk_decision: riskDecision });
    this.riskDecisionsTotal.inc({ decision: riskDecision });
    this.transferDurationSeconds.observe({ state }, durationMs / 1000);
  }

  recordReconciliationMismatches(count: number): void {
    this.reconciliationMismatchesGauge.set(count);
    if (count > 0) {
      this.logger.error(`RECONCILIATION_ALERT: ${count} account balance mismatch(es) detected`);
      captureAlertMessage('NovaBank reconciliation mismatch detected', 'fatal', {
        mismatchesCount: count,
      });
    }
  }

  recordHttp5xx(): void {
    this.http5xxErrorsTotal.inc();
    const now = Date.now();
    this.recent5xxTimestamps.push(now);
    const cutoff = now - ERROR_SPIKE_WINDOW_MS;
    while (this.recent5xxTimestamps.length > 0 && (this.recent5xxTimestamps[0] ?? 0) < cutoff) {
      this.recent5xxTimestamps.shift();
    }
    if (this.recent5xxTimestamps.length >= ERROR_SPIKE_THRESHOLD) {
      this.logger.error(
        `ERROR_SPIKE_ALERT: ${this.recent5xxTimestamps.length} unhandled 5xx errors in the last 60s`,
      );
      captureAlertMessage('NovaBank API 5xx error spike detected', 'error', {
        errorsInLastMinute: this.recent5xxTimestamps.length,
      });
    }
  }

  async getMetrics(): Promise<string> {
    return this.registry.metrics();
  }

  getContentType(): string {
    return this.registry.contentType;
  }
}
