import { ConfigService } from '@nestjs/config';

import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';
import { CatalogTranslationsService } from './catalog-translations.service';

describeSourcingDb('I4.3 catalog review', () => {
  it('limits moderation to ops/super, protects edits and requires current safe text', async () => {
    const f = await createSourcingFixture((app) => {
      const config = app.get(ConfigService);
      jest.replaceProperty(
        config.getOrThrow<{ provider: string }>('catalogTranslate'),
        'provider',
        'stub',
      );
    });
    const db = f.prisma;
    const route = '/api/v1/admin/catalog-translations';
    try {
      const ops = await f.user('admin'),
        admin = await f.user('admin'),
        finance = await f.user('admin');
      await db.userRole.createMany({
        data: [
          { userId: ops.id, role: 'admin_ops' },
          { userId: admin.id, role: 'admin_super' },
          { userId: finance.id, role: 'admin_finance' },
        ],
      });
      await f.api.get(route).set(finance.auth).expect(403);
      const sku = 'I43-' + f.key;
      const product = await db.product.create({
        data: { categoryId: f.category.id, sku, name: '不锈钢保温杯 500ml', status: 'PUBLISHED' },
      });
      const service = f.app.get(CatalogTranslationsService);
      await service.sync({ productId: product.id });
      const list = await f.api
        .get(route)
        .set(ops.auth)
        .query({ q: sku, status: 'PENDING' })
        .expect(200);
      const { id, updatedAt } = list.body.items[0];
      const path = route + '/' + id + '/review';
      const edit = { kind: 'manual', text: 'Bình giữ nhiệt 500ml', updatedAt };
      await f.api.post(path).set(finance.auth).send(edit).expect(403);
      await f.api
        .post(path)
        .set(ops.auth)
        .send({ ...edit, text: 'Bình 600ml' })
        .expect(400);
      await f.api
        .post(path)
        .set(ops.auth)
        .send({ ...edit, text: 'Giá vốn 500ml' })
        .expect(400);
      const manual = await f.api.post(path).set(ops.auth).send(edit).expect(200);
      await f.api.post(path).set(admin.auth).send(edit).expect(409);
      await f.api
        .post(path)
        .set(ops.auth)
        .send({ kind: 'retry', updatedAt: manual.body.updatedAt })
        .expect(409);
      await f.api
        .post(path)
        .set(admin.auth)
        .send({ kind: 'approve', expectedText: edit.text, updatedAt: manual.body.updatedAt })
        .expect(200);
      expect(await db.catalogTranslation.findUnique({ where: { id } })).toMatchObject({
        editorId: ops.id,
        reviewerId: admin.id,
        status: 'APPROVED',
      });
      await db.product.update({ where: { id: product.id }, data: { name: '保温保冷' } });
      await service.sync({ productId: product.id });
      const next = await db.catalogTranslation.findFirstOrThrow({
        where: { productId: product.id, retiredAt: null },
      });
      const machine = await service.record(next.id, { kind: 'machine', text: 'Giữ nhiệt' });
      const retry = await f.api
        .post(route + '/' + next.id + '/review')
        .set(ops.auth)
        .send({ kind: 'retry', updatedAt: machine.updatedAt })
        .expect(200);
      expect(retry.body.id).not.toBe(next.id);
      await expect(service.record(next.id, { kind: 'machine', text: 'Cũ' })).rejects.toThrow(
        'CATALOG_SOURCE_CHANGED',
      );
      for (let i = 0; i < 60; i++) {
        const fresh = await db.catalogTranslation.findUniqueOrThrow({
          where: { id: retry.body.id },
        });
        if (fresh.status === 'MACHINE') return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('retry timeout');
    } finally {
      jest.restoreAllMocks();
      await f.close();
    }
  }, 60000);
});
