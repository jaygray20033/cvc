import { expect, it } from 'vitest';

import { evaluatePricing } from '../features/staff/cn-pricing';
import { formatMoney } from '../lib/format';

const quote = {
  quantityRaw: '10000',
  moqRaw: '100',
  unit: 'pcs',
  taxIncluded: false,
  validUntil: '2099-12-31',
  unitPriceCny: '4,80',
  tieredPrices: [{ minQty: 10000, unitPriceCny: '4,50' }],
};
it('keeps the entered total until the applicable tier is applied', () => {
  const current = evaluatePricing(quote);
  expect(current.issues).toEqual(['mismatch']);
  expect(formatMoney(current.total, 'CNY', 'vi', 4)).toBe('48.000 CNY');
  const applied = evaluatePricing({
    ...quote,
    taxIncluded: true,
    unitPriceCny: current.applicable!.unitPriceCny,
  });
  expect(applied.issues).toEqual([]);
  expect(formatMoney(applied.total, 'CNY', 'vi', 4)).toBe('45.000 CNY');
  expect(evaluatePricing({ ...quote, quantityRaw: '9999' }).issues).toEqual(['uncovered']);
});
it('retains all significant digits of the largest supported prices', () => {
  expect(
    evaluatePricing({ ...quote, unitPriceCny: '99999999999999.9999', quantityRaw: '99999999' })
      .total,
  ).toBe('9999999899999999990000.0001');
  expect(evaluatePricing({ ...quote, unitPriceCny: '0.0001', quantityRaw: '3' }).total).toBe(
    '0.0003',
  );
});
