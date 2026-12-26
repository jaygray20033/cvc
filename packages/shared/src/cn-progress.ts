import { CN_REQUIREMENTS, type CnFulfillmentDraft, validSampleFee } from './cn-fulfillment';
import { checkCnPricing, validCnQuantity } from './cn-pricing';
import { balancePercent, type CnPaymentDraft, normalizeCnPayment } from './cn-terms';
import { CN_VERIFICATIONS, type CnManualReview } from './cn-verification';
import {
  type CnProduct,
  cnProductComparison,
  type CnQuoteSource,
  type CnSourcingChannel,
  emptyCnProduct,
  isCnQuotePrice,
  knownCnValue,
  type NormalizedBilingualSpec,
  SOURCING_INCOTERMS,
  type TieredCnyPrice,
  validCnCode,
  validCnProductLink,
} from './sourcing-ops';

type Supplier = {
  legalNameZh: string;
  canUseInternal: boolean;
  account: string;
  unifiedSocialCreditCode?: string | null;
};
type Card = {
  uid: string;
  mode: 'NEW' | 'EXISTING';
  existingSupplier?: Supplier;
  legalNameZh: string;
  unifiedSocialCreditCode: string;
  companyType: string;
  province: string;
  city: string;
  companyAddress: string;
  mainProducts: string;
  contactName: string;
  contactPhone: string;
  contactWechat: string;
  establishedYear: string;
  sourceChannel: CnQuoteSource | '';
  sourceNotes: Partial<Record<CnQuoteSource, string>>;
  productName: string;
  product?: CnProduct;
  specDiffNotes: string;
  quantityRaw: string;
  moqRaw: string;
  unit: string;
  unitPriceCny: string;
  tieredPrices: TieredCnyPrice[];
  validUntil: string;
  taxIncluded: boolean | null;
  deliveryPlace?: string;
  leadTimeDaysRaw: string;
  incoterms: string;
  warrantyTerms: string;
  preliminaryPayment?: CnPaymentDraft;
  fulfillment?: CnFulfillmentDraft;
  manualReview?: CnManualReview;
  reviewB?: string;
  reviewD?: string;
};
export function cnQuoteSources(
  option: Pick<Card, 'mode' | 'existingSupplier'>,
  checked: CnSourcingChannel[],
): CnQuoteSource[] {
  const supplier = option.mode === 'EXISTING' ? option.existingSupplier : undefined;
  const choices: CnQuoteSource[] = checked.filter(
    (ch) => ch !== 'INTERNAL_DB' || supplier?.canUseInternal,
  );
  if (supplier?.account === 'external') choices.push('DIRECT_RECONTACT');
  return choices;
}
export function cnPriceInput(
  opt: Pick<
    Card,
    | 'quantityRaw'
    | 'unitPriceCny'
    | 'tieredPrices'
    | 'unit'
    | 'moqRaw'
    | 'taxIncluded'
    | 'validUntil'
  >,
) {
  return {
    quantity: Number(opt.quantityRaw),
    unitPriceCny: opt.unitPriceCny.trim().replace(',', '.'),
    tieredPrices: opt.tieredPrices.map((t) => ({
      ...t,
      unitPriceCny: t.unitPriceCny.trim().replace(',', '.'),
    })),
    unit: opt.unit.trim(),
    moq: Number(opt.moqRaw),
    taxIncluded: opt.taxIncluded,
    validUntil: opt.validUntil,
  };
}
export function cnProgress(
  c: Card,
  rows: NormalizedBilingualSpec[],
  channels: CnSourcingChannel[],
  identityBlocked = false,
  revision?: string | null,
) {
  const A: string[] = [],
    B: string[] = [],
    C: string[] = [],
    D: string[] = [];
  const supplier = c.mode === 'EXISTING' ? c.existingSupplier : undefined;
  const name = c.mode === 'EXISTING' ? supplier?.legalNameZh : c.legalNameZh;
  if (!name || name.trim().length < 2 || name.trim().length > 191)
    A.push(c.mode === 'EXISTING' ? 'lookup' : 'supplier');
  if (identityBlocked || !validCnCode(c.unifiedSocialCreditCode)) A.push('company-code');
  if (!c.companyType) A.push('company-type');
  for (const key of [
    'province',
    'city',
    'companyAddress',
    'mainProducts',
    'contactName',
  ] as const) {
    const value = c[key].trim();
    if (!value || value.length > (key === 'companyAddress' || key === 'mainProducts' ? 500 : 100))
      A.push('company-' + key);
  }
  if (!(c.contactPhone.trim() || c.contactWechat.trim()) || c.contactPhone.trim().length > 64)
    A.push('company-contactPhone');
  if (c.contactWechat.trim().length > 100) A.push('company-contactWechat');
  if (
    c.establishedYear &&
    (!/^[1-9]\d{3}$/.test(c.establishedYear) ||
      Number(c.establishedYear) > new Date().getUTCFullYear())
  )
    A.push('year');
  if (!c.sourceChannel || !cnQuoteSources(c, channels).includes(c.sourceChannel)) A.push('source');
  else if ((c.sourceNotes[c.sourceChannel]?.trim().length ?? 0) > 300) A.push('sourceNote');

  const p = c.product ?? emptyCnProduct();
  if (!knownCnValue(c.productName)) B.push('match');
  if (!p.files.some((f) => f.group === 'photo')) B.push('product-photo');
  if (!validCnProductLink(p.link)) B.push('link');
  const comparison = cnProductComparison(rows, p.values);
  comparison.states.forEach((s, i) => {
    if (s === 'missing') B.push('actual-' + i);
  });
  if (p.values.length > rows.length) B.push(rows.length ? 'product-copy' : 'product-details');
  if (!rows.length && !knownCnValue(p.details ?? '')) B.push('product-details');
  if (comparison.states.includes('different')) {
    if (
      !knownCnValue(c.specDiffNotes) ||
      c.specDiffNotes.trim().length < 2 ||
      c.specDiffNotes.trim().length > 2000
    )
      B.push('product-reason');
    if (!knownCnValue(p.alternative) || p.alternative.trim().length < 2)
      B.push('product-alternative');
  }
  if (!p.confirmed) B.push('product-confirm');
  if (revision && c.reviewB !== revision) B.push('reviewB');

  const price = cnPriceInput(c);
  const { issues } = checkCnPricing(price);
  if (!isCnQuotePrice(price.unitPriceCny) || issues.includes('mismatch')) C.push('price');
  if (
    !validCnQuantity(price.quantity) ||
    issues.includes('belowMoq') ||
    issues.includes('uncovered')
  )
    C.push('quantityRaw');
  if (!validCnQuantity(price.moq)) C.push('moqRaw');
  if (issues.includes('missingUnit')) C.push('unit');
  if (issues.includes('missingTax')) C.push('taxIncluded');
  if (issues.includes('invalidDate')) C.push('validUntil');
  price.tieredPrices.forEach(({ minQty, maxQty, unitPriceCny }, i, tiers) => {
    if (!validCnQuantity(minQty) || (i > 0 && minQty <= (tiers[i - 1].maxQty ?? 0)))
      C.push('tier-min-' + i);
    if (maxQty == null ? i !== tiers.length - 1 : !validCnQuantity(maxQty) || maxQty < minQty)
      C.push('tier-max-' + i);
    if (!isCnQuotePrice(unitPriceCny)) C.push('tier-price-' + i);
  });
  if (!SOURCING_INCOTERMS.some((k) => k === c.incoterms)) C.push('incoterms');
  if (!c.deliveryPlace?.trim() || c.deliveryPlace.trim().length > 300) C.push('deliveryPlace');
  if (
    !/^\d+$/.test(c.leadTimeDaysRaw) ||
    Number(c.leadTimeDaysRaw) < 1 ||
    Number(c.leadTimeDaysRaw) > 365
  )
    C.push('leadTimeDaysRaw');
  if (c.warrantyTerms.trim().length > 300) C.push('warrantyTerms');
  const payment = c.preliminaryPayment;
  if (!normalizeCnPayment(payment)) {
    if ((payment?.note?.trim().length ?? 0) > 500) C.push('note');
    if (!payment?.mode) C.push('mode');
    else if (payment.mode === 'DEPOSIT') {
      if (!balancePercent(payment.depositPercent?.trim().replace(',', '.') ?? ''))
        C.push('depositPercent');
      if (!payment.balanceTiming) C.push('balanceTiming');
    } else if (payment.mode === 'DEFERRED') C.push('creditDays');
    else if (payment.mode === 'OTHER') C.push('description');
  }
  for (const key of CN_REQUIREMENTS) {
    const row = c.fulfillment?.[key];
    if (typeof row?.available !== 'boolean') C.push('cn-cap-' + key);
    else if (!row.available)
      for (const field of ['reason', 'alternative'] as const)
        if (!row[field]?.trim()) C.push('cn-' + key + '-' + field);
  }
  const fee = c.fulfillment?.sampleFeeCny?.trim();
  if (c.fulfillment?.sample?.available && fee && !validSampleFee(fee.replace(',', '.')))
    C.push('fee');
  for (const key of CN_VERIFICATIONS)
    if (!c.manualReview?.checked.includes(key)) D.push('cn-check-' + key);
  if (revision && c.reviewD !== revision) D.push('reviewD');
  const missing = { A, B: [...new Set(B)], C, D };
  const percent = Object.values(missing).filter((fields) => !fields.length).length * 25;
  return { uid: c.uid, missing, percent, ready: percent === 100 };
}
export type CnProgress = ReturnType<typeof cnProgress>;
