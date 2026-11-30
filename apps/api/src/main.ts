import 'reflect-metadata';
import { initObservability } from './modules/observability/otel';

initObservability();

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  configureApp(app);

  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
}

void bootstrap();
