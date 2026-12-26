import { CN_VERIFICATIONS } from '@cvc/shared';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K5.7 internal assessment', () => {
  it('requires all six on each quote, preserving separate comments and one common handoff', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const review = {
        checked: CN_VERIFICATIONS,
        strengths: 'Giao nhanh',
        limitations: 'Ít màu',
        cautions: 'Kiểm tra mẫu',
        comment: 'Riêng A',
      };
      const first = {
        ...f.company(),
        ...f.pricing,
        legalNameZh: f.supplierName,
        model: 'A',
        sourceChannel: '1688',
        quantity: 200,
        product: f.product,
        unitPriceCny: '4.50',
        manualReview: review,
      };
      const second = {
        ...first,
        model: 'B',
        linkedOption: 0,
        manualReview: { checked: CN_VERIFICATIONS, comment: 'Riêng B' },
      };
      const send = (option: object) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            cnResultNotes: 'Bàn giao chung',
            sourcingChannelsUsed: ['1688'],
            options: [first, option],
          });
      await send({ ...second, manualReview: undefined }).expect(400);
      await send({ ...second, manualReview: { checked: CN_VERIFICATIONS.slice(0, 5) } }).expect(
        400,
      );
      await send({ ...second, manualReview: { checked: Array(6).fill('legal') } }).expect(400);
      await send({ ...first, manualReview: second.manualReview }).expect(400);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      const result = await send(second).expect(200);
      expect(result.body.task.cnResultNotes).toBe('Bàn giao chung');
      expect(result.body.task.submittedQuotes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ model: 'A', manualReview: review }),
          expect.objectContaining({ model: 'B', manualReview: second.manualReview }),
        ]),
      );
      const saved = await f.prisma.warehouseQuoteHistory.findMany({
        where: { rfqId: id },
        orderBy: { supplierModel: 'asc' },
        include: { warehouseSupplier: true },
      });
      expect(saved.map((r) => r.manualReview)).toEqual([review, second.manualReview]);
      expect(saved[0].warehouseSupplier.legalVerificationStatus).toBe('PENDING');
      const path = f.vnPath(id) + '/proposal-candidates';
      await f.api.get(path).set(f.buyer.auth).expect(403);
      const vn = await f.api.get(path).set(f.vn.auth).expect(200);
      expect(vn.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: saved[0].id, manualReview: review }),
          expect.objectContaining({ id: saved[1].id, manualReview: second.manualReview }),
        ]),
      );
    } finally {
      await f.close();
    }
  });
});
