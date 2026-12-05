import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';

import { AppModule } from './app.module';
import { mountJobBoard } from './job-board';
import { setupSwagger } from './openapi';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService);

  // Trust single front Nginx reverse proxy so rate-limiting & audit logs see real client IPs.
  app.set('trust proxy', 1);
  app.useLogger(app.get(Logger));
  // Business routes live under /api/v1; probes stay at the root for the proxy.
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
  app.enableCors({ origin: config.get<string>('app.appUrl'), credentials: true });
  if (!config.get<boolean>('app.isProduction')) {
    setupSwagger(app);
  }
  // Bull-board UI (admin-only via bearer token) behind the API prefix.
  mountJobBoard(app);

  await app.listen(config.get<number>('app.port', 3000));
}

void bootstrap();
