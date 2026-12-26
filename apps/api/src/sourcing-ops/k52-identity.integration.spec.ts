import { draftConflicts } from './cn-identity';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K5.2 supplier identity', () => {
  it('checks both the directory and siblings and requires an explicit link for another model', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const opt = {
        ...f.company(),
        legalNameZh: f.supplierName,
        model: 'BD-5E',
        sourceChannel: '1688',
        sourceNote: 'https://shop.1688.com',
        quantity: 200,
        product: f.product,
        ...f.pricing,
        unitPriceCny: '4.6',
      };
      const send = (path: string, options: object[], channels = ['1688', 'ALIBABA']) =>
        f.api
          .post(path + '/submit-results')
          .set(f.cn.auth)
          .send({ expectedVersion: f.versions.get(path), sourcingChannelsUsed: channels, options });
      const second = { ...opt, unitPriceCny: '5', model: 'BD-6' };
      await send(taskPath, [opt, second]).expect(409);
      await send(taskPath, [opt, { ...second, linkedOption: 0, model: ' bd-5e ' }]).expect(409);
      await send(taskPath, [opt, { ...second, linkedOption: 0, legalNameZh: '其他企业' }]).expect(
        409,
      );
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      await send(taskPath, [opt, { ...second, linkedOption: 0 }]).expect(200);
      const rows = await f.prisma.warehouseQuoteHistory.findMany({
        where: { rfqId: id },
        orderBy: { supplierModel: 'asc' },
      });
      expect(rows.map((r) => r.supplierModel)).toEqual(['BD-5E', 'BD-6']);
      const supplierId = rows[0].warehouseSupplierId;
      expect(rows[1].warehouseSupplierId).toBe(supplierId);
      expect(rows[0].discoverySnapshot).toEqual({
        firstSourceChannel: '1688',
        account: 'external',
        searched: ['1688', 'ALIBABA'],
      });
      const search = '/api/v1/staff/cn-sourcing/suppliers';
      await f.api
        .get(search)
        .query({ identityCode: opt.unifiedSocialCreditCode })
        .set(f.buyer.auth)
        .expect(403);
      for (const query of [
        { identityName: f.supplierName.replace(/ /g, '') },
        { identityCode: opt.unifiedSocialCreditCode.toLowerCase() },
      ]) {
        const response = await f.api.get(search).query(query).set(f.cn.auth).expect(200);
        expect(response.body.items.map((s: { id: string }) => s.id)).toEqual([supplierId]);
      }
      const a = { ...opt, uid: 'a' };
      const b = { ...second, uid: 'b' };
      expect(
        await draftConflicts(f.prisma, [a, b, { ...b, uid: 'c', model: 'D', linkedUid: 'a' }]),
      ).toMatchObject([
        { warehouse: true, duplicate: false },
        { warehouse: true, duplicate: true },
        { warehouse: true, duplicate: false },
      ]);
      const next = await f.prepareQuote();
      await send(next.taskPath, [{ ...opt, contactName: '覆盖' }]).expect(409);
      await send(next.taskPath, [
        { ...opt, existingWarehouseSupplierId: supplierId, legalNameZh: '其他企业' },
      ]).expect(409);
      const linked = {
        existingWarehouseSupplierId: supplierId,
        sourceChannel: 'DIRECT_RECONTACT',
        quantity: 200,
        product: f.product,
        ...f.pricing,
        unitPriceCny: '8.30',
        model: opt.model,
      };
      await send(next.taskPath, [linked, { ...linked, unitPriceCny: '8.50' }], []).expect(409);
      await send(next.taskPath, [linked, { ...linked, model: second.model }], []).expect(200);
      const follow = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: next.id },
        include: { warehouseSupplier: true },
      });
      expect(follow.warehouseSupplier.contactName).toBe(opt.contactName);
      expect(follow.sourceChannel).toBe('DIRECT_RECONTACT');
      expect(follow.discoverySnapshot).toEqual({
        firstSourceChannel: '1688',
        account: 'external',
        searched: [],
      });
    } finally {
      await f.close();
    }
  }, 90000);
});
