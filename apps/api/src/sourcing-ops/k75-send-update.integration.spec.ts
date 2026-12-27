import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K7.5 separate publication', () => {
  it('requires reapproval and atomically replaces only one published option', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const keep = f.product.files[0],
        removed = await f.photo(),
        hidden = await f.photo();
      const option = (n: number) => ({
        ...f.company(n),
        legalNameZh: f.supplierName + n,
        product: { ...f.product, files: [keep, removed, hidden] },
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

      const base = f.vnPath(id);
      const read = async () =>
        (
          await f.api
            .get(base + '/proposal-candidates')
            .set(f.vn.auth)
            .expect(200)
        ).body[0];
      const a = await read();
      const b = (await f.api.get(base + '/proposal-candidates').set(f.vn.auth)).body[1];
      const material = (quoteId: string, fileId: string) =>
        base + '/quotes/' + quoteId + '/materials/' + fileId;
      const checks = { contact: true, cost: true, source: true, identity: true, internal: true };
      for (const file of [keep, removed]) {
        const path = material(a.id, file.id);
        await f.api
          .post(path + '/review')
          .set(f.vn.auth)
          .send({ decision: 'SHARED', checks, sequence: 0, proof: await f.inspect(path, 125) })
          .expect(200);
      }
      const optionData = {
        quoteId: a.id,
        priceCny: '15',
        exchangeRate: '3500',
        terms: reviewedTerms,
        notes: '',
        specs: [],
      };
      await f.api
        .post(base + '/proposals')
        .set(f.vn.auth)
        .send(
          await f.approve(id, {
            reviewed: true,
            options: [
              { ...optionData, mediaFileIds: [keep.id, removed.id] },
              { ...optionData, quoteId: b.id },
            ],
          }),
        )
        .expect(201);
      const customer = async () =>
        (
          await f.api
            .get('/api/v1/sourcing-requests/' + id + '/proposals')
            .set(f.buyer.auth)
            .expect(200)
        ).body;
      const visible = await customer();
      const file = { ...(await f.photo()), replaceId: removed.id };
      const post = (data: object) =>
        f.api
          .post('/api/v1/staff/sourcing-thread/' + a.handoffRevision.taskId + '/handoff')
          .set(f.cn.auth)
          .send({ action: 'confirm', reason: 'Nhà máy cập nhật', confirmed: true, ...data });
      await post({
        revisionId: a.handoffRevision.id,
        field: 'productFiles',
        value: file.id,
        file,
        checked: ['specs', 'price'],
        additional: [{ field: 'unitPriceCny', value: '5' }],
      }).expect(201);
      const q = await read();
      expect(q.updateReview).toMatchObject({
        sourceVersion: 1,
        sent: { priceCny: '15' },
        removed: [removed.id],
      });
      expect(q.reviewFiles).toEqual([
        expect.objectContaining({ id: keep.id, decision: 'SHARED' }),
        expect.objectContaining({ id: file.id, decision: 'PENDING' }),
        expect.objectContaining({ id: hidden.id, decision: 'INTERNAL' }),
      ]);
      expect(q.approval.blocked).toBe('files');
      const data = {
        token: q.approval.token,
        option: { ...optionData, quoteId: q.id, priceCny: '18', notes: 'Giao mẫu' },
        extraSpecs: [{ name: 'Công suất', value: '250W' }],
      };

      const sheet = () =>
        f.prisma.sourcingIntakeSheet.findUniqueOrThrow({ where: { requestId: id } });
      const first = (await sheet()).proposalsPublishedAt;
      const confirm = { company: true, product: true, pricing: true, security: true };
      const send = (body: object, user = f.vn) =>
        f.api
          .post(base + '/proposal-updates')
          .set(user.auth)
          .send(body);
      const approve = (body: object) =>
        f.api
          .post(base + '/proposal-update-approvals')
          .set(f.vn.auth)
          .send(body);
      const payload = (row: typeof q) => ({ ...data, token: row.approval.token, checks: confirm });
      await approve(payload(q)).expect(409);
      await f.api
        .post(material(q.id, file.id) + '/review')
        .set(f.vn.auth)
        .send({ decision: 'INTERNAL', sequence: 0 })
        .expect(200);
      const clean = await read();
      await approve({ ...payload(clean), checks: { ...confirm, security: false } }).expect(400);
      await approve(payload(clean)).expect(201);
      const ready = await read();
      expect(ready.updateReview.ready).toBe(true);
      expect(ready.approval.approved.mediaFileIds).toEqual([keep.id]);
      const command = { quoteId: q.id, confirmed: true, token: ready.approval.token };
      await send({ ...command, confirmed: false }).expect(400);
      await send({ ...command, priceCny: '100' }).expect(400);
      await send(command, await f.user('sales', 'VN_INTAKE')).expect(409);
      expect(await customer()).toEqual(visible);
      await f.api
        .post(base + '/proposal-update-drafts')
        .set(f.vn.auth)
        .send({ ...data, token: command.token })
        .expect(201);
      await send(command).expect(409);
      const edited = await read();
      expect(edited.updateReview.ready).toBe(false);
      await approve(payload(edited)).expect(201);
      const final = { ...command, token: (await read()).approval.token };
      expect(await customer()).toEqual(visible);
      const race = await Promise.all([send(final), send(final)]);
      expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
      const updated = await customer();
      expect(updated).toHaveLength(2);
      expect(updated[1]).toEqual(visible[1]);
      expect(updated[0].id).not.toBe(visible[0].id);
      expect(updated[0]).toMatchObject({
        optionCode: '01',
        displayUnitPriceCny: '18',
        displayUnitPriceVnd: '63000',
        mediaFileIds: [keep.id],
        specComparisonRows: [{ label: 'Công suất', offered: '250W' }],
      });
      expect((await sheet()).proposalsPublishedAt).toEqual(first);
      expect((await read()).updatedAfterPublication).toBe(false);
      expect(
        await f.prisma.notification.count({
          where: {
            userId: f.buyer.id,
            event: 'sourcing.proposals_published',
            body: { contains: 'NCC 01' },
          },
        }),
      ).toBe(1);
      await post({
        revisionId: q.handoffRevision.id,
        field: 'warrantyTerms',
        value: '36 tháng',
        checked: ['terms'],
      }).expect(201);
      const next = await read();
      const nextBody = {
        ...payload(next),
        option: { ...data.option, quoteId: next.id, priceCny: '19' },
      };
      await approve(nextBody).expect(201);
      const waiting = await read();
      await f.api
        .post('/api/v1/staff/sourcing-thread/' + a.handoffRevision.taskId + '/handoff')
        .set(f.vn.auth)
        .send({
          action: 'request',
          field: 'warrantyTerms',
          reason: 'Kiểm tra lại bảo hành',
          revisionId: next.handoffRevision.id,
        })
        .expect(201);
      const held = await read();
      expect(held.approval.blocked).toBe('issue');
      await approve({ ...nextBody, token: held.approval.token }).expect(409);
      await send({ ...command, quoteId: next.id, token: waiting.approval.token }).expect(409);
      expect(await customer()).toEqual(updated);
      await post({
        revisionId: next.handoffRevision.id,
        issueId: held.handoffRevision.pending.id,
        field: 'warrantyTerms',
        value: '40 tháng',
        checked: ['terms'],
      }).expect(201);
      const buyerPath = '/api/v1/sourcing-requests/' + id + '/proposals/';
      await f.api
        .post(buyerPath + visible[0].id + '/select')
        .set(f.buyer.auth)
        .expect(404);
      await f.api
        .post(buyerPath + updated[0].id + '/select')
        .set(f.buyer.auth)
        .expect(200);
      await send(final).expect(409);
    } finally {
      await f.close();
    }
  });
});
