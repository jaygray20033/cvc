import {
  createSourcingFixture,
  describeSourcingDb,
  reviewedTerms,
} from './sourcing-integration-fixture';

describeSourcingDb('K7.2 publication', () => {
  it('appends 3/5 → 4/5 → 5/5 once, preserves SLA and allows selection from the first batch', async () => {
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
          options: [0, 1, 2, 3, 4].map((n) => ({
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
      expect(rows.map((r: { position: number }) => r.position)).toEqual([0, 1, 2, 3, 4]);
      const option = (i: number) => ({
        quoteId: rows[i].id,
        priceCny: '15.001',
        exchangeRate: '3500',
        terms: reviewedTerms,
        notes: 'Giao theo mẫu',
        specs: [],
        mediaFileIds: [],
      });

      const path = base + '/proposals';
      const buyerPath = '/api/v1/sourcing-requests/' + id + '/proposals';
      const buyer = async () => (await f.api.get(buyerPath).set(f.buyer.auth).expect(200)).body;
      const send = (data: object) => f.api.post(path).set(f.vn.auth).send(data);
      const approve = (...slots: number[]) =>
        f.approve(id, { reviewed: true, options: slots.map(option) });
      const sheet = () =>
        f.prisma.sourcingIntakeSheet.findUniqueOrThrow({ where: { requestId: id } });
      const db = f.prisma;
      const draft = await approve(4, 0, 2);
      await send({ reviewed: true, options: [] }).expect(400);
      await send({ ...draft, previewVersion: undefined }).expect(409);
      const first = await approve(4, 0, 2);
      await send(draft).expect(409);
      await send({ ...first, options: [option(0)] }).expect(409);
      expect((await sheet()).proposalsPublishedAt).toBeNull();
      const old = await approve(1);
      const race = await Promise.all([send(first), send(first)]);
      expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
      const time = (await sheet()).proposalsPublishedAt;
      expect(time).toBeTruthy();
      const three = await buyer();
      expect(three.map((r: { optionCode: string }) => r.optionCode)).toEqual(['01', '03', '05']);
      await send(old).expect(409);
      const second = await approve(1);
      await send(second).expect(201);
      const four = await buyer();
      expect(four).toHaveLength(4);
      expect(four).toEqual(expect.arrayContaining(three));
      await send(second).expect(409);
      const last = await approve(3);
      await send(last).expect(201);
      const five = await buyer();
      expect(five.map((r: { optionCode: string }) => r.optionCode)).toEqual([
        '01',
        '02',
        '03',
        '04',
        '05',
      ]);
      expect(five).toEqual(expect.arrayContaining(four));
      expect((await f.api.get(path).set(f.vn.auth).expect(200)).body).toEqual(five);
      expect((await sheet()).proposalsPublishedAt).toEqual(time);
      expect(
        await db.sourcingRevision.count({ where: { requestId: id, kind: 'PUBLICATION' } }),
      ).toBe(5);
      expect(await db.sourcingBatch.count({ where: { requestId: id, target: 'BUYER' } })).toBe(3);
      expect(
        await db.notification.count({
          where: { userId: f.buyer.id, event: 'sourcing.proposals_published' },
        }),
      ).toBe(3);
      await f.api
        .post(buyerPath + '/' + three[0].id + '/select')
        .set(f.buyer.auth)
        .expect(200);
      await send(last).expect(409);
    } finally {
      await f.close();
    }
  });
});
