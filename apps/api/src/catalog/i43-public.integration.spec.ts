import { SearchService } from '../search/search.service';
import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';
import { CatalogTranslationsService } from './catalog-translations.service';

describeSourcingDb('I4.3 public catalog', () => {
  it('resolves current Vietnamese fields in search, previews and cached detail without private data', async () => {
    const f = await createSourcingFixture();
    const db = f.prisma;
    const service = f.app.get(CatalogTranslationsService);
    const search = f.app.get(SearchService);
    const slug = 'i43-' + f.key;
    const ids: string[] = [];
    try {
      const supplier = await db.supplier.create({ data: { name: f.supplierName } });
      f.extraSupplierIds.push(supplier.id);
      const store = await db.supplierStore.create({
        data: {
          supplierId: supplier.id,
          name: '蓝海',
          slug,
          status: 'APPROVED',
          publishedAt: new Date(),
          description: '专业制造',
          draftData: { description: '秘密' },
        },
      });
      const product = await db.product.create({
        data: {
          sku: slug,
          categoryId: f.category.id,
          name: '保温杯',
          description: '采购价 13元',
          status: 'PUBLISHED',
        },
      });
      ids.push(store.id, product.id);
      await db.supplierProduct.create({
        data: {
          supplierId: supplier.id,
          productId: product.id,
          costPrice: '13.00',
          approvedAt: new Date(),
          storeVisible: true,
          listingStatus: 'APPROVED',
        },
      });
      await search.upsert('product', product.id, { title: product.name });
      await search.upsert('store', store.id, { title: store.name });
      await service.sync({ productId: product.id });
      await service.sync({ storeId: store.id });
      const p = await db.catalogTranslation.findFirstOrThrow({ where: { productId: product.id } });
      const s = await db.catalogTranslation.findFirstOrThrow({ where: { storeId: store.id } });
      const get = async (path: string) =>
        (await f.api.get('/api/v1/public/' + path).expect(200)).body;
      expect((await get('products/' + slug)).translation.pending).toBe(true);
      await service.record(p.id, { kind: 'failed' });
      expect((await get('products/' + slug)).translation.failed).toBe(true);
      await service.record(p.id, { kind: 'machine', text: 'Bình giữ nhiệt đi kèm Đèn đọc sách' });
      await service.record(s.id, { kind: 'machine', text: 'Sản xuất chuyên nghiệp' });
      const detail = await get('products/' + slug);
      expect(detail).toMatchObject({
        name: '保温杯',
        description: null,
        translation: { vi: { name: 'Bình giữ nhiệt đi kèm Đèn đọc sách' }, machine: true },
      });
      expect(JSON.stringify(detail)).not.toMatch(/sourceHash|costPrice|采购价|editorId/);
      for (const q of ['đèn đọc sách', 'den doc sach']) {
        const result = await get('products?q=' + encodeURIComponent(q));
        expect(result.items).toContainEqual(expect.objectContaining({ id: product.id }));
      }
      const list = await get('products?q=binh%20giu%20nhiet');
      expect(list.items).toContainEqual(expect.objectContaining({ id: product.id }));
      const stores = await get('stores?q=san%20xuat%20chuyen%20nghiep');
      expect(stores.items).toContainEqual(
        expect.objectContaining({
          slug,
          translation: expect.objectContaining({ vi: { introText: 'Sản xuất chuyên nghiệp' } }),
          previewProducts: [expect.objectContaining({ translation: detail.translation })],
        }),
      );
      const profile = await get('stores/' + slug);
      expect(profile.translation.vi.description).toBe('Sản xuất chuyên nghiệp');
      expect(JSON.stringify(profile)).not.toContain('秘密');
      expect((await get('stores/' + slug + '/products')).items[0].translation).toEqual(
        detail.translation,
      );
      const editor = await f.user('admin');
      await service.record(p.id, { kind: 'manual', editorId: editor.id, text: 'Cốc cách nhiệt' });
      expect((await get('products/' + slug)).translation.vi).toEqual({});
      expect((await get('products?q=binh%20giu%20nhiet')).items).not.toContainEqual(
        expect.objectContaining({ id: product.id }),
      );
      await service.record(p.id, {
        kind: 'approve',
        reviewerId: editor.id,
        expectedText: 'Cốc cách nhiệt',
      });
      expect((await get('products/' + slug)).translation).toMatchObject({
        vi: { name: 'Cốc cách nhiệt' },
        machine: false,
      });
      await db.product.update({ where: { id: product.id }, data: { name: '茶杯' } });
      expect((await get('products?q=coc%20cach%20nhiet')).items).not.toContainEqual(
        expect.objectContaining({ id: product.id }),
      );
    } finally {
      await db.searchDocument.deleteMany({ where: { entityId: { in: ids } } });
      await f.close();
    }
  }, 60000);
});
