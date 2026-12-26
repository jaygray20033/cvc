import { checkCnPricing, isCnQuotePrice, validCnQuantity } from '@cvc/shared';
import Decimal from 'decimal.js';

import type { OptionDraftState } from './cn-sourcing-api';

// Up to 18 significant digits in the unit price and 9 in the quantity.
const QuoteDecimal = Decimal.clone({ precision: 28 });
export function evaluatePricing(
  opt: Pick<
    OptionDraftState,
    | 'quantityRaw'
    | 'moqRaw'
    | 'unit'
    | 'unitPriceCny'
    | 'validUntil'
    | 'taxIncluded'
    | 'tieredPrices'
  >,
) {
  const quantity = Number(opt.quantityRaw);
  const unitPriceCny = opt.unitPriceCny.trim().replace(',', '.');
  const tieredPrices = opt.tieredPrices.map((t) => ({
    ...t,
    unitPriceCny: t.unitPriceCny.trim().replace(',', '.'),
  }));
  const input = {
    quantity,
    unitPriceCny,
    tieredPrices,
    unit: opt.unit.trim(),
    moq: Number(opt.moqRaw),
    taxIncluded: opt.taxIncluded,
    validUntil: opt.validUntil,
  };
  const total =
    validCnQuantity(quantity) && isCnQuotePrice(unitPriceCny)
      ? new QuoteDecimal(unitPriceCny).times(quantity).toFixed()
      : null;
  return { ...checkCnPricing(input), input, total };
}
