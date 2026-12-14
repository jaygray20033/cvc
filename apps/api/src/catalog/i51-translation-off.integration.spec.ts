import { ConfigService } from '@nestjs/config';

import { QueueService } from '../queue/queue.service';
import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';

describeSourcingDb('I5.1 catalog translation off', () => {
  it('preserves publication and versions while stopping automatic and admin queue submissions', async () => {
    const f = await createSourcingFixture((app) => {
      const config = app.get(ConfigService).getOrThrow<{ provider: string }>('catalogTranslate');
      jest.replaceProperty(config, 'provider', 'off');
    });
    const db = f.prisma;
    const add = jest.spyOn(f.app.get(QueueService).getQueue('catalog'), 'addBulk');
    let id: string | undefined;
    try {
      const admin = await f.user('admin');
      await db.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
      const sku = 'I51-OFF-' + f.key;
      const product = await db.product.create({
        data: { categoryId: f.category.id, sku, name: '保温杯' },
      });
      id = product.id;
      const path = '/api/v1/admin/products/' + id;
      await f.api
        .patch(path + '/visibility')
        .set(admin.auth)
        .send({ visible: true })
        .expect(200);
      const read = () => f.api.get('/api/v1/public/products/' + sku).expect(200);
      expect((await read()).body).toMatchObject({
        name: '保温杯',
        translation: { vi: {}, pending: true },
      });
      await f.api.put(path).set(admin.auth).send({ name: '保温保冷' }).expect(200);
      expect((await read()).body.name).toBe('保温保冷');
      const row = await db.catalogTranslation.findFirstOrThrow({
        where: { productId: id, retiredAt: null },
      });
      expect(row).toMatchObject({ status: 'PENDING', version: 2 });
      const endpoint = '/api/v1/admin/catalog-translations/';
      await f.api
        .post(endpoint + 'backfill')
        .set(admin.auth)
        .send({ kind: 'product', limit: 1 })
        .expect(409);
      await f.api
        .post(endpoint + row.id + '/review')
        .set(admin.auth)
        .send({ kind: 'retry', updatedAt: row.updatedAt })
        .expect(409);
      expect(add).not.toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
      if (id)
        await db.searchDocument.deleteMany({ where: { entityType: 'product', entityId: id } });
      await f.close();
    }
  }, 60000);
});
