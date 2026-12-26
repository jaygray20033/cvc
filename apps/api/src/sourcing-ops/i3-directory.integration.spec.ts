import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('I3.1 supplier directory', () => {
  it('counts each supplier once and applies all quote filters to the same quote', async () => {
    const f = await createSourcingFixture();
    try {
      const path = '/api/v1/staff/sourcing-warehouse/suppliers';
      const search = (query: Record<string, string>) =>
        f.api
          .get(path)
          .query({ q: f.key, ...query })
          .set(f.vn.auth);
      await f.api.get(path).set(f.buyer.auth).expect(403);
      await search({ minPrice: '2', maxPrice: '1.9999' }).expect(400);
      await search({ from: '2026-02-30' }).expect(400);
      for (const [unitPriceCny, moq] of [
        ['11.1234', 100],
        ['15.1', 10],
      ] as const) {
        const { taskPath } = await f.prepareQuote();
        if (moq === 100) {
          await f.api
            .post(taskPath + '/submit-results')
            .set(f.cn.auth)
            .send({
              expectedVersion: f.versions.get(taskPath),
              sourcingChannelsUsed: ['1688'],
              options: [
                {
                  ...f.company(),
                  product: f.product,
                  legalNameZh: f.supplierName,
                  sourceChannel: '1688',
                  quantity: 200,
                  ...f.pricing,
                  unitPriceCny,
                  establishedYear: new Date().getUTCFullYear() + 1,
                },
              ],
            })
            .expect(400);
        }
        await f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            sourcingChannelsUsed: ['1688'],
            options: [
              {
                ...f.company(),
                product: f.product,
                legalNameZh: f.supplierName,
                existingWarehouseSupplierId: (
                  await f.prisma.warehouseSupplier.findUnique({
                    where: { unifiedSocialCreditCode: f.company().unifiedSocialCreditCode },
                  })
                )?.id,
                province: '广东',
                ...(moq === 100
                  ? { establishedYear: 2012, factoryScale: '100', certificationsSummary: 'ISO' }
                  : { factoryScale: '  ' }),
                contactWechat: 'private',
                sourceChannel: '1688',
                quantity: 200,
                ...f.pricing,
                unitPriceCny,
                moq,
              },
            ],
          })
          .expect(200);
      }
      const result = await search({
        categoryId: f.category.id,
        location: '广东',
        source: '1688',
        account: 'external',
        spec: '200W',
        product: f.key,
      }).expect(200);
      expect(result.body).toMatchObject({
        total: 1,
        items: [{ account: 'external', quoteCount: 2, latestQuote: { unitPriceCny: '15.1' } }],
      });
      expect(result.body.items[0]).not.toHaveProperty('contactWechat');
      const profile = path + '/' + result.body.items[0].id;
      const contacts = profile + '/contacts';
      const note = { channel: 'WECHAT', summary: '  Báo giá sau 2 ngày  ' };
      await f.api.get(contacts).set(f.buyer.auth).expect(403);
      await f.api.post(contacts).set(f.buyer.auth).send(note).expect(403);
      await f.api
        .post(contacts)
        .set(f.vn.auth)
        .send({ ...note, authorId: f.cn.id })
        .expect(400);
      await f.api
        .post(contacts)
        .set(f.vn.auth)
        .send({ ...note, summary: ' ' })
        .expect(400);
      await f.api.post(contacts).set(f.cn.auth).send(note).expect(201);
      await f.api
        .post(contacts)
        .set(f.vn.auth)
        .send({ channel: 'PHONE', summary: 'Đã gọi lại' })
        .expect(201);
      expect(
        (
          await f.api
            .get(contacts + '?limit=1')
            .set(f.cn.auth)
            .expect(200)
        ).body,
      ).toMatchObject({ hasNext: true, items: [{ staff: f.vn.id, channel: 'PHONE' }] });
      expect(
        (
          await f.api
            .get(contacts + '?page=2&limit=1')
            .set(f.vn.auth)
            .expect(200)
        ).body,
      ).toMatchObject({
        hasNext: false,
        items: [{ staff: f.cn.id, summary: note.summary.trim() }],
      });
      await f.api.get(profile).set(f.buyer.auth).expect(403);
      await f.api
        .get(path + '/missing')
        .set(f.vn.auth)
        .expect(404);
      await f.api
        .get(profile + '/documents/license')
        .set(f.buyer.auth)
        .expect(403);
      await f.api
        .get(profile + '/documents/card')
        .set(f.vn.auth)
        .expect(404);
      await f.api
        .get(profile + '/documents/arbitrary')
        .set(f.vn.auth)
        .expect(400);
      const doc = await f.prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: f.cn.id,
          bucket: 'private',
          s3Key: 'i31-' + f.key,
          declaredMime: 'application/pdf',
          purpose: 'general',
          sizeBytes: 1,
          status: 'READY',
          scanStatus: 'PENDING',
        },
      });
      try {
        await f.prisma.warehouseSupplier.update({
          where: { id: result.body.items[0].id },
          data: {
            businessLicenseFileId: doc.id,
          },
        });
        await f.api
          .get(profile + '/documents/license')
          .set(f.vn.auth)
          .expect(403);
        const detail = await f.api
          .get(profile + '?limit=1')
          .set(f.cn.auth)
          .expect(200);
        expect(detail.body).toMatchObject({
          supplierContactWechat: 'private',
          account: 'external',
          hasLicense: true,
          hasCard: false,
          factoryScale: '100',
          establishedYear: 2012,
          certificationsSummary: 'ISO',
          quoteCount: 2,
          quotes: [{ unitPriceCny: '15.1' }],
        });
        expect(JSON.stringify(detail.body)).not.toContain(doc.id);
        expect(detail.body.quotes[0]).not.toHaveProperty('rfqId');
        const older = await f.api
          .get(profile + '?page=2&limit=1')
          .set(f.vn.auth)
          .expect(200);
        expect(older.body.quotes).toMatchObject([{ unitPriceCny: '11.1234' }]);
        const admin = await f.user('admin');
        const acl = '/api/v1/admin/sourcing-teams/warehouse-access';
        const change = (contacts: boolean, costs: boolean) =>
          f.api
            .put(acl + '/' + f.cn.id)
            .set(admin.auth)
            .send({ contacts, costs, exportExcel: false });
        await change(false, false).expect(403);
        await f.prisma.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
        await f.api.get(acl).set(f.vn.auth).expect(403);
        await change(false, true).expect(200);
        const hidden = await f.api.get(profile).set(f.cn.auth).expect(200);
        expect(hidden.body.supplierContactWechat).toBeNull();
        expect(hidden.body.quotes[0].unitPriceCny).toBe('15.1');
        await f.api.get(contacts).set(f.cn.auth).expect(403);
        await f.prisma.fileObject.update({ where: { id: doc.id }, data: { scanStatus: 'CLEAN' } });
        await f.api
          .get(profile + '/documents/license')
          .set(f.cn.auth)
          .expect(403);
        await f.api
          .get('/api/v1/files/' + doc.id + '/download')
          .set(f.cn.auth)
          .expect(403);
        await change(true, false).expect(200);
        const noCost = await f.api.get(profile).set(f.cn.auth).expect(200);
        expect(noCost.body.supplierContactWechat).toBe('private');
        expect(noCost.body.quotes[0].unitPriceCny).toBeNull();
        const product = await f.api
          .get('/api/v1/staff/sourcing-warehouse/' + noCost.body.quotes[0].warehouseProduct.id)
          .set(f.cn.auth)
          .expect(200);
        expect(JSON.stringify(product.body)).not.toContain('11.1234');
        expect(product.body.summary.unitPriceRangeCny).toBeNull();
        await f.api
          .get(path + '?maxPrice=12')
          .set(f.cn.auth)
          .expect(403);
        await f.api.get(contacts).set(f.cn.auth).expect(200);
        await f.api
          .post('/api/v1/staff/sourcing-warehouse/re-quote')
          .set(f.cn.auth)
          .send({})
          .expect(403);
      } finally {
        await f.prisma.fileObject.delete({ where: { id: doc.id } });
      }
      expect((await search({ maxPrice: '11.1234' }).expect(200)).body.items[0]).toMatchObject({
        quoteCount: 1,
        latestQuote: { unitPriceCny: '11.1234' },
      });
      const excluded: Record<string, string>[] = [
        { maxPrice: '12', maxMoq: '20' },
        { spec: '9999W' },
        { source: 'ALIBABA' },
        { account: 'linked' },
        { to: '2000-01-01' },
      ];
      for (const filter of excluded) {
        expect((await search(filter).expect(200)).body.total).toBe(0);
      }
    } finally {
      await f.close();
    }
  }, 60000);
});
