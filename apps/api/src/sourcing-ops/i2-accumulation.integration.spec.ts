import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('I2.2 atomic accumulation', () => {
  it('rolls back partial submissions and accepts exactly one simultaneous retry', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const option = {
        legalNameZh: f.supplierName,
        sourceChannel: '1688',
        quantity: 200,
        unitPriceCny: '22.0123',
      };
      const submit = (options: object[]) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({ options, sourcingChannelsUsed: ['1688'] });
      await submit([option, { ...option, existingWarehouseSupplierId: 'missing-' + f.key }]).expect(
        404,
      );
      expect(
        await f.prisma.warehouseSupplier.count({ where: { legalNameZh: f.supplierName } }),
      ).toBe(0);
      expect(
        await f.prisma.warehouseProductSpec.count({ where: { categoryId: f.category.id } }),
      ).toBe(0);
      expect(
        await f.prisma.cnSourcingTask.count({ where: { requestId: id, completedAt: null } }),
      ).toBe(1);
      const results = await Promise.all([submit([option]), submit([option])]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      await submit([option]).expect(409);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(1);
      expect(
        await f.prisma.warehouseSupplier.count({ where: { legalNameZh: f.supplierName } }),
      ).toBe(1);
    } finally {
      await f.close();
    }
  }, 60000);
});
