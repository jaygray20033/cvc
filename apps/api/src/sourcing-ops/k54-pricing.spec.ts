import { cnQuoteToday } from '@cvc/shared';

import { cnSupplierOptionSubmissionSchema } from './cn-sourcing.dto';

const offer = {
  existingWarehouseSupplierId: 'supplier',
  sourceChannel: 'INTERNAL_DB',
  incoterms: 'EXW',
  leadTimeDays: 15,
  manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
  fulfillment: {
    sample: { available: true },
    packaging: { available: true },
    documents: { available: true },
  },
  deliveryPlace: 'Shanghai',
  preliminaryPayment: { mode: 'UNCONFIRMED' },
  quantity: 100,
  moq: 100,
  unit: '个',
  unitPriceCny: '04.5000',
  taxIncluded: true,
  validUntil: cnQuoteToday(),
};
const tier = { minQty: 100, maxQty: 200, unitPriceCny: '4.5' };
const parse = (patch: object) =>
  cnSupplierOptionSubmissionSchema.safeParse({ ...offer, ...patch }).success;

describe('K5.4 CN pricing', () => {
  it('allows no tiers and includes both endpoints, MOQ and expiry day', () => {
    expect(parse({})).toBe(true);
    for (const quantity of [100, 200]) expect(parse({ quantity, tieredPrices: [tier] })).toBe(true);
  });
  it('accepts ten tiers but not eleven', () => {
    const tiers = Array.from({ length: 11 }, (_, i) => ({
      ...tier,
      minQty: 100 + i,
      maxQty: 100 + i,
    }));
    expect(parse({ tieredPrices: tiers.slice(0, 10) })).toBe(true);
    expect(parse({ tieredPrices: tiers })).toBe(false);
  });
  it.each([
    { unitPriceCny: '0.0000' },
    { unitPriceCny: '-1' },
    { unitPriceCny: '4.50001' },
    { quantity: 0 },
    { quantity: 1.1 },
    { moq: undefined },
    { unit: undefined },
    { taxIncluded: null },
    { tieredPrices: [tier, { ...tier, minQty: 50, maxQty: 80 }] },
    {
      tieredPrices: [
        { ...tier, maxQty: null },
        { ...tier, minQty: 201, maxQty: null },
      ],
    },
    { tieredPrices: [{ ...tier, maxQty: 99 }] },
    { tieredPrices: [tier, { ...tier, minQty: 201, maxQty: null, unitPriceCny: '0' }] },
    { tieredPrices: [tier], unitPriceCny: '4.5001' },
    { tieredPrices: [tier, { ...tier, minQty: 202, maxQty: null }], quantity: 201 },
  ])('rejects invalid input %j', (patch) => expect(parse(patch)).toBe(false));
});
