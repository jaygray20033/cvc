import { CN_VERIFICATIONS, cnProgress, emptyCnProduct } from '@cvc/shared';
import { expect, it } from 'vitest';
type Card = Parameters<typeof cnProgress>[0];
const rows = [{ key: 'w', labelVi: 'Công suất', valueVi: '10W' }];
const card: Card = {
  uid: 'opt-1',
  mode: 'NEW',
  legalNameZh: '工厂',
  companyType: 'MANUFACTURER',
  unifiedSocialCreditCode: 'A'.repeat(18),
  province: '广东',
  city: '中山',
  companyAddress: '古镇',
  mainProducts: 'LED',
  contactName: 'A',
  contactPhone: '',
  contactWechat: 'wx',
  sourceChannel: '1688',
  sourceNotes: {},
  establishedYear: '',
  productName: 'LED',
  product: {
    ...emptyCnProduct(),
    values: ['10W'],
    confirmed: true,
    files: [{ id: '1', name: '1.jpg', group: 'photo' }],
  },
  specDiffNotes: '',
  quantityRaw: '10000',
  unitPriceCny: '4,50',
  moqRaw: '50',
  unit: 'pcs',
  tieredPrices: [],
  validUntil: '2099-12-31',
  taxIncluded: false,
  deliveryPlace: '上海',
  incoterms: 'FOB',
  leadTimeDaysRaw: '15',
  warrantyTerms: '',
  preliminaryPayment: { mode: 'UNCONFIRMED' },
  fulfillment: {
    sample: { available: true },
    packaging: { available: true },
    documents: { available: true },
  },
  manualReview: { checked: [...CN_VERIFICATIONS] },
};
const progress = (patch: Partial<Card> = {}) => cnProgress({ ...card, ...patch }, rows, ['1688']);
it('keeps eligibility independent across cards and shared revision requirements', () => {
  expect(progress()).toMatchObject({ ready: true, percent: 100 });
  expect(
    progress({
      uid: 'opt-2',
      manualReview: { checked: CN_VERIFICATIONS.slice(0, 3) },
      contactWechat: '',
    }),
  ).toMatchObject({ ready: false, percent: 50 });
  expect(progress().ready).toBe(true);
  expect(cnProgress(card, rows, ['1688'], true).percent).toBe(75);
  expect(cnProgress(card, rows, []).missing.A).toEqual(['source']);
  expect(cnProgress(card, rows, ['1688'], false, 'v2')).toMatchObject({
    percent: 50,
    missing: { B: ['reviewB'], D: ['reviewD'] },
  });
});
it.each([0, 1, 2, 3, 4, 5])('awards zero points for D with %i checks', (count) => {
  const result = progress({ manualReview: { checked: CN_VERIFICATIONS.slice(0, count) } });
  expect(result.percent).toBe(75);
  expect(result.missing.D).toHaveLength(6 - count);
});
it('locates each blocking field within the original section', () => {
  const result = progress({
    establishedYear: '9999',
    companyAddress: '',
    product: { ...card.product!, values: ['未知'], files: [] },
    preliminaryPayment: { mode: 'DEPOSIT', depositPercent: '0' },
    fulfillment: { ...card.fulfillment, packaging: { available: false } },
    manualReview: undefined,
  });
  expect(result.percent).toBe(0);
  expect(result.missing.A).toEqual(['company-companyAddress', 'year']);
  expect(result.missing.B).toEqual(['product-photo', 'actual-0']);
  expect(result.missing.C).toEqual([
    'depositPercent',
    'balanceTiming',
    'cn-packaging-reason',
    'cn-packaging-alternative',
  ]);
  expect(progress({ product: { ...card.product!, values: ['15W'] } }).missing.B).toEqual([
    'product-reason',
    'product-alternative',
  ]);
});
it('links tier errors to the exact row and detects expired quotes and negative sample fees', () => {
  const tier = { minQty: 1, maxQty: 100, unitPriceCny: '4.50' };
  const result = progress({
    tieredPrices: [tier, { minQty: 100, unitPriceCny: '0' }],
    validUntil: '2000-01-01',
    fulfillment: { ...card.fulfillment, sampleFeeCny: '-5' },
  });
  expect(result.missing.C).toEqual(['validUntil', 'tier-min-1', 'tier-price-1', 'fee']);
  expect(progress({ tieredPrices: [tier] }).missing.C).toEqual(['quantityRaw']);
  expect(progress({ tieredPrices: [{ minQty: 1, unitPriceCny: '5' }] }).missing.C).toEqual([
    'price',
  ]);
});
