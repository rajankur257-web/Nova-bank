import 'reflect-metadata';
console.log('[NovaBank] Starting main.ts, PORT=', process.env.PORT ?? '4000 (default)');

process.on('uncaughtException', (err) => {
  console.error('[NovaBank] uncaughtException:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('[NovaBank] unhandledRejection:', err);
});

import { initObservability } from './modules/observability/otel';

initObservability();

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
  console.log('[NovaBank] Bootstrapping Nest application...');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);

  const port = Number(process.env.PORT ?? 4000);
  const workersEnabled = process.env.DISABLE_BULLMQ_WORKERS !== 'true';
  const expectedRedisConnections = workersEnabled ? 10 : 6;
  await app.listen(port, '0.0.0.0', () => {
    console.log(`[NovaBank] Server listening on http://0.0.0.0:${port}/api/v1`);
    Logger.log(
      `Redis connections initialized: ${expectedRedisConnections} max (${workersEnabled ? 'BullMQ workers enabled' : 'BullMQ workers disabled'})`,
      'Bootstrap',
    );
    Logger.log(`NovaBank API listening on http://0.0.0.0:${port}/api/v1`, 'Bootstrap');
  });
}

void bootstrap();
