import request from 'supertest';

import { workerHealthPort, workerHealthServer } from './worker-health';

describe('worker health probe', () => {
  it('keeps the Docker default and accepts a dedicated PM2 probe port', () => {
    expect(workerHealthPort()).toBe(3000);
    expect(workerHealthPort('13101')).toBe(13101);
    for (const raw of ['', '0', '-1', '3.5', '65536', '3000abc'])
      expect(() => workerHealthPort(raw)).toThrow('WORKER_HEALTH_PORT');
  });

  it('reports current readiness without serving application routes', async () => {
    let ready = false;
    const server = workerHealthServer({ isReady: () => ready });
    await request(server).get('/health').expect(503);
    ready = true;
    await request(server).get('/health').expect('Cache-Control', 'no-store').expect(200);
    await request(server).post('/health').expect(404);
    await request(server).get('/api/v1/me').expect(404);
  });
});
