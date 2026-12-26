import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K4.1 sourcing workspace', () => {
  it('shows the buyer reference separately from actual supplier prices', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath } = await f.prepareQuote(
        {},
        { targetUnitPrice: 4.5, targetCurrency: 'CNY' },
      );
      const read = async () => (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task;
      const task = await read();
      expect(task.requirement).toMatchObject({
        targetUnitPrice: '4.5',
        targetCurrency: 'CNY',
        quantity: 200,
      });
      expect(task.submittedQuotes).toEqual([]);
      expect(JSON.stringify(task.requirement)).not.toContain(f.privateContact.contactPhone);
      await f.api.get(taskPath).set(f.buyer.auth).expect(403);
      await f.api
        .post(taskPath + '/submit-results')
        .set(f.cn.auth)
        .send({
          expectedVersion: task.version,
          sourcingChannelsUsed: ['1688'],
          options: [
            {
              sourceChannel: '1688',
              ...f.company(),
              legalNameZh: f.supplierName,
              contactPhone: '13801057719',
              contactWechat: 'wx-' + f.key,
              product: f.product,
              ...f.pricing,
              unitPriceCny: '5.25',
              quantity: 200,
            },
          ],
        })
        .expect(200);
      const result = await read();
      expect(result.submittedQuotes[0].unitPriceCny).toBe('5.25');
      expect(result.requirement.targetUnitPrice).toBe('4.5');
    } finally {
      await f.close();
    }
  }, 120000);
});
