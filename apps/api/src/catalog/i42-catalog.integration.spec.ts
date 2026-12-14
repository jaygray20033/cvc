import { ConfigService } from '@nestjs/config';

import { QueueService } from '../queue/queue.service';
import { RedisService } from '../redis/redis.service';
import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';
import { CatalogTranslator } from './catalog-translation-task';
import { CatalogTranslationsService } from './catalog-translations.service';

async function withWorker() {
  return createSourcingFixture((app) => {
    const config = app.get(ConfigService);
    const catalog = config.getOrThrow<{ provider: string }>('catalogTranslate');
    jest.replaceProperty(catalog, 'provider', 'stub');
    expect(config.get('catalogTranslate.provider')).toBe('stub');
  });
}

describeSourcingDb('I4.2 catalog worker', () => {
  it('recovers a quota-blocked store without translating its draft', async () => {
    const f = await withWorker();
    const db = f.prisma;
    const cursor = 'zzzi42' + f.key;
    const storeId = cursor + 'a';
    const service = f.app.get(CatalogTranslationsService);
    async function waitForStatus(status: string) {
      for (let attempt = 0; attempt < 100; attempt++) {
        const row = await db.catalogTranslation.findFirst({
          where: { storeId, path: 'description' },
        });
        if (row?.status === status) return row;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('store translation timeout');
    }
    try {
      const supplier = await db.supplier.create({ data: { name: f.supplierName } });
      f.extraSupplierIds.push(supplier.id);
      await db.supplierStore.create({
        data: {
          id: storeId,
          supplierId: supplier.id,
          name: '蓝海',
          slug: cursor,
          status: 'APPROVED',
          publishedAt: new Date(),
          description: '专业制造',
          draftData: { description: '未批准' },
        },
      });
      const translate = jest.spyOn(f.app.get(CatalogTranslator), 'translate');
      jest.spyOn(f.app.get(RedisService), 'reserveQuota').mockResolvedValueOnce(false);
      await service.capture({ storeId });
      const failed = await waitForStatus('FAILED');
      expect(translate).not.toHaveBeenCalled();
      expect((await service.backfill({ kind: 'store', limit: 1, cursor })).submitted).toBe(1);
      expect(await waitForStatus('MACHINE')).toMatchObject({
        id: failed.id,
        translated: 'Sản xuất chuyên nghiệp',
      });
      expect(translate.mock.calls).toEqual([['专业制造']]);
    } finally {
      jest.restoreAllMocks();
      await f.close();
    }
  }, 60000);

  it('retries through BullMQ, preserves publication on failure and recovers old content by cursor', async () => {
    const f = await withWorker();
    const db = f.prisma;
    const prefix = 'zzzi42' + f.key;
    const productId = prefix + 'a';
    const path = '/api/v1/admin/products/' + productId;
    const route = '/api/v1/admin/catalog-translations/backfill';
    const batch = { kind: 'product', limit: 1, cursor: prefix };
    const translate = jest.spyOn(f.app.get(CatalogTranslator), 'translate');
    const queue = f.app.get(QueueService).getQueue('catalog');
    const add = jest.spyOn(queue, 'addBulk');
    const service = f.app.get(CatalogTranslationsService);
    async function waitForText(id: string, value: string) {
      for (let i = 0; i < 100; i++) {
        const row = await db.catalogTranslation.findFirst({
          where: { productId: id, retiredAt: null, path: 'name' },
        });
        if (row?.translated === value) return row;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('translation timeout');
    }
    try {
      const admin = await f.user('admin');
      await db.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
      await f.api.post(route).set(f.buyer.auth).send(batch).expect(403);
      await f.api
        .post(route)
        .set(admin.auth)
        .send({ ...batch, limit: 51 })
        .expect(400);
      const redis = f.app.get(RedisService);
      const results = await Promise.all([1, 2, 3].map(() => redis.reserveQuota(prefix, 2, 4, 30)));
      expect(results.filter(Boolean)).toHaveLength(2);
      const data = {
        categoryId: f.category.id,
        name: '不锈钢保温杯 500ml',
        description: '采购价 13元',
        costPriceCny: '13.00',
      };
      await db.product.create({ data: { ...data, id: productId, sku: productId } });
      translate.mockRejectedValueOnce(new Error('temporary'));
      await f.api
        .patch(path + '/visibility')
        .set(admin.auth)
        .send({ visible: true })
        .expect(200);
      expect(add).toHaveBeenCalledTimes(1);
      const first = await waitForText(productId, 'Bình giữ nhiệt inox 500ml');
      expect(first.status).toBe('MACHINE');
      expect(translate).toHaveBeenCalledTimes(2);
      expect(add.mock.calls[0]?.[0].map((job) => job.data)).toEqual([{ id: first.id }]);
      await service.capture({ productId });
      expect(add).toHaveBeenCalledTimes(1);
      add.mockRejectedValueOnce(new Error('unavailable'));
      await f.api.put(path).set(admin.auth).send({ name: '不锈钢保温杯 750ml' }).expect(200);
      expect(await db.product.findUnique({ where: { id: productId } })).toMatchObject({
        status: 'PUBLISHED',
        name: '不锈钢保温杯 750ml',
      });
      const legacy = prefix + 'b';
      await db.product.create({ data: { ...data, id: legacy, sku: legacy, status: 'PUBLISHED' } });
      const page = await f.api.post(route).set(admin.auth).send(batch).expect(200);
      expect(page.body).toMatchObject({ scanned: 1, submitted: 1, nextCursor: productId });
      await waitForText(productId, 'Bình giữ nhiệt inox 750ml');
      await f.api
        .post(route)
        .set(admin.auth)
        .send({ ...batch, cursor: productId })
        .expect(200);
      await waitForText(legacy, 'Bình giữ nhiệt inox 500ml');
      expect((await service.backfill({ ...batch, kind: 'product' })).submitted).toBe(0);
    } finally {
      translate.mockRestore();
      add.mockRestore();
      jest.restoreAllMocks();
      await db.searchDocument.deleteMany({ where: { entityId: productId, entityType: 'product' } });
      await f.close();
    }
  }, 60000);
});
