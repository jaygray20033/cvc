import { SearchService } from '../search/search.service';
import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';

describeSourcingDb('I5.1 public fallback and search', () => {
  it('withholds legacy private text from original store content, cached results and index metadata', async () => {
    const f = await createSourcingFixture();
    const db = f.prisma;
    const slug = 'i51-' + f.key;
    const search = f.app.get(SearchService);
    const secret = 'private-' + f.key + '@example.com';
    const forbidden =
      /example\.com|采购价|314\.19|sourceChannel|sourceNote|warehouseSupplierId|FAIR_WECHAT/;
    let id: string | undefined;
    try {
      const supplier = await db.supplier.create({ data: { name: f.supplierName } });
      f.extraSupplierIds.push(supplier.id);
      const store = await db.supplierStore.create({
        data: {
          supplierId: supplier.id,
          name: 'Ningbo ' + f.key,
          slug,
          status: 'APPROVED',
          publishedAt: new Date(),
          tagline: secret,
          description: '采购价 314.19',
          factoryScale: '200 m²',
          media: { create: [{ caption: secret, approvalStatus: 'APPROVED' }] },
          profileGroups: [{ title: '材料', fields: [{ label: '材料', value: secret }] }],
        },
      });
      id = store.id;
      await search.upsert('store', id, {
        title: store.name,
        data: {
          sourceChannel: 'FAIR_WECHAT',
          sourceNote: secret,
          warehouseSupplierId: supplier.id,
        },
      });
      for (let n = 0; n < 2; n++) {
        const detail = await f.api.get('/api/v1/public/stores/' + slug).expect(200);
        expect(detail.body.factoryScale).toBe('200 m²');
        expect(detail.text).not.toMatch(forbidden);
        const list = await f.api.get('/api/v1/public/stores').query({ q: store.name }).expect(200);
        expect(list.body.items).toContainEqual(expect.objectContaining({ slug }));
        expect(list.text).not.toMatch(forbidden);
      }
      const hits = await f.api
        .get('/api/v1/search')
        .query({ type: 'store', q: store.name })
        .expect(200);
      expect(hits.body.items).toContainEqual(expect.objectContaining({ entityId: id }));
      expect(hits.text).not.toMatch(forbidden);
      await db.searchDocument.update({
        where: { entityType_entityId: { entityType: 'store', entityId: id } },
        data: { title: store.name + ' ' + secret },
      });
      const legacy = await f.api
        .get('/api/v1/search')
        .query({ type: 'store', q: store.name })
        .expect(200);
      expect(legacy.text).not.toMatch(forbidden);
    } finally {
      if (id) await search.remove('store', id);
      await f.close();
    }
  }, 60000);
});
