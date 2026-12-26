import { balancePercent, CN_BALANCE_TIMINGS, SOURCING_INCOTERMS } from '@cvc/shared';

import { cnSupplierOptionSubmissionSchema } from './cn-sourcing.dto';

const deposit = { mode: 'DEPOSIT', depositPercent: '35', balanceTiming: 'AFTER_INSPECTION' };
const offer = {
  existingWarehouseSupplierId: 'supplier',
  sourceChannel: 'INTERNAL_DB',
  quantity: 100,
  moq: 1,
  unit: '个',
  unitPriceCny: '4.50',
  taxIncluded: true,
  validUntil: '2099-01-01',
  incoterms: 'DAP',
  manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
  fulfillment: {
    sample: { available: true },
    packaging: { available: true },
    documents: { available: true },
  },
  deliveryPlace: '上海',
  leadTimeDays: 15,
  preliminaryPayment: deposit,
};
const valid = (patch: object) =>
  cnSupplierOptionSubmissionSchema.safeParse({ ...offer, ...patch }).success;

describe('K5.5 preliminary terms', () => {
  it('accepts six trade terms, four balance timings and five explicit payment modes', () => {
    expect(SOURCING_INCOTERMS).toEqual(['EXW', 'FOB', 'CIF', 'DDP', 'FCA', 'DAP']);
    for (const incoterms of SOURCING_INCOTERMS) expect(valid({ incoterms })).toBe(true);
    for (const balanceTiming of CN_BALANCE_TIMINGS)
      expect(valid({ preliminaryPayment: { ...deposit, balanceTiming } })).toBe(true);
    for (const preliminaryPayment of [
      { mode: 'PREPAID' },
      { mode: 'UNCONFIRMED' },
      { mode: 'OTHER', description: '分批支付' },
      { mode: 'DEFERRED', creditDays: 1 },
    ])
      expect(valid({ preliminaryPayment })).toBe(true);
    expect(balancePercent('35')).toBe('65');
    expect(balancePercent('99.9999')).toBe('0.0001');
    expect(balancePercent('0.01')).toBe('99.99');
  });
  it.each([
    { leadTimeDays: 0 },
    { leadTimeDays: 1.5 },
    { leadTimeDays: undefined },
    { deliveryPlace: '  ' },
    { incoterms: 'CFR' },
    { incoterms: undefined },
    { preliminaryPayment: undefined },
  ])('rejects %j', (patch) => expect(valid(patch)).toBe(false));
  it.each([
    { mode: '' },
    { mode: 'UNCONFIRMED', creditDays: 10 },
    { mode: 'PREPAID', depositPercent: '30' },
    { ...deposit, balanceTiming: undefined },
    { ...deposit, balanceTiming: 'UNKNOWN' },
    ...['0', '0.0000', '-1', '100', '101', '1e1', ''].map((depositPercent) => ({
      ...deposit,
      depositPercent,
    })),
    ...[-1, 0, 1.5, '5'].map((creditDays) => ({ mode: 'DEFERRED', creditDays })),
    { mode: 'OTHER', description: ' ' },
    { mode: 'OTHER' },
  ])('rejects payment %j', (preliminaryPayment) =>
    expect(valid({ preliminaryPayment })).toBe(false),
  );
});
