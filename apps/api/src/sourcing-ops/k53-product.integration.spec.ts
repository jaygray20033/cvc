import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';
describeSourcingDb('K5.3 real product', () => {
  it('keeps drawing-only offers under review and shows actual details to the assigned VN officer', async () => {
    const f = await createSourcingFixture();
    try {
      const image = await f.photo(f.buyer.id);
      const id = await f.createRequest(f.category.id, { mediaFileIds: [image.id] });
      const path = f.vnPath(id);
      const claim = await f.api
        .post(path + '/claim')
        .set(f.vn.auth)
        .expect(200);
      const link = path + '/attachments/' + claim.body.customerOriginal.attachments[0].id;
      await f.api
        .post(link + '/approve-cn')
        .set(f.vn.auth)
        .send({
          confirmed: true,
          fileObjectId: image.id,
          taskId: null,
          proof: await f.inspect(link, 125),
        })
        .expect(200);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          ...f.sheet,
          normalizedSpecs: [],
          expectedVersion: await f.version(path, f.vn.auth),
          checklistState: fullChecklist,
        })
        .expect(200);
      const sent = await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: await f.version(path, f.vn.auth) })
        .expect(200);
      const task = f.cnPath(sent.body.dispatchedTask.id);
      const accepted = await f.api
        .post(task + '/accept')
        .set(f.cn.auth)
        .expect(200);
      expect(accepted.body.task.requirement.specifications).toEqual([]);
      const send = (details: string, specMatchStatus = 'NEEDS_REVIEW', product: object = {}) =>
        f.api
          .post(task + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: accepted.body.task.version,
            sourcingChannelsUsed: ['1688'],
            options: [
              {
                ...f.company(),
                legalNameZh: f.supplierName,
                sourceChannel: '1688',
                quantity: 200,
                ...f.pricing,
                unitPriceCny: '4.80',
                specMatchStatus,
                product: { ...f.product, values: [], details, ...product },
              },
            ],
          });
      const details = 'E27, 5 W, 3500 K';
      await send('未提供').expect(422);
      await send(details, 'EXACT_MATCH').expect(422);
      await send(details, 'NEEDS_REVIEW', { files: [] }).expect(422);
      await send(details, 'NEEDS_REVIEW', { confirmed: false }).expect(422);
      const result = await send(details).expect(200);
      expect(result.body.task.submittedQuotes[0].specMatchStatus).toBe('NEEDS_REVIEW');
      const candidates = await f.api
        .get(path + '/proposal-candidates')
        .set(f.vn.auth)
        .expect(200);
      expect(candidates.body[0]).toMatchObject({
        specMatchStatus: 'NEEDS_REVIEW',
        actualDetails: details,
      });
    } finally {
      await f.close();
    }
  }, 120000);
  it('checks the dispatched rows and private evidence in the quote transaction', async () => {
    const f = await createSourcingFixture();
    try {
      const rows = Array.from({ length: 9 }, (_, i) => ({
        key: 's' + i,
        labelVi: 'Thông số ' + i,
        labelZh: '规格' + i,
        valueZh: String(12 + i),
        valueVi: String(12 + i),
        unit: 'mm',
      }));
      const { taskPath, id } = await f.prepareQuote({ normalizedSpecs: rows });
      const p = { ...f.product, values: rows.map((r) => r.valueVi), brand: 'BD' };
      const send = (product: object | undefined, extra: object = {}) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: f.versions.get(taskPath),
            sourcingChannelsUsed: ['1688'],
            options: [
              {
                ...f.company(),
                legalNameZh: f.supplierName,
                sourceChannel: '1688',
                quantity: 200,
                ...f.pricing,
                unitPriceCny: '4.80',
                product,
                ...extra,
              },
            ],
          });
      for (const invalid of [
        undefined,
        { ...p, files: [] },
        { ...p, confirmed: false },
        { ...p, files: [await f.photo(f.buyer.id)] },
        { ...p, files: [{ ...p.files[0], group: 'video' }] },
        { ...p, values: p.values.slice(1) },
        { ...p, values: ['待确认', ...p.values.slice(1)] },
      ])
        await send(invalid).expect(422);
      await send({ ...p, link: 'javascript:alert(1)' }).expect(400);
      const changed = { ...p, values: ['30', ...p.values.slice(1)] };
      await send(changed).expect(422);
      const diff = { specMatchStatus: 'ALTERNATIVE', specDiffNotes: '30 instead of 12' };
      await send(changed, diff).expect(422);
      expect(await f.prisma.warehouseQuoteHistory.count({ where: { rfqId: id } })).toBe(0);
      const catalog = await f.photo(),
        video = await f.photo();
      await f.prisma.fileObject.update({
        where: { id: catalog.id },
        data: { declaredMime: 'application/pdf' },
      });
      await f.prisma.fileObject.update({
        where: { id: video.id },
        data: { declaredMime: 'video/mp4' },
      });
      await send({ ...p, files: [catalog] }).expect(422);
      await send(p, { quoteAttachmentFileIds: [p.files[0].id] }).expect(422);
      await send({
        ...p,
        files: Array.from({ length: 11 }, (_, i) => ({ ...p.files[0], id: 'photo-' + i })),
      }).expect(400);
      const offer = {
        ...changed,
        files: [
          ...p.files,
          { ...catalog, group: 'catalog', name: 'BD.pdf' },
          { ...video, group: 'video', name: 'BD.mp4' },
        ],
        alternative: 'BD-30',
        link: 'https://example.org/bd',
      };
      const result = await send(offer, diff).expect(200);
      expect(result.body.task.submittedQuotes[0].offeredProduct).toMatchObject(offer);
      expect(result.body.task.requirement.specifications[0].valueVi).toBe('12');
      const stored = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
        where: { rfqId: id },
      });
      expect(stored.offeredProduct).toMatchObject({ ...offer, requested: rows });
    } finally {
      await f.close();
    }
  }, 120000);
});
