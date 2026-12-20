import { CN_SOURCING_CHANNELS } from '@cvc/shared';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('I2.1 internal supplier discovery', () => {
  it('J5.1 keeps checked channels separate from the actual sources and private notes', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      const checked = ['1688', 'ALIBABA', 'OTHER_B2B', 'FAIR_WECHAT'];
      const sourced = ['1688', 'FAIR_WECHAT'];
      const options = sourced.map((sourceChannel, index) => {
        const legalNameZh = f.supplierName + '-' + index;
        f.supplierNames.push(legalNameZh);
        return {
          legalNameZh,
          quantity: 200,
          unitPriceCny: '12.05',
          sourceChannel,
          sourceNote: 'private-discovery-' + sourceChannel,
        };
      });
      const draft = await f.api
        .patch(taskPath + '/progress')
        .set(f.cn.auth)
        .send({ sourcingChannelsUsed: [...checked, '1688'] })
        .expect(200);
      expect(draft.body.task.sourcingChannelsUsed).toEqual(checked);
      const submit = (second: object) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            sourcingChannelsUsed: [...checked, '1688'],
            cnResultNotes: 'private-search-summary',
            options: [options[0], second],
          });
      await submit({ ...options[1], sourceChannel: undefined }).expect(400);
      await submit({ ...options[1], sourceChannel: sourced }).expect(400);
      await submit({ ...options[1], sourceChannel: 'INDUSTRIAL_CLUSTER' }).expect(400);
      await submit({ ...options[1], sourceNote: 'a'.repeat(301) }).expect(400);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      const submitted = await submit(options[1]).expect(200);
      expect(submitted.body.task.sourcingChannelsUsed).toEqual(checked);
      const quotes = await f.prisma.warehouseQuoteHistory.findMany({ where: { rfqId: id } });
      expect(quotes).toHaveLength(2);
      for (const { sourceChannel, sourceNote } of options)
        expect(quotes).toContainEqual(expect.objectContaining({ sourceChannel, sourceNote }));
      await f.api.get(taskPath).set(f.buyer.auth).expect(403);
      await f.api
        .post(f.vnPath(id) + '/proposals')
        .set(f.vn.auth)
        .send({
          options: quotes.map((quote) => ({
            quoteId: quote.id,
            priceCny: '15',
            exchangeRate: '3500',
            notes: '',
            specs: [],
          })),
        })
        .expect(201);
      const buyerPath = '/api/v1/sourcing-requests/' + id;
      for (const path of [buyerPath, buyerPath + '/proposals', '/api/v1/notifications']) {
        const visible = await f.api.get(path).set(f.buyer.auth).expect(200);
        if (path.endsWith('/proposals')) expect(visible.body).toHaveLength(2);
        expect(visible.text).not.toMatch(
          /sourceChannel|sourceNote|firstSourceChannel|sourcingChannelsUsed|cnResultNotes|private-discovery-|private-search-summary|source1688Url|FAIR_WECHAT|OTHER_B2B/,
        );
      }
    } finally {
      await f.close();
    }
  }, 60000);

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
