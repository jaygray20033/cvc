import {
  createSourcingFixture,
  describeSourcingDb,
  reviewedTerms,
} from './sourcing-integration-fixture';

describeSourcingDb('K7.1 staff view', () => {
  it('keeps original slots, checks current approval and freezes exactly the owner-visible data', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const base = f.vnPath(id);
      await f.api
        .post(taskPath + '/submit-results')
        .set(f.cn.auth)
        .send({
          expectedVersion: f.versions.get(taskPath),
          sourcingChannelsUsed: ['1688'],
          cnResultNotes: 'internal-only',
          options: [0, 1, 2].map((n) => ({
            ...f.company(n),
            legalNameZh: f.supplierName + n,
            displayNameVi: 'Công ty ' + n,
            product: f.product,
            ...f.pricing,
            quantity: 200,
            unitPriceCny: '4.1234',
            certificationsSummary: n === 2 ? 'wechat: secret-id' : 'ISO 9001',
            sourceChannel: '1688',
            sourceNote: 'do-not-share',
          })),
        })
        .expect(200);
      const rows = (
        await f.api
          .get(base + '/proposal-candidates')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      expect(rows.map((r: { position: number }) => r.position)).toEqual([0, 1, 2]);
      const option = (i: number) => ({
        quoteId: rows[i].id,
        priceCny: '15.001',
        exchangeRate: '3500',
        terms: reviewedTerms,
        notes: 'Giao theo mẫu',
        specs: [],
        mediaFileIds: [],
      });
      const body = { reviewed: true, options: [option(2), option(0)] };
      const preview = (data: object = body, user = f.vn) =>
        f.api
          .post(base + '/proposal-preview')
          .set(user.auth)
          .send(data);
      const sales = (user = f.vn) => f.api.get(base + '/proposals').set(user.auth);
      const customer = () =>
        f.api
          .get('/api/v1/sourcing-requests/' + id + '/proposals')
          .set(f.buyer.auth)
          .expect(200);
      const outsider = await f.user('sales', 'VN_INTAKE');
      await preview(body, outsider).expect(403);
      await preview(body, f.buyer).expect(403);
      await sales(outsider).expect(403);
      await preview({ reviewed: true, options: [] }).expect(400);
      await preview().expect(409);
      await f.approve(id, body);
      await preview({ ...body, options: [{ ...option(0), priceCny: '18' }] }).expect(409);
      const result = await preview().expect(200);
      expect(result.body.options).toMatchObject([
        {
          optionCode: '01',
          displayUnitPriceVnd: '52503.5',
          anonymizedSupplierSummary: {
            name: 'Công ty 0',
            companyAddress: f.company().companyAddress,
            certificationsSummary: 'ISO 9001',
            estimatedRate: '3500',
          },
        },
        {
          optionCode: '03',
          anonymizedSupplierSummary: { name: 'Công ty 2', certificationsSummary: null },
        },
      ]);
      for (const secret of [
        'internal-only',
        'do-not-share',
        '1688',
        '4.1234',
        'secret-id',
        'warehouseSupplier',
        f.company().contactWechat,
        rows[0].id,
        'Công ty 1',
      ])
        expect(result.text).not.toContain(secret);
      expect((await customer()).body).toEqual([]);
      expect((await sales().expect(200)).body).toEqual([]);
      expect(
        await f.prisma.notification.count({
          where: { userId: f.buyer.id, event: 'sourcing.proposals_published' },
        }),
      ).toBe(0);
      await f.api
        .post(base + '/proposals')
        .set(f.vn.auth)
        .send({ ...body, previewVersion: result.body.previewVersion })
        .expect(201);
      const sent = (await customer()).body;
      expect((await sales().expect(200)).body).toEqual(sent);
      for (const [i, draft] of result.body.options.entries())
        expect(sent[i]).toMatchObject({ ...draft, id: sent[i].id, status: 'PUBLISHED' });
      await preview().expect(409);
      await f.api
        .get('/api/v1/sourcing-requests/' + id + '/proposals')
        .set((await f.user('buyer')).auth)
        .expect(404);
    } finally {
      await f.close();
    }
  });
});
