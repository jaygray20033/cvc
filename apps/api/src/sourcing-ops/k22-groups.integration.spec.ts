import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('K2.2 intake groups', () => {
  it('retains the original and unrelated confirmations, requires confirmation before manual routing', async () => {
    const f = await createSourcingFixture();
    try {
      const child = await f.prisma.category.create({
        data: { parentId: f.category.id, name: 'LED', slug: 'led-' + f.key, cnTeamCode: 'CN01' },
      });
      f.extraCategoryIds.push(child.id);
      const id = await f.createRequest(child.id, {
        structuredSpecs: [{ key: 'power', label: 'Công suất', value: '5', unit: 'W' }],
      });
      const path = f.vnPath(id);
      await f.api
        .post(path + '/claim')
        .set(f.vn.auth)
        .expect(200);
      const patch = async (fields: Record<string, unknown>, status = 200) =>
        (
          await f.api
            .patch(path)
            .set(f.vn.auth)
            .send({ expectedVersion: await f.version(path, f.vn.auth), ...fields })
            .expect(status)
        ).body;
      const first = await patch({ checklistState: fullChecklist });
      expect(first.intakeSheet).toMatchObject({
        confirmedCategoryId: child.id,
        targetCnTeamCode: 'CN01',
        normalizedQuantity: 200,
        normalizedSpecs: [{ labelVi: 'Công suất', valueVi: '5', unit: 'W' }],
      });
      await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: first.intakeSheet.version, targetCnTeamCode: 'CN02' })
        .expect(422);
      await patch({ targetCnTeamCode: 'CN02' }, 422);
      for (const [fields, flag] of [
        [{ targetCnTeamCode: 'CN02', teamChangeConfirmed: true }, 'hasClearProductAndCategory'],
        [{ normalizedQuantity: 210 }, 'hasConfirmedPurchaseDemand'],
        [{ normalizedSpecs: [] }, 'hasSufficientSpecsOrSample'],
        [{ internalNotesForCn: 'IP65' }, 'hasSufficientSpecsOrSample'],
      ] as const) {
        const result = await patch({ ...fields, checklistState: fullChecklist });
        expect(result.intakeSheet.checklistState).toEqual({ ...fullChecklist, [flag]: false });
        expect(result.customerOriginal).toEqual(first.customerOriginal);
        await patch({ checklistState: fullChecklist });
      }
      expect((await patch({ normalizedQuantity: 210 })).intakeSheet).toMatchObject({
        checklistState: fullChecklist,
        normalizedSpecs: [],
        targetCnTeamCode: 'CN02',
      });
    } finally {
      await f.close();
    }
  }, 60000);
});
