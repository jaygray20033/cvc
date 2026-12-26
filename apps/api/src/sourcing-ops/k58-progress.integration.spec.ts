import { randomUUID } from 'node:crypto';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K5.8 draft progress', () => {
  it('recomputes each section and keeps a 100% offer eligible beside a 50% offer', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath } = await f.prepareQuote();
      const { title, ...product } = f.product;
      const { contactName, ...company } = f.company();
      const { moq, leadTimeDays, ...pricing } = f.pricing;
      const card = {
        ...company,
        ...pricing,
        product,
        uid: 'opt-1',
        mode: 'NEW',
        productName: title,
        model: 'A',
        legalNameZh: f.supplierName,
        industrialCluster: '',
        establishedYear: '',
        factoryScale: '',
        certificationsSummary: '',
        sourceChannel: '1688',
        sourceNotes: {},
        source1688Url: '',
        websiteUrl: '',
        supplierContactName: contactName,
        supplierContactPhone: '',
        businessLicenseFileId: null,
        businessLicenseName: '',
        businessCardFileId: null,
        businessCardName: '',
        legalVerificationConfirmed: false,
        unitPriceCny: '4.50',
        quantityRaw: '1000',
        moqRaw: String(moq),
        leadTimeDaysRaw: String(leadTimeDays),
        warrantyTerms: '',
        specMatchStatus: 'EXACT_MATCH',
        specDiffNotes: '',
        tieredPrices: [],
        quoteAttachmentFileIds: [],
        quoteFileNames: [],
      };
      const other = {
        ...card,
        uid: 'opt-2',
        legalNameZh: '另一家工厂',
        unifiedSocialCreditCode: f.company(1).unifiedSocialCreditCode,
        model: 'B',
        manualReview: { checked: ['contact', 'legal', 'specs'] },
        preliminaryPayment: { mode: 'DEPOSIT', depositPercent: '35' },
      };
      const save = (second: object, expectedVersion = f.versions.get(taskPath)) =>
        f.api
          .patch(taskPath + '/progress')
          .set(f.cn.auth)
          .send({
            expectedVersion,
            sourcingChannelsUsed: ['1688'],
            draft: { active: other.uid, cards: [card, second] },
          });
      await save({ ...other, percent: 100 }).expect(400);
      const res = await save(other).expect(200);
      const expected = [
        { uid: card.uid, ready: true, percent: 100, missing: { A: [], B: [], C: [], D: [] } },
        {
          uid: other.uid,
          ready: false,
          percent: 50,
          missing: {
            A: [],
            B: [],
            C: ['balanceTiming'],
            D: ['cn-check-price', 'cn-check-capacity', 'cn-check-terms'],
          },
        },
      ];
      expect(res.body.task.draft.progress).toEqual(expected);
      const read = await f.api.get(taskPath).set(f.cn.auth).expect(200);
      expect(read.body.task.draft.progress).toEqual(expected);
      const updated = await save(
        {
          ...other,
          preliminaryPayment: pricing.preliminaryPayment,
          manualReview: pricing.manualReview,
        },
        read.body.task.version,
      ).expect(200);
      expect(updated.body.task.draft.progress[1]).toMatchObject({ percent: 100, ready: true });
      await f.api
        .post('/api/v1/staff/sourcing-thread/' + taskPath.split('/').pop())
        .set(f.cn.auth)
        .send({ clientKey: randomUUID(), group: 'product', body: '请补充型号', attachments: [] })
        .expect(201);
      const blocked = await f.api.get(taskPath).set(f.cn.auth).expect(200);
      expect(blocked.body.task.draft.progress).toMatchObject([
        { percent: 100, ready: false },
        { percent: 100, ready: false },
      ]);
    } finally {
      await f.close();
    }
  });
});
