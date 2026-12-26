import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('I5.1 admin → VN → CN → supplier warehouse', () => {
  it('keeps the original deadline and three distinct sources without a deal or a duplicate submission', async () => {
    const f = await createSourcingFixture();
    const db = f.prisma;
    const teams = '/api/v1/admin/sourcing-teams';
    const code = 'CN' + (100000 + (Number.parseInt(f.key.slice(0, 5), 16) % 900000));
    let created = false;
    try {
      const admin = await f.user('admin');
      await db.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
      const member = await f.user('sales', 'CN_SOURCING');
      await f.api
        .post(teams)
        .set(admin.auth)
        .send({ code, nameVi: f.key, nameZh: f.key, nameEn: f.key, isActive: true })
        .expect(201);
      created = true;
      const registry = await f.api.get(teams).set(admin.auth).expect(200);
      const staff: { id: string; updatedAt: string }[] = registry.body.staff;
      await f.api
        .put(teams + '/members/' + member.id)
        .set(admin.auth)
        .send({ codes: [code], updatedAt: staff.find((row) => row.id === member.id)?.updatedAt })
        .expect(200);
      const category = await f.api
        .post('/api/v1/admin/categories')
        .set(admin.auth)
        .send({ name: 'I51 ' + f.key, slug: 'i51-' + f.key, cnTeamCode: code })
        .expect(201);
      const categoryId: string = category.body.id;
      f.extraCategoryIds.push(categoryId);
      const id = await f.createRequest(categoryId);
      const path = f.vnPath(id);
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
          confirmedCategoryId: categoryId,
          targetCnTeamCode: undefined,
          checklistState: fullChecklist,
        })
        .expect(200);
      const dispatch = await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: await f.version(path, f.vn.auth) })
        .expect(200);
      expect(dispatch.body.dispatchedTask.teamCode).toBe(code);
      const sheet = await db.sourcingIntakeSheet.findUniqueOrThrow({
        where: { requestId: id },
        include: { request: { select: { createdAt: true } } },
      });
      expect(sheet.slaDueAt.getTime() - sheet.request.createdAt.getTime()).toBe(48 * 3600000);
      const task = f.cnPath(dispatch.body.dispatchedTask.id);
      await f.api.get(task).set(f.cn.auth).expect(403);
      const cn = await f.api.get(task).set(member.auth).expect(200);
      for (const contact of Object.values(f.privateContact)) expect(cn.text).not.toContain(contact);
      await f.api
        .post(task + '/accept')
        .set(member.auth)
        .expect(200);
      const older = await db.warehouseSupplier.create({
        data: {
          ...f.company(),
          legalNameZh: f.supplierName,
          firstSourceChannel: 'FAIR_WECHAT',
          supplierId: (await f.registeredSupplier()).supplierId,
        },
      });
      const names = [f.supplierName + '甲', f.supplierName + '乙'];
      f.supplierNames.push(...names);
      const channels = ['INTERNAL_DB', '1688', 'ALIBABA'];
      const product = { ...f.product, files: [await f.photo(member.id)] };
      const options = channels.map((sourceChannel, i) => ({
        ...f.company(i),
        product,
        sourceChannel,
        sourceNote: 'i51-private-' + f.key,
        quantity: 200,
        ...f.pricing,
        unitPriceCny: ['24.3121', '19.2782', '21.9253'][i],
        ...(i === 0 ? { existingWarehouseSupplierId: older.id } : { legalNameZh: names[i - 1] }),
      }));
      f.versions.set(task, await f.version(task, member.auth));
      const submit = () =>
        f.api
          .post(task + '/submit-results')
          .set(member.auth)
          .send({ expectedVersion: f.versions.get(task), sourcingChannelsUsed: channels, options });
      await submit().expect(200);
      await submit().expect(409);
      const quotes = await db.warehouseQuoteHistory.findMany({
        where: { rfqId: id },
        include: { warehouseSupplier: true },
      });
      expect(quotes).toHaveLength(3);
      expect(new Set(quotes.map((q) => q.warehouseSupplierId)).size).toBe(3);
      for (const opt of options) {
        const row = quotes.find((q) => q.sourceChannel === opt.sourceChannel);
        expect(row?.unitPriceCny.toString()).toBe(opt.unitPriceCny);
        expect(row?.warehouseSupplier.firstSourceChannel).toBe(
          opt.sourceChannel === 'INTERNAL_DB' ? 'FAIR_WECHAT' : opt.sourceChannel,
        );
      }
      const candidates = path + '/proposal-candidates';
      await f.api.get(candidates).set(f.buyer.auth).expect(403);
      const result = await f.api.get(candidates).set(f.vn.auth).expect(200);
      expect(result.body).toHaveLength(3);
      expect(await db.dealRoom.count({ where: { sourcingRequestId: id } })).toBe(0);
    } finally {
      try {
        if (created) await db.cnSourcingTeam.delete({ where: { code } });
      } finally {
        await f.close();
      }
    }
  }, 60000);
});
