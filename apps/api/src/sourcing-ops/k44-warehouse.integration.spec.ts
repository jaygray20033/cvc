import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K4.4 CN warehouse', () => {
  it('keeps quotes across linking, searches both sources and rechecks media and permissions', async () => {
    const f = await createSourcingFixture();
    try {
      await f.quote('4.6');
      const db = f.prisma;
      const row = await db.warehouseSupplier.findFirstOrThrow({
        where: { legalNameZh: f.supplierName },
      });
      const city = 'City' + f.key;
      await db.warehouseSupplier.update({
        where: { id: row.id },
        data: { city, internalNotes: 'factory review', certificationsSummary: 'ISO' },
      });
      const base = '/api/v1/staff/sourcing-warehouse/suppliers';
      const path = base + '/' + row.id;
      const find = async (q: string, account: string) =>
        (await f.api.get(base).query({ q, account }).set(f.cn.auth).expect(200)).body.items;
      expect(await find(city, 'external')).toEqual([expect.objectContaining({ id: row.id })]);
      expect(await find(city, 'linked')).toEqual([]);
      await f.api.get(path).set(f.buyer.auth).expect(403);
      const { supplierId, userId } = await f.registeredSupplier();
      await db.warehouseSupplier.update({ where: { id: row.id }, data: { supplierId } });
      const sku = 'BD-' + f.key;
      await db.product.create({
        data: {
          categoryId: f.category.id,
          name: 'LED',
          sku: f.key,
          status: 'PUBLISHED',
          supplierProducts: {
            create: { supplierId, supplierSku: sku, listingStatus: 'APPROVED', costPrice: '4.6' },
          },
        },
      });
      const file = await db.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: userId,
          purpose: 'general',
          bucket: 'cvc-public',
          s3Key: 'k44/' + f.key,
          declaredMime: 'image/jpeg',
          status: 'READY',
          scanStatus: 'CLEAN',
          sizeBytes: 122,
          isPublic: true,
        },
      });
      await db.supplierStore.create({
        data: {
          supplierId,
          slug: f.key,
          name: 'Factory',
          status: 'APPROVED',
          publishedAt: new Date(),
          media: {
            create: { type: 'CERTIFICATE', approvalStatus: 'APPROVED', fileObjectId: file.id },
          },
        },
      });
      expect(await find(sku, 'linked')).toEqual([expect.objectContaining({ id: row.id })]);
      const detail = async () => (await f.api.get(path).set(f.cn.auth).expect(200)).body;
      const profile = await detail();
      expect(profile.assessment).toBe('factory review');
      expect(profile.quotes[0].warehouseProduct.specs[0].valueVi).toBe('200W');
      expect(profile.library.products[0].supplierSku).toBe(sku);
      expect(profile.library.media[0].fileId).toBe(file.id);
      const media = path + '/media/' + file.id;
      await f.api.get(media).set(f.cn.auth).expect(200);
      await db.supplierStore.update({ where: { supplierId }, data: { publishedAt: null } });
      await f.api.get(media).set(f.cn.auth).expect(404);
      await db.warehouseAccess.create({
        data: { userId: f.cn.id, contacts: false, costs: false, exportExcel: false },
      });
      const masked = await detail();
      expect(masked).toMatchObject({
        library: null,
        assessment: null,
        supplierContactWechat: null,
      });
      expect(masked.quotes[0].unitPriceCny).toBeNull();
      await f.api.get(media).set(f.cn.auth).expect(403);
    } finally {
      await f.close();
    }
  });
});
