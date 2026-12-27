import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
import { vnComparison } from './vn-comparison';
describeSourcingDb('K6.1 VN comparison', () => {
  it('keeps the delivered profile frozen, respects warehouse rights and never publishes the staff projection', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const path = f.vnPath(id);
      await f.api
        .post(taskPath + '/submit-results')
        .set(f.cn.auth)
        .send({
          expectedVersion: f.versions.get(taskPath),
          sourcingChannelsUsed: ['1688'],
          cnResultNotes: 'handoff-private',
          options: [
            {
              ...f.company(),
              ...f.pricing,
              legalNameZh: f.supplierName,
              displayNameVi: 'Nhà máy đèn',
              product: f.product,
              sourceChannel: '1688',
              sourceNote: 'private-source',
              quantity: 200,
              unitPriceCny: '4.50',
              establishedYear: 2010,
              factoryScale: '300 người',
              certificationsSummary: 'ISO 9001',
            },
          ],
        })
        .expect(200);
      const get = (user = f.vn) => f.api.get(path + '/proposal-candidates').set(user.auth);
      await get(f.buyer).expect(403);
      await get(await f.user('sales', 'VN_INTAKE')).expect(403);
      const [first] = (await get().expect(200)).body;
      expect(first.sentToBuyer).toBe(false);
      expect(first.comparison).toMatchObject({
        productNameVi: f.sheet.normalizedProductNameVi,
        categoryVi: f.category.name,
        internal: {
          originalName: f.supplierName,
          originalProduct: f.product.title,
          supplierContactWechat: f.company().contactWechat,
        },
        preview: {
          name: 'Nhà máy đèn',
          companyAddress: f.company().companyAddress,
          establishedYear: 2010,
          factoryScale: '300 người',
          certificationsSummary: 'ISO 9001',
          specs: ['200W'],
        },
        specs: [{ label: 'Công suất', offered: '200W' }],
      });
      expect(JSON.stringify(first.comparison.preview)).not.toMatch(/wechat|private|1688|4\.50/i);
      expect(
        await f.prisma.notification.count({
          where: { userId: f.vn.id, event: 'sourcing.cn_results_submitted' },
        }),
      ).toBe(1);
      await f.prisma.warehouseSupplier.update({
        where: { id: first.supplierKey },
        data: { factoryScale: 'changed', companyAddress: 'changed' },
      });
      expect((await get().expect(200)).body[0].comparison).toEqual(first.comparison);
      const buyer = () =>
        f.api
          .get('/api/v1/sourcing-requests/' + id + '/proposals')
          .set(f.buyer.auth)
          .expect(200);
      expect((await buyer()).body).toEqual([]);
      await f.api
        .post(path + '/proposals')
        .set(f.vn.auth)
        .send(
          await f.approve(id, {
            reviewed: true,
            options: [
              {
                quoteId: first.id,
                priceCny: '15',
                exchangeRate: '3500',
                terms: reviewedTerms,
                notes: '',
                specs: [],
              },
            ],
          }),
        )
        .expect(201);
      expect((await get().expect(200)).body[0].sentToBuyer).toBe(true);
      const sent = (await buyer()).body;
      expect(sent[0].anonymizedSupplierSummary).toMatchObject({
        name: 'Nhà máy đèn',
        companyAddress: f.company().companyAddress,
        factoryScale: '300 người',
      });
      const visible = JSON.stringify(sent);
      for (const secret of [
        'supplierKey',
        'comparison',
        'private-source',
        'handoff-private',
        f.supplierName,
        f.company().contactWechat,
        'changed',
      ])
        expect(visible).not.toContain(secret);
      await f.prisma.warehouseAccess.create({
        data: { userId: f.vn.id, costs: true, contacts: false, exportExcel: false },
      });
      const masked = (await get().expect(200)).body[0];
      expect(masked.comparison.preview.companyAddress).toBeNull();
      expect(masked.comparison.internal.supplierContactWechat).toBeNull();
      expect(JSON.stringify(masked)).not.toContain(f.company().contactWechat);
      await f.prisma.warehouseAccess.update({ where: { userId: f.vn.id }, data: { costs: false } });
      await get().expect(403);
    } finally {
      await f.close();
    }
  });
});

it('keeps sensitive values out of the planned column on pre-snapshot handoffs', () => {
  const profile = {
    legalNameZh: '工厂',
    displayNameVi: 'Nhà máy A',
    legalNameEn: null,
    contactWechat: 'wx-private',
    contactName: 'Contact',
    contactPhone: '13800001111',
    companyAddress: 'địa chỉ mới',
    factoryScale: 'contact@example.org',
    establishedYear: 2001,
    certificationsSummary: 'wx-private',
  };
  const row = vnComparison(
    { companyAddress: 'Địa chỉ khi gửi' },
    {
      title: '原名',
      values: ['1688 private-source'],
      requested: [{ key: 'one', labelVi: 'Công suất', valueVi: '200W' }],
    },
    profile,
    ['1688', 'private-source'],
  );
  expect(row.company.companyAddress).toBe('Địa chỉ khi gửi');
  expect(row.preview).toMatchObject({
    name: 'Nhà máy A',
    companyAddress: 'Địa chỉ khi gửi',
    factoryScale: null,
    certificationsSummary: null,
    specs: [null],
  });
  expect(row.preview).not.toHaveProperty('supplierContactWechat');
});
