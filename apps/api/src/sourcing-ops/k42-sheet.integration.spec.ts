import { cnReferenceLinks } from './sourcing-data-access';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

it('keeps only unambiguous technical HTTP links', () => {
  expect(
    cnReferenceLinks([
      'https://example.org/a',
      'javascript:alert(1)',
      'https://abc@example.org/a',
      'https://example.org/%0Dfoo',
      'https://example.org/%2540',
      'http:example.org',
      'https://example.org/%E0%A4',
    ]),
  ).toEqual(['https://example.org/a']);
});

describeSourcingDb('K4.2 approved CN sheet', () => {
  it('keeps the approved values after changes to the original and excludes buyer details from the entire response', async () => {
    const f = await createSourcingFixture();
    try {
      const customer = {
        contactFullName: 'Private Person',
        companyName: 'BuyerSecretLtd',
        ...f.privateContact,
      };
      const url = 'https://example.org/LED';
      const { id, taskPath } = await f.prepareQuote(
        {},
        {
          ...customer,
          targetUnitPrice: 4.5,
          targetCurrency: 'CNY',
          referenceLinks: [
            url,
            'https://example.org/Private%20Person',
            'https://example.org/BuyerSecretLtd',
          ],
        },
      );
      const sent = (await f.api.get(f.vnPath(id)).set(f.vn.auth).expect(200)).body
        .dispatchedHandoff;
      expect(sent).toMatchObject({
        targetUnitPrice: '4.5',
        targetCurrency: 'CNY',
        referenceLinks: [url],
      });
      await f.prisma.sourcingRequest.update({
        where: { id },
        data: {
          targetUnitPrice: '888',
          targetCurrency: 'USD',
          referenceLinks: ['https://example.org/BuyerSecretLtd'],
        },
      });
      const { body } = await f.api.get(taskPath).set(f.cn.auth).expect(200);
      for (const privateValue of Object.values(customer))
        expect(JSON.stringify(body)).not.toContain(privateValue);
      const {
        productNameVi,
        productNameZh,
        quantity,
        unit,
        specifications,
        technicalNotesForCn,
        referenceLinks,
        targetUnitPrice,
        targetCurrency,
      } = sent;
      expect(body.task.requirement).toMatchObject({
        productNameVi,
        productNameZh,
        quantity,
        unit,
        specifications,
        technicalNotesForCn,
        referenceLinks,
        targetUnitPrice,
        targetCurrency,
      });
      expect(body.task.acceptedAt).toBeTruthy();
      expect(body.task.sla.slaDueAt).toEqual(sent.slaDueAt);
      expect(body.task.submittedQuotes).toEqual([]);
    } finally {
      await f.close();
    }
  }, 120000);
});
