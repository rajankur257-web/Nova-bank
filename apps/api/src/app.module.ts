import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { CryptoModule } from './common/crypto/crypto.module';
import { ApiExceptionFilter } from './common/filters/api-exception.filter';
import { RateLimitGuard } from './common/guards/rate-limit.guard';
import { validateEnv } from './config/env.schema';
import { AccountsModule } from './modules/accounts/accounts.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from './modules/auth/guards/roles.guard';
import { CardsModule } from './modules/cards/cards.module';
import { EventsModule } from './modules/events/events.module';
import { HealthModule } from './modules/health/health.module';
import { InsightsModule } from './modules/insights/insights.module';
import { KycModule } from './modules/kyc/kyc.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ObservabilityModule } from './modules/observability/observability.module';
import { PayeesModule } from './modules/payees/payees.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { ReconciliationModule } from './modules/reconciliation/reconciliation.module';
import { RedisModule } from './modules/redis/redis.module';
import { RiskModule } from './modules/risk/risk.module';
import { ScheduledPaymentsModule } from './modules/scheduled-payments/scheduled-payments.module';
import { StatementsModule } from './modules/statements/statements.module';
import { TransfersModule } from './modules/transfers/transfers.module';

export const LOG_REDACT_PATHS = [
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'stepUpToken',
  'secret',
  'secretBase32',
  'recoveryCode',
  'recoveryCodes',
  'otp',
  'totpCode',
  'cvv',
  'documentNumber',
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-step-up-token"]',
  'res.headers["set-cookie"]',
  'req.body.password',
  'req.body.token',
  'req.body.accessToken',
  'req.body.refreshToken',
  'req.body.stepUpToken',
  'req.body.otp',
  'req.body.totpCode',
  'req.body.code',
  'req.body.recoveryCode',
  'req.body.secret',
  'req.body.cvv',
  'req.body.documentNumber',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.stepUpToken',
  '*.secretBase32',
  '*.recoveryCodes',
  '*.otp',
  '*.totpCode',
  '*.cvv',
  '*.documentNumber',
];

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        path.resolve(__dirname, '../../../../.env'),
        path.resolve(process.cwd(), '../../.env'),
        '.env',
      ],
      validate: validateEnv,
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        genReqId: (req) => {
          const incoming = req.headers['x-request-id'];
          return typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
        },
        redact: {
          paths: LOG_REDACT_PATHS,
          censor: '[REDACTED]',
        },
      },
    }),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const parsed = new URL(configService.getOrThrow<string>('REDIS_URL'));
        return {
          connection: {
            host: parsed.hostname,
            port: Number(parsed.port || 6379),
            ...(parsed.password ? { password: parsed.password } : {}),
            ...(parsed.username ? { username: parsed.username } : {}),
            ...(parsed.protocol === 'rediss:' || parsed.hostname.includes('.upstash.io')
              ? { tls: {} }
              : {}),
            keepAlive: 30_000,
            enableReadyCheck: false,
            connectTimeout: 10_000,
            maxRetriesPerRequest: null,
            retryStrategy: (times: number) => Math.min(times * 250, 5_000),
          },
        };
      },
    }),
    PrismaModule,
    RedisModule,
    CryptoModule,
    AuditModule,
    AuthModule,
    AccountsModule,
    KycModule,
    PayeesModule,
    CardsModule,
    RiskModule,
    TransfersModule,
    ScheduledPaymentsModule,
    NotificationsModule,
    EventsModule,
    StatementsModule,
    ReconciliationModule,
    InsightsModule,
    HealthModule,
    AdminModule,
    ObservabilityModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: ApiExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
  ],
})
export class AppModule {}
