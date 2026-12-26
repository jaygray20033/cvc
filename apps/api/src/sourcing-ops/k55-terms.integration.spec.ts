import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K5.5 internal quote terms', () => {
  it('validates before writing and shows the recorded terms to CN and assigned VN only', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const preliminaryPayment = {
        mode: 'DEPOSIT',
        depositPercent: '35',
        balanceTiming: 'AFTER_INSPECTION',
        note: '内部',
      };
      const terms = {
        incoterms: 'FCA',
        deliveryPlace: '上海港',
        leadTimeDays: 12,
        preliminaryPayment,
      };
      const offer = {
        ...f.company(),
        ...f.pricing,
        legalNameZh: f.supplierName,
        sourceChannel: '1688',
        product: f.product,
        quantity: 200,
        unitPriceCny: '4.50',
        ...terms,
      };
      const send = (patch: object) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            sourcingChannelsUsed: ['1688'],
            options: [{ ...offer, ...patch }],
          });
      await send({
        preliminaryPayment: { ...preliminaryPayment, balanceTiming: undefined },
      }).expect(400);
      await send({ deliveryPlace: ' ' }).expect(400);
      await send({ leadTimeDays: 0 }).expect(400);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      const result = await send({}).expect(200);
      expect(result.body.task.submittedQuotes).toMatchObject([terms]);
      expect(
        await f.prisma.warehouseQuoteHistory.findFirstOrThrow({ where: { rfqId: id } }),
      ).toMatchObject(terms);
      const path = f.vnPath(id) + '/proposal-candidates';
      await f.api.get(path).set(f.buyer.auth).expect(403);
      expect((await f.api.get(path).set(f.vn.auth).expect(200)).body).toMatchObject([terms]);
    } finally {
      await f.close();
    }
  });
});
