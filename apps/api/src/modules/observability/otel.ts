import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { NodeSDK } from '@opentelemetry/sdk-node';
import * as Sentry from '@sentry/node';

let initialized = false;
let otelSdk: NodeSDK | null = null;

/** Initializes OpenTelemetry tracing and Sentry error reporting when env vars are configured. */
export function initObservability(): void {
  if (initialized) return;
  initialized = true;

  const sentryDsn = process.env.SENTRY_DSN?.trim();
  if (sentryDsn) {
    Sentry.init({
      dsn: sentryDsn,
      environment: process.env.NODE_ENV ?? 'development',
      tracesSampleRate: 0.1,
    });
  }

  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (otlpEndpoint) {
    const traceExporter = new OTLPTraceExporter({ url: otlpEndpoint });
    otelSdk = new NodeSDK({
      serviceName: 'novabank-api',
      traceExporter,
      instrumentations: [
        getNodeAutoInstrumentations({
          '@opentelemetry/instrumentation-fs': { enabled: false },
        }),
      ],
    });
    otelSdk.start();

    process.once('SIGTERM', () => {
      void otelSdk?.shutdown().catch(() => undefined);
    });
  }
}

export function captureAlertMessage(
  message: string,
  level: 'warning' | 'error' | 'fatal' = 'error',
  extra?: Record<string, unknown>,
): void {
  if (!process.env.SENTRY_DSN?.trim()) return;
  Sentry.withScope((scope) => {
    scope.setLevel(level);
    if (extra) {
      scope.setExtras(extra);
    }
    Sentry.captureMessage(message);
  });
}

export function captureUnhandledError(error: unknown, requestId?: string): void {
  if (!process.env.SENTRY_DSN?.trim()) return;
  Sentry.withScope((scope) => {
    if (requestId) {
      scope.setTag('requestId', requestId);
    }
    Sentry.captureException(error);
  });
}
