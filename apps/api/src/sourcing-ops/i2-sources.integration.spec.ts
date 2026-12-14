import { CN_SOURCING_CHANNELS } from '@cvc/shared';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('I2.1 internal supplier discovery', () => {
  it('requires explicit sources and keeps each channel, note and author on the right quote', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const basic = { legalNameZh: f.supplierName, quantity: 200, unitPriceCny: '22.00' };
      const submit = (options: object[], sourcingChannelsUsed: readonly string[] = ['1688']) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({ options, sourcingChannelsUsed });
      await submit([basic]).expect(400);
      await submit([{ ...basic, sourceChannel: 'UNKNOWN' }]).expect(400);
      await submit([{ ...basic, sourceChannel: 'ALIBABA' }]).expect(400);
      await submit([{ ...basic, sourceChannel: 'INTERNAL_DB' }], ['INTERNAL_DB']).expect(400);
      await submit([
        { ...basic, sourceChannel: '1688', quoteAttachmentFileIds: ['not-owned'] },
      ]).expect(422);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      const existing = await f.prisma.warehouseSupplier.create({
        data: { legalNameZh: f.supplierName },
      });
      const options = CN_SOURCING_CHANNELS.map((sourceChannel) => {
        const legalNameZh = f.supplierName + '-' + sourceChannel;
        if (sourceChannel !== 'INTERNAL_DB') f.supplierNames.push(legalNameZh);
        return {
          ...basic,
          sourceChannel,
          sourceNote: 'internal-' + sourceChannel,
          ...(sourceChannel === 'INTERNAL_DB'
            ? { existingWarehouseSupplierId: existing.id, legalNameZh: undefined }
            : { legalNameZh }),
        };
      });
      await submit(options, CN_SOURCING_CHANNELS).expect(200);
      const path = f.vnPath(id) + '/proposal-candidates';
      await f.api.get(path).set(f.buyer.auth).expect(403);
      await f.api.get(path).set(f.cn.auth).expect(403);
      const response = await f.api.get(path).set(f.vn.auth).expect(200);
      expect(response.body).toHaveLength(6);
      for (const option of options) {
        expect(response.body).toContainEqual(
          expect.objectContaining({
            sourceChannel: option.sourceChannel,
            sourceNote: option.sourceNote,
            quotedByUserId: f.cn.id,
            quotedAt: expect.any(String),
            cnTaskId: taskPath.split('/').pop(),
            warehouseSupplier: { legalNameZh: option.legalNameZh ?? f.supplierName },
          }),
        );
      }
    } finally {
      await f.close();
    }
  }, 60000);
});
