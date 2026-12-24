import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('H7 VN/CN intake handoff', () => {
  it('J7.11 preserves LED specs, translates safe content and shares only individually reviewed files, including after dispatch', async () => {
    const f = await createSourcingFixture();
    try {
      const files = await Promise.all(
        [1, 2].map((n) =>
          f.prisma.fileObject.create({
            data: {
              ownerType: 'user',
              ownerId: f.buyer.id,
              purpose: 'general',
              bucket: 'cvc-private',
              s3Key: 'j711/' + f.key + '/' + n,
              declaredMime: 'image/jpeg',
              status: 'READY',
              scanStatus: 'CLEAN',
              sizeBytes: 123,
            },
          }),
        ),
      );
      const id = await f.createRequest(f.category.id, {
        productName: 'Đèn bulb kín nước',
        categoryBreadcrumbSnapshot: 'Đèn thành phẩm › Đèn LED',
        structuredSpecs: [
          { key: 'power', label: 'Công suất', value: '5W', unit: 'W' },
          { key: 'shell', label: 'Chất liệu vỏ', value: 'nhựa bọc nhôm' },
        ],
        mediaFileIds: files.map((file) => file.id),
        additionalRequirements: 'được in logo của cửa hàng lên',
      });
      const path = f.vnPath(id);
      const detail = (
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      expect(detail.customerOriginal.structuredSpecs).toHaveLength(2);
      const [one, two] = detail.customerOriginal.attachments;
      const specs = detail.intakeSheet.normalizedSpecs;
      expect(specs).toHaveLength(2);
      const preview = { normalizedProductNameVi: 'Đèn bulb kín nước', normalizedSpecs: specs };
      const suggestion = (
        await f.api
          .post(path + '/translate')
          .set(f.vn.auth)
          .send(preview)
          .expect(200)
      ).body;
      expect(suggestion.normalizedProductNameZh).toBe('防水球泡灯');
      expect(suggestion.normalizedSpecs[1].valueZh).toBe('塑包铝');
      expect(suggestion.internalNotesForCn).toContain('可印店铺标志');
      await f.api
        .post(path + '/translate')
        .set(f.cn.auth)
        .send(preview)
        .expect(403);
      const post = path + '/attachments/' + one.id;
      await f.api
        .get(post + '/download')
        .set(f.vn.auth)
        .expect(200);
      await f.api
        .get(post + '/download')
        .set(f.cn.auth)
        .expect(403);
      await f.api
        .post(post + '/approve-cn')
        .set(f.vn.auth)
        .send({ confirmed: true, fileObjectId: two.fileObjectId })
        .expect(403);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          expectedVersion: await f.version(path, f.vn.auth),
          ...f.sheet,
          ...preview,
          normalizedProductNameZh: null,
          checklistState: fullChecklist,
        })
        .expect(200);
      const dispatched = await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: await f.version(path, f.vn.auth) })
        .expect(200);
      const cn = f.cnPath(dispatched.body.dispatchedTask.id);
      await f.api
        .post(cn + '/accept')
        .set(f.cn.auth)
        .expect(200);
      const blocked = (await f.api.get(cn).set(f.cn.auth).expect(200)).body.task.requirement;
      expect(blocked.productNameZh).toBe('防水球泡灯');
      expect(blocked.specifications[0]).toMatchObject({ labelZh: '功率', valueVi: '5W' });
      expect(blocked.attachments).toHaveLength(0);
      const download = cn + '/attachments/' + one.id + '/download';
      await f.api.get(download).set(f.cn.auth).expect(403);
      await f.api
        .post(post + '/approve-cn')
        .set(f.vn.auth)
        .send({ confirmed: true, fileObjectId: one.fileObjectId })
        .expect(200);
      const accepted = (await f.api.get(cn).set(f.cn.auth).expect(200)).body.task.requirement;
      expect(accepted.attachments).toHaveLength(1);
      expect(accepted.awaitingReview).toBe(1);
      await f.api.get(download).set(f.cn.auth).expect(200);
      await f.api
        .get(download)
        .set((await f.user('sales', 'CN_SOURCING')).auth)
        .expect(403);
      await f.api
        .get(cn + '/attachments/' + two.id + '/download')
        .set(f.cn.auth)
        .expect(403);
    } finally {
      await f.close();
    }
  }, 45000);
  it('claims once, requires each checklist item and sends a PII-free handoff to CN01', async () => {
    const f = await createSourcingFixture();
    try {
      const other = await f.user('sales', 'VN_INTAKE');
      const id = await f.createRequest();
      const path = f.vnPath(id);
      const staff = [f.vn, other];
      const claims = await Promise.all(
        staff.map((actor) => f.api.post(path + '/claim').set(actor.auth)),
      );
      expect(claims.map(({ status }) => status).sort()).toEqual([200, 409]);
      const winner = staff[claims.findIndex(({ status }) => status === 200)];
      for (const item of Object.keys(fullChecklist)) {
        await f.api
          .patch(path)
          .set(winner.auth)
          .send({
            expectedVersion: await f.version(path, winner.auth),
            ...f.sheet,
            checklistState: { ...fullChecklist, [item]: false },
          })
          .expect(200);
        const rejection = await f.api
          .post(path + '/dispatch-cn')
          .set(winner.auth)
          .send({ expectedVersion: await f.version(path, winner.auth) })
          .expect(422);
        expect(rejection.body.code).toBe('INTAKE_CHECKLIST_INCOMPLETE');
      }
      expect(await f.prisma.cnSourcingTask.count({ where: { requestId: id } })).toBe(0);
      await f.api
        .patch(path)
        .set(winner.auth)
        .send({
          expectedVersion: await f.version(path, winner.auth),
          ...f.sheet,
          checklistState: fullChecklist,
        })
        .expect(200);
      const handoff = await f.api
        .post(path + '/dispatch-cn')
        .set(winner.auth)
        .send({ expectedVersion: await f.version(path, winner.auth) })
        .expect(200);
      expect(handoff.body.dispatchedTask.teamCode).toBe('CN01');
      await f.api.get(path).set(f.cn.auth).expect(403);
      const detail = await f.api
        .get(f.cnPath(handoff.body.dispatchedTask.id))
        .set(f.cn.auth)
        .expect(200);
      const response = JSON.stringify(detail.body);
      expect(response).toContain(f.sheet.normalizedProductNameZh);
      for (const [field, value] of Object.entries(f.privateContact)) {
        expect(response).not.toContain(field);
        expect(response).not.toContain(value);
      }
    } finally {
      await f.close();
    }
  }, 45_000);
});
