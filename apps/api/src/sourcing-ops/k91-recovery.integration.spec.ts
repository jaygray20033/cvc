import type { NextFunction, Request, Response } from 'express';

import { S3Service } from '../common/storage/s3.service';
import { RedisService } from '../redis/redis.service';
import { createSourcingFixture, fullChecklist } from './sourcing-integration-fixture';

const suite = process.env.RUN_K91_DB === '1' ? describe : describe.skip;
suite('K9.1 isolated recovery and file access', () => {
  beforeAll(() => {
    const db = new URL(process.env.DATABASE_URL ?? '');
    expect([
      process.env.NODE_ENV,
      db.hostname + db.pathname,
      process.env.REDIS_URL,
      process.env.S3_ENDPOINT,
      process.env.S3_BUCKET_PRIVATE,
    ]).toEqual([
      'development',
      'k91-db/k91',
      'redis://k91-redis:6379',
      'http://k91-s3:8333',
      'cvc-private',
    ]);
  });
  it('backfills once and rejects replay after the committed dispatch loses its response', async () => {
    let lost = false;
    const f = await createSourcingFixture((app) => {
      app.use((req: Request, res: Response, next: NextFunction) => {
        if (req.method === 'POST' && req.path.endsWith('/dispatch-cn') && !lost) {
          const json = res.json.bind(res);
          res.json = (body: unknown) => {
            if (res.statusCode !== 200) return json(body);
            lost = true;
            res.destroy();
            return res;
          };
        }
        next();
      });
    });
    try {
      const legacy = await f.createLegacyRequest();
      const id = legacy.id,
        where = { requestId: id },
        path = f.vnPath(id);
      const read = () => f.api.get(path).set(f.vn.auth).expect(200);
      const db = f.prisma;
      expect(await db.sourcingIntakeSheet.count({ where })).toBe(0);
      await f.api.get(path).set(f.cn.auth).expect(403);
      expect(await db.sourcingIntakeSheet.count({ where })).toBe(0);
      const [a, b] = await Promise.all([read(), read()]);
      const sheet = a.body.intakeSheet;
      expect(sheet).toMatchObject({
        normalizedProductNameVi: legacy.title,
        normalizedQuantity: 200,
        normalizedUnit: 'kg',
        status: 'NEW',
      });
      expect(b.body.intakeSheet).toEqual(
        expect.objectContaining({ id: sheet.id, version: sheet.version }),
      );
      expect(await db.sourcingIntakeSheet.count({ where })).toBe(1);
      expect(await db.sourcingRequest.findUniqueOrThrow({ where: { id } })).toEqual(legacy);
      await f.api
        .post(path + '/claim')
        .set(f.vn.auth)
        .expect(200);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          ...f.sheet,
          normalizedUnit: 'kg',
          expectedVersion: await f.version(path, f.vn.auth),
          checklistState: fullChecklist,
        })
        .expect(200);
      const expectedVersion = await f.version(path, f.vn.auth);
      const send = () =>
        f.api
          .post(path + '/dispatch-cn')
          .set(f.vn.auth)
          .send({ expectedVersion });
      await expect(send()).rejects.toMatchObject({ code: 'ECONNRESET' });
      expect(lost).toBe(true);
      const counts = () =>
        Promise.all([
          db.cnSourcingTask.count({ where }),
          db.sourcingBatch.count({ where }),
          db.sourcingBatchMember.count({ where }),
          db.sourcingRevision.count({ where: { ...where, kind: 'VN_DISPATCH' } }),
        ]);
      expect(await counts()).toEqual([1, 1, 1, 1]);
      await send().expect(409);
      const current = (await read()).body.intakeSheet;
      expect(current.id).toBe(sheet.id);
      expect(current.dispatchedToCnAt).toBeTruthy();
      expect(await counts()).toEqual([1, 1, 1, 1]);
    } finally {
      await f.close();
    }
  });
  it('uses Redis tickets and private SeaweedFS bytes only for the assigned reviewer', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.quote('12');
      const path = f.vnPath(id);
      const [row] = (
        await f.api
          .get(path + '/proposal-candidates')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      const file = await f.prisma.fileObject.findUniqueOrThrow({
        where: { id: f.product.files[0].id },
      });
      const bytes = Buffer.alloc(Number(file.sizeBytes), 0x5a);
      expect(bytes.length).toBe(125);
      await f.app.get(S3Service).uploadObject(file.bucket, file.s3Key, bytes, 'image/png');
      const download =
        path + '/quotes/' + row.id + '/materials/' + file.id + '/download?inspect=original';
      const other = await f.user('sales', 'VN_INTAKE');
      await f.api.get(download).set(other.auth).expect(403);
      const url: string = (await f.api.get(download).set(f.vn.auth).expect(200)).body.url;
      const key = 'rfq-file:' + url.split('/').pop();
      const redis = f.app.get(RedisService);
      const ttl = await redis.ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(300);
      await f.api.get(url).set(other.auth).expect(403);
      await f.api.get(url).set(f.buyer.auth).expect(403);
      const content = await f.api
        .get(url)
        .set(f.vn.auth)
        .expect('Cache-Control', 'private, no-store')
        .expect(200);
      expect(content.body).toEqual(bytes);
      expect(await f.prisma.fileObject.count({ where: { s3Key: file.s3Key } })).toBe(1);
    } finally {
      await f.close();
    }
  });
});
