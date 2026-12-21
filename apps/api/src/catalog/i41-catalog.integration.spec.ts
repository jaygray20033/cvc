import { ConfigService } from '@nestjs/config';

import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';
import { CatalogTranslationsService } from './catalog-translations.service';

describeSourcingDb('I4.1 versioned catalog text', () => {
  it('captures only published product fields, isolates edits and rejects old worker results', async () => {
    // This test drives the worker transitions itself. I4.2 exercises the queue.
    const f = await createSourcingFixture((app) => {
      const catalog = app.get(ConfigService).getOrThrow<{ provider: string }>('catalogTranslate');
      jest.replaceProperty(catalog, 'provider', 'off');
    });
    const db = f.prisma;
    const service = f.app.get(CatalogTranslationsService);
    const sku = 'I41-' + f.key;
    try {
      const editor = await f.user('admin');
      const reviewer = await f.user('admin');
      const product = await db.product.create({
        data: {
          categoryId: f.category.id,
          sku,
          name: '不锈钢保温杯 500ml',
          description: '保温保冷',
          costPriceCny: '13.20',
        },
      });
      const target = { productId: product.id };
      expect(await service.sync(target)).toEqual({ created: 0, retired: 0 });
      const path = '/api/v1/admin/products/' + product.id;
      await f.api
        .patch(path + '/visibility')
        .set(editor.auth)
        .send({ visible: true })
        .expect(200);
      const name = await db.catalogTranslation.findFirstOrThrow({
        where: { ...target, path: 'name' },
      });
      expect(name).toMatchObject({
        version: 1,
        sourceLang: 'zh',
        targetLang: 'vi',
        original: '不锈钢保温杯 500ml',
        status: 'PENDING',
      });
      expect(await db.catalogTranslation.count({ where: target })).toBe(2);
      await service.record(name.id, { kind: 'failed' });
      const machine = { kind: 'machine', text: 'Bình giữ nhiệt ⟦0⟧' } as const;
      await service.record(name.id, machine);
      const manual = await service.record(name.id, {
        kind: 'manual',
        editorId: editor.id,
        text: 'Bình giữ nhiệt inox ⟦0⟧',
      });
      await expect(service.record(name.id, machine)).rejects.toThrow('CATALOG_TEXT_PROTECTED');
      await expect(
        service.record(name.id, {
          kind: 'approve',
          reviewerId: reviewer.id,
          expectedText: 'Bình giữ nhiệt 500ml',
        }),
      ).rejects.toThrow('CATALOG_TEXT_CHANGED');
      const reviewed = await service.record(name.id, {
        kind: 'approve',
        reviewerId: reviewer.id,
        expectedText: manual.translated!,
      });
      expect(reviewed).toMatchObject({
        status: 'APPROVED',
        editorId: editor.id,
        reviewerId: reviewer.id,
        translated: 'Bình giữ nhiệt inox 500ml',
      });
      await f.api.put(path).set(editor.auth).send({ name: '不锈钢保温杯 750ml' }).expect(200);
      await expect(service.record(name.id, machine)).rejects.toThrow('CATALOG_SOURCE_CHANGED');
      const rows = await db.catalogTranslation.findMany({
        where: target,
        orderBy: { version: 'asc' },
      });
      expect(rows).toHaveLength(3);
      expect(rows.find((r) => r.id === name.id)?.retiredAt).toBeInstanceOf(Date);
      expect(rows[2]).toMatchObject({
        version: 2,
        status: 'PENDING',
        translated: null,
        original: '不锈钢保温杯 750ml',
      });
      await f.api
        .patch(path + '/visibility')
        .set(editor.auth)
        .send({ visible: false })
        .expect(200);
      expect(await db.catalogTranslation.count({ where: { ...target, retiredAt: null } })).toBe(0);
    } finally {
      const product = await db.product.findUnique({ where: { sku } });
      if (product)
        await db.searchDocument.deleteMany({
          where: { entityId: product.id, entityType: 'product' },
        });
      await f.close();
    }
  }, 60000);

  it('snapshots approved store text only once under concurrency and skips unapproved media and drafts', async () => {
    const f = await createSourcingFixture();
    try {
      const db = f.prisma;
      const company = await db.supplier.create({ data: { name: f.supplierName } });
      f.extraSupplierIds.push(company.id);
      const store = await db.supplierStore.create({
        data: {
          supplierId: company.id,
          name: '蓝海',
          slug: 'i41-' + f.key,
          description: '专业制造商',
          draftData: { description: '未批准' },
          profileGroups: [{ title: '定制', fields: [{ label: '材料', value: '不锈钢' }] }],
          media: {
            create: [
              { caption: '待审核', approvalStatus: 'PENDING' },
              { caption: '工厂照片', approvalStatus: 'APPROVED' },
            ],
          },
        },
      });
      const service = f.app.get(CatalogTranslationsService);
      const target = { storeId: store.id };
      expect((await service.sync(target)).created).toBe(0);
      await db.supplierStore.update({
        where: { id: store.id },
        data: { status: 'APPROVED', publishedAt: new Date() },
      });
      const runs = await Promise.all([service.sync(target), service.sync(target)]);
      expect(runs.map((r) => r.created).sort()).toEqual([0, 5]);
      const rows = await db.catalogTranslation.findMany({ where: target });
      expect(rows.map((r) => r.original).sort()).toEqual(
        ['专业制造商', '定制', '材料', '不锈钢', '工厂照片'].sort(),
      );
      await db.supplierStore.update({ where: { id: store.id }, data: { profileGroups: [] } });
      expect(await service.sync(target)).toEqual({ created: 0, retired: 3 });
    } finally {
      await f.close();
    }
  }, 60000);
});
