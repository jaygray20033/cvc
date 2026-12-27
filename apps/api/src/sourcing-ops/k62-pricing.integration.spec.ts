import { quoteTotal, vnUnitPrice } from '@cvc/shared';

import {
  createSourcingFixture,
  describeSourcingDb,
  reviewedTerms,
} from './sourcing-integration-fixture';

it('uses half up at unit level before multiplying, including fractional VND', () => {
  expect(vnUnitPrice('0.0001', '50')).toBe('0.01');
  expect(vnUnitPrice('0.0001', '49')).toBeNull();
  expect(vnUnitPrice('99999999999999', '9999999999')).toBeNull();
  expect(quoteTotal(vnUnitPrice('1.005', '1')!, 3, 2)).toBe('3.03');
  expect(quoteTotal('19900', null, 2)).toBeNull();
  expect(quoteTotal(vnUnitPrice('5', '3980')!, 10000, 2)).toBe('199000000.00');
});
describeSourcingDb('K6.2 reviewed terms', () => {
  it('allows a VN lead to review an assigned offer and fixes the 10,000-unit estimate at publication', async () => {
    const f = await createSourcingFixture();
    try {
      const lead = await f.user('sales', 'VN_INTAKE_LEAD');
      const { id, taskPath } = await f.prepareQuote(
        { normalizedQuantity: 10000 },
        { quantity: 10000 },
      );
      await f.api
        .post(taskPath + '/submit-results')
        .set(f.cn.auth)
        .send({
          expectedVersion: f.versions.get(taskPath),
          sourcingChannelsUsed: ['1688'],
          options: [
            {
              ...f.company(),
              ...f.pricing,
              product: f.product,
              sourceChannel: '1688',
              legalNameZh: f.supplierName,
              quantity: 10000,
              unitPriceCny: '4.50',
            },
          ],
        })
        .expect(200);
      const [q] = (
        await f.api
          .get(f.vnPath(id) + '/proposal-candidates')
          .set(lead.auth)
          .expect(200)
      ).body;
      await f.api
        .post(f.vnPath(id) + '/proposals')
        .set(lead.auth)
        .send(
          await f.approve(
            id,
            {
              reviewed: true,
              options: [
                {
                  quoteId: q.id,
                  priceCny: '5',
                  exchangeRate: '3980',
                  terms: reviewedTerms,
                  notes: '',
                  specs: [],
                },
              ],
            },
            lead,
          ),
        )
        .expect(201);
      const revision = await f.prisma.sourcingRevision.findFirstOrThrow({
        where: { requestId: id, kind: 'PUBLICATION' },
      });
      expect(revision.fields).toMatchObject({ totalVnd: '199000000.00', demand: 10000 });
      expect(revision.approvedById).toBe(lead.id);
    } finally {
      await f.close();
    }
  });

  it('rejects invalid or unreviewed terms and freezes the approved offer without updating CN', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.quote('4.5');
      const old = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({ where: { rfqId: id } });
      const path = f.vnPath(id) + '/proposals';
      const terms = { ...reviewedTerms, moq: 100, leadTimeDays: 21, warrantyTerms: '30 tháng' };
      const item = {
        quoteId: old.id,
        priceCny: '5.0001',
        exchangeRate: '3950',
        terms,
        notes: 'Giao theo mẫu',
        specs: [],
      };
      const send = (patch: object, user = f.vn) =>
        f.api
          .post(path)
          .set(user.auth)
          .send({ reviewed: true, options: [{ ...item, ...patch }] });
      for (const patch of [
        { terms: undefined },
        { priceCny: '-1' },
        { exchangeRate: '' },
        { exchangeRate: '0' },
        ...[
          { paymentTerms: ' ' },
          { leadTimeDays: 0 },
          { deliveryConditions: '' },
          { warrantyTerms: '' },
          { confirmed: false },
        ].map((v) => ({ terms: { ...terms, ...v } })),
      ])
        await send(patch).expect(400);
      await send({ terms: { ...terms, moq: 201 } }).expect(422);
      await send({ terms: { ...terms, paymentTerms: 'WeChat: secret-account' } }).expect(422);
      await send({ priceCny: '0.0001', exchangeRate: '1' }).expect(422);
      await send({}, await f.user('sales', 'VN_INTAKE')).expect(409);
      await f.prisma.warehouseAccess.create({
        data: { userId: f.vn.id, contacts: true, costs: false, exportExcel: false },
      });
      await send({}).expect(403);
      expect(await f.prisma.sourcingOptionProposal.count({ where: { requestId: id } })).toBe(0);
      await f.prisma.warehouseAccess.update({ where: { userId: f.vn.id }, data: { costs: true } });
      const confirmed = await f.approve(id, { options: [item] });
      await f.api
        .post(f.vnPath(id) + '/proposals')
        .set(f.vn.auth)
        .send({ ...confirmed, reviewed: true })
        .expect(201);
      const [row] = (
        await f.api
          .get('/api/v1/sourcing-requests/' + id + '/proposals')
          .set(f.buyer.auth)
          .expect(200)
      ).body;
      expect(row).toMatchObject({
        displayUnitPriceVnd: '19750.4',
        moq: 100,
        leadTimeDays: 21,
        incoterms: 'FOB',
        warrantyTerms: '30 tháng',
        paymentTerms: terms.paymentTerms,
        deliveryConditions: terms.deliveryConditions,
        cvcAdvisorNotes: item.notes,
      });
      expect(row).not.toHaveProperty('exchangeRateUsed');
      expect(row).not.toHaveProperty('unitPriceCny');
      const frozen = await f.prisma.sourcingRevision.findFirstOrThrow({
        where: { requestId: id, kind: 'PUBLICATION' },
      });
      expect(frozen.fields).toMatchObject({ terms, totalVnd: '3950080.00', demand: 200 });
      expect(frozen.exchangeRateVnd?.toString()).toBe('3950');
      expect(await f.prisma.warehouseQuoteHistory.findUnique({ where: { id: old.id } })).toEqual(
        old,
      );
    } finally {
      await f.close();
    }
  });
});
