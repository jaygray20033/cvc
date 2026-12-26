import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K5.4 quotation', () => {
  it('rejects invalid quotes without writing history and accepts the exact tier price', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const tieredPrices = [
        { minQty: 100, maxQty: 9999, unitPriceCny: '4.80' },
        { minQty: 10000, unitPriceCny: '4.5' },
      ];
      const option = {
        ...f.company(),
        ...f.pricing,
        legalNameZh: f.supplierName,
        sourceChannel: '1688',
        product: f.product,
        quantity: 10000,
        moq: 100,
        unitPriceCny: '4.50',
        tieredPrices,
      };
      const send = (patch: object) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            sourcingChannelsUsed: ['1688'],
            options: [{ ...option, ...patch }],
          });
      for (const patch of [
        { unitPriceCny: '4.80' },
        { quantity: 99, tieredPrices: [] },
        { moq: 0 },
        { unit: ' ' },
        { taxIncluded: undefined },
        { validUntil: '2001-01-01' },
        { validUntil: undefined },
        { tieredPrices: tieredPrices.slice(0, 1) },
        { tieredPrices: [{ ...tieredPrices[0], maxQty: 10000 }, tieredPrices[1]] },
      ])
        await send(patch).expect(400);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      await send({}).expect(200);
      const saved = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({ where: { rfqId: id } });
      expect(saved).toMatchObject({ quantity: 10000, moq: 100, taxIncluded: false, tieredPrices });
      expect(saved.unitPriceCny.times(saved.quantity).toFixed()).toBe('45000');
    } finally {
      await f.close();
    }
  });
});
