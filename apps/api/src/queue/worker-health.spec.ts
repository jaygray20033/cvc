import request from 'supertest';

import { workerHealthServer } from './worker-health';

describe('worker health probe', () => {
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
