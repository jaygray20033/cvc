import { CN_SOURCING_CHANNELS } from '@cvc/shared';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K4.3 channel research', () => {
  it('saves and clears checked channels independently of suppliers and quotes', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath } = await f.prepareQuote();
      const read = async () => (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task;
      const counts = () =>
        Promise.all([f.prisma.warehouseSupplier.count(), f.prisma.warehouseQuoteHistory.count()]);
      const before = await counts();
      const save = async (sourcingChannelsUsed: readonly string[], status = 200) => {
        const { version } = await read();
        await f.api
          .patch(taskPath + '/progress')
          .set(f.cn.auth)
          .send({ expectedVersion: version, sourcingChannelsUsed })
          .expect(status);
      };
      await f.api
        .patch(taskPath + '/progress')
        .set(f.buyer.auth)
        .send({ expectedVersion: (await read()).version, sourcingChannelsUsed: ['1688'] })
        .expect(403);
      for (const selected of [
        CN_SOURCING_CHANNELS,
        ['INTERNAL_DB', '1688', 'INDUSTRIAL_CLUSTER'],
        [],
      ]) {
        await save(selected);
        const task = await read();
        expect([...task.sourcingChannelsUsed].sort()).toEqual([...selected].sort());
        expect(task.submittedQuotes).toEqual([]);
        expect(task.completedAt).toBeNull();
        expect(await counts()).toEqual(before);
      }
    } finally {
      await f.close();
    }
  }, 120000);
});
