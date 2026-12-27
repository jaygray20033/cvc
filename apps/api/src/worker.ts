import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';

import { AppModule } from './app.module';
import { QueueProcessor } from './queue/queue.processor';
import { workerHealthPort, workerHealthServer } from './queue/worker-health';

// Background worker process (same image as api, different command, P2.19).
// QueueProcessor starts BullMQ during Nest initialization. Only the loopback
// interface answers the health check inherited from the shared API image.
async function bootstrap(): Promise<void> {
  const port = workerHealthPort(process.env.WORKER_HEALTH_PORT);
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const probe = workerHealthServer(app.get(QueueProcessor));
  probe.listen(port, '127.0.0.1');

  const shutdown = async (): Promise<void> => {
    probe.close();
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

void bootstrap();
