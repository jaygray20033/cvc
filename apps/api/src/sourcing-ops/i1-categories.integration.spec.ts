import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('I1.2 category management', () => {
  it('prevents cycles, routes new requests independently, hides and restores a child', async () => {
    const f = await createSourcingFixture();
    try {
      const admin = await f.user('admin');
      const url = '/api/v1/admin/categories';
      const parent = f.category.id;
      const body = {
        name: 'Con ' + f.key,
        slug: 'child-' + f.key,
        nameZh: '陶瓷',
        parentId: parent,
        cnTeamCode: 'CN01',
      };
      await f.api.post(url).set(f.vn.auth).send(body).expect(403);
      await f.api
        .post(url)
        .set(admin.auth)
        .send({ ...body, cnTeamCode: 'CN00' })
        .expect(400);
      const created = await f.api.post(url).set(admin.auth).send(body).expect(201);
      const id: string = created.body.id;
      f.extraCategoryIds.push(id);
      const edit = (categoryId: string, input: object) =>
        f.api
          .put(url + '/' + categoryId)
          .set(admin.auth)
          .send(input);
      await edit(id, { parentId: id }).expect(422);
      await edit(parent, { parentId: id }).expect(422);
      await edit(parent, { hidden: true }).expect(409);
      await edit(id, { slug: f.category.slug }).expect(409);
      await f.api
        .get(url + '/manage')
        .set(f.buyer.auth)
        .expect(403);
      const categories = await f.api
        .get(url + '/manage')
        .set(admin.auth)
        .expect(200);
      expect(categories.body.items).toContainEqual(expect.objectContaining(body));
      const checkPublic = async (visible: boolean) => {
        const result = await f.api.get('/api/v1/public/categories').expect(200);
        const item = (result.body as { id: string }[]).find((row) => row.id === id);
        if (visible) {
          expect(item).toMatchObject({ parentId: parent, nameZh: '陶瓷' });
          expect(item).not.toHaveProperty('cnTeamCode');
        } else expect(item).toBeUndefined();
      };
      await checkPublic(true);
      const first = await f.createRequest(id);
      await edit(id, { updatedAt: created.body.updatedAt, cnTeamCode: 'CN02' }).expect(200);
      await edit(id, { updatedAt: created.body.updatedAt, cnTeamCode: 'CN03' }).expect(409);
      const second = await f.createRequest(id);
      for (const [requestId, team] of [
        [first, 'CN01'],
        [second, 'CN02'],
      ] as const) {
        const path = f.vnPath(requestId);
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200);
        await f.api
          .patch(path)
          .set(f.vn.auth)
          .send({
            expectedVersion: await f.version(path, f.vn.auth),
            ...f.sheet,
            targetCnTeamCode: undefined,
            confirmedCategoryId: id,
            checklistState: fullChecklist,
          })
          .expect(200);
        const response = await f.api
          .post(path + '/dispatch-cn')
          .set(f.vn.auth)
          .send({ expectedVersion: await f.version(path, f.vn.auth) })
          .expect(200);
        expect(response.body.dispatchedTask.teamCode).toBe(team);
      }
      await edit(id, { hidden: true }).expect(200);
      await checkPublic(false);
      await edit(id, { hidden: false, cnTeamCode: null }).expect(200);
      await checkPublic(true);
      const third = await f.createRequest();
      await f.api
        .post(f.vnPath(third) + '/claim')
        .set(f.vn.auth)
        .expect(200);
      const changed = await f.api
        .patch(f.vnPath(third))
        .set(f.vn.auth)
        .send({
          expectedVersion: await f.version(f.vnPath(third), f.vn.auth),
          confirmedCategoryId: id,
        })
        .expect(200);
      expect(changed.body.intakeSheet.targetCnTeamCode).toBeNull();
    } finally {
      await f.close();
    }
  }, 60000);
});
