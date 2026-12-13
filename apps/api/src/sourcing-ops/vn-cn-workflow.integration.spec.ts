import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('H7 VN/CN intake handoff', () => {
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
            ...f.sheet,
            checklistState: { ...fullChecklist, [item]: false },
          })
          .expect(200);
        const rejection = await f.api
          .post(path + '/dispatch-cn')
          .set(winner.auth)
          .send({})
          .expect(422);
        expect(rejection.body.code).toBe('INTAKE_CHECKLIST_INCOMPLETE');
      }
      expect(await f.prisma.cnSourcingTask.count({ where: { requestId: id } })).toBe(0);
      await f.api
        .patch(path)
        .set(winner.auth)
        .send({ ...f.sheet, checklistState: fullChecklist })
        .expect(200);
      const handoff = await f.api
        .post(path + '/dispatch-cn')
        .set(winner.auth)
        .send({})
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
