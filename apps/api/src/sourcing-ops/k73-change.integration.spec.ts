import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K7.3 after publication', () => {
  it('keeps buyer data frozen during a price-only update and a multi-row reply', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const option = (n: number) => ({
        ...f.company(n),
        legalNameZh: f.supplierName + n,
        product: f.product,
        tieredPrices: [{ minQty: 1, unitPriceCny: '4.5' }],
        ...f.pricing,
        warrantyTerms: '12 tháng',
        quantity: 200,
        unitPriceCny: '4.50',
        sourceChannel: '1688',
      });
      await f.api
        .post(taskPath + '/submit-results')
        .set(f.cn.auth)
        .send({
          expectedVersion: f.versions.get(taskPath),
          sourcingChannelsUsed: ['1688'],
          options: [option(0), option(1)],
        })
        .expect(200);
      const cn = async () =>
        (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task.submittedQuotes;
      const vn = async () =>
        (
          await f.api
            .get(f.vnPath(id) + '/proposal-candidates')
            .set(f.vn.auth)
            .expect(200)
        ).body;
      const [a, b] = await vn();
      const url = '/api/v1/staff/sourcing-thread/' + a.handoffRevision.taskId + '/handoff';

      const path = f.vnPath(id) + '/proposals';
      const draft = {
        quoteId: a.id,
        priceCny: '15',
        exchangeRate: '3500',
        terms: reviewedTerms,
        notes: '',
        specs: [],
      };
      await f.api
        .post(path)
        .set(f.vn.auth)
        .send(await f.approve(id, { reviewed: true, options: [draft] }))
        .expect(201);
      const buyer = async () =>
        (
          await f.api
            .get('/api/v1/sourcing-requests/' + id + '/proposals')
            .set(f.buyer.auth)
            .expect(200)
        ).body;
      const visible = await buyer();
      const post = (data: object, user = f.cn) => f.api.post(url).set(user.auth).send(data);
      const price = {
        action: 'confirm',
        field: 'unitPriceCny',
        value: '5.25',
        checked: ['price'],
        reason: 'Nhà máy đổi giá',
        revisionId: a.handoffRevision.id,
        confirmed: true,
      };
      expect((await vn())[0].updatedAfterPublication).toBe(false);
      await post({ ...price, value: '4.5000' }).expect(422);
      await post(price, f.vn).expect(403);
      await post(price).expect(201);
      const [next] = await vn();
      expect(next).toMatchObject({
        position: 0,
        sentToBuyer: true,
        updatedAfterPublication: true,
        unitPriceCny: '5.25',
        handoffRevision: { version: 2, optionId: a.handoffRevision.optionId },
      });
      expect(
        (await cn()).find((q: { id: string }) => q.id === next.id).tieredPrices[0].unitPriceCny,
      ).toBe('5.25');
      expect(await buyer()).toEqual(visible);
      const revisionId = next.handoffRevision.id;
      await post(
        { action: 'request', revisionId, reason: 'Kiểm tra thông số', field: 'productSpec' },
        f.vn,
      ).expect(201);
      const issueId = (await vn())[0].handoffRevision.pending.id;
      const removeId = f.product.files[0].id;
      const file = await f.photo();
      const reply = {
        action: 'confirm',
        field: 'productSpec',
        value: '250W',
        specIndex: 0,
        revisionId,
        issueId,
        reason: 'Nhà máy xác nhận',
        checked: ['terms', 'specs'],
        confirmed: true,
        additional: [
          { field: 'warrantyTerms', value: '30 tháng' },
          { field: 'productSpec', specName: 'IP', value: 'IP65' },
          { field: 'productFiles', removeId, value: removeId },
          { field: 'productFiles', file, value: file.id },
        ],
      };
      await post({ ...reply, checked: ['specs'] }).expect(422);
      await post({ ...reply, additional: [...reply.additional, reply.additional[0]] }).expect(422);
      await post({
        ...reply,
        additional: [
          ...reply.additional,
          { field: 'productFiles', removeId: file.id, value: file.id },
        ],
      }).expect(422);
      await post(reply).expect(201);
      await post(reply).expect(409);
      const [final, sibling] = await vn();
      expect(sibling).toEqual(b);
      expect(final).toMatchObject({
        sentToBuyer: true,
        updatedAfterPublication: true,
        warrantyTerms: '30 tháng',
        handoffRevision: {
          version: 3,
          pending: null,
          optionId: a.handoffRevision.optionId,
          extraSpecs: [{ name: 'IP', value: 'IP65' }],
        },
      });
      expect(final.handoffRevision.history[0].changes).toHaveLength(5);
      expect(final.reviewFiles).toEqual([
        expect.objectContaining({ id: file.id, decision: 'PENDING' }),
      ]);
      expect(
        (await cn()).find((q: { id: string }) => q.id === final.id).offeredProduct.values,
      ).toEqual(['250W']);
      expect(await buyer()).toEqual(visible);
      expect(
        await f.prisma.sourcingRevision.count({ where: { requestId: id, kind: 'PUBLICATION' } }),
      ).toBe(1);
    } finally {
      await f.close();
    }
  });
});
