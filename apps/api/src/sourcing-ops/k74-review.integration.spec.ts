import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K7.4 revision review', () => {
  it('saves only the VN draft, retains unchanged reviews and rechecks revoked or replaced files', async () => {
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
            options: [{ ...optionData, mediaFileIds: [keep.id, removed.id] }],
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
      const save = (body: object, user = f.vn) =>
        f.api
          .post(base + '/proposal-update-drafts')
          .set(user.auth)
          .send(body);
      await save(data, await f.user('sales', 'VN_INTAKE')).expect(403);
      await save({ ...data, option: { ...data.option, mediaFileIds: [removed.id] } }).expect(400);
      await save({ ...data, option: { ...data.option, notes: 'WeChat: private-contact' } }).expect(
        422,
      );
      const race = await Promise.all([save(data), save(data)]);
      expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
      const reopened = await read();
      expect(reopened.updateReview.draft).toEqual({
        option: data.option,
        extraSpecs: data.extraSpecs,
      });
      expect(reopened.approval.approved).toBeNull();
      expect(await customer()).toEqual(visible);
      await f.api
        .post(material(q.id, file.id) + '/review')
        .set(f.vn.auth)
        .send({ decision: 'SHARED', checks, sequence: 0 })
        .expect(403);
      await f.api
        .post(material(q.id, file.id) + '/review')
        .set(f.vn.auth)
        .send({ decision: 'INTERNAL', sequence: 0 })
        .expect(200);
      expect((await read()).approval.blocked).toBeNull();
      const pub = await f.prisma.sourcingRevision.findFirstOrThrow({
        where: { requestId: id, kind: 'PUBLICATION' },
      });
      await f.api
        .post(base + '/revisions/' + pub.id + '/files/' + keep.id + '/revoke')
        .set(f.vn.auth)
        .send({ target: 'BUYER', confirmed: true })
        .expect(200);
      const revoked = await read();
      expect(revoked.reviewFiles[0].decision).toBe('PENDING');
      await f.prisma.fileObject.update({
        where: { id: hidden.id },
        data: { sha256: 'a'.repeat(64) },
      });
      expect(
        (await read()).reviewFiles.find((r: { id: string }) => r.id === hidden.id).decision,
      ).toBe('PENDING');
      expect(revoked.updateReview.sent.mediaFileIds).toEqual([removed.id]);
      await save({ ...data, token: reopened.approval.token }).expect(409);
      await post({
        revisionId: q.handoffRevision.id,
        field: 'warrantyTerms',
        value: '36 tháng',
        checked: ['terms'],
      }).expect(201);
      expect((await read()).updateReview.draft).toBeUndefined();
      expect((await read()).reviewFiles[0].decision).toBe('PENDING');
      expect((await customer())[0].displayUnitPriceCny).toBe('15');
    } finally {
      await f.close();
    }
  });
});
