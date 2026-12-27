import { createServer } from 'node:http';

import type { QueueProcessor } from './queue.processor';

// Only the Docker health probe is served here. This process has no application routes.
export function workerHealthPort(raw = '3000'): number {
  if (!/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > 65535)
    throw new Error('Invalid WORKER_HEALTH_PORT');
  return Number(raw);
}

export function workerHealthServer(processor: Pick<QueueProcessor, 'isReady'>) {
  return createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/health') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(processor.isReady() ? 200 : 503, { 'Cache-Control': 'no-store' }).end();
  });
}
