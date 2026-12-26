import { checkCnPricing, cnPriceInput, isCnQuotePrice, validCnQuantity } from '@cvc/shared';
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
  const input = cnPriceInput(opt);
  const { quantity, unitPriceCny } = input;
  const total =
    validCnQuantity(quantity) && isCnQuotePrice(unitPriceCny)
      ? new QuoteDecimal(unitPriceCny).times(quantity).toFixed()
      : null;
  return { ...checkCnPricing(input), input, total };
}

type Pricing = ReturnType<typeof evaluatePricing>;
export function cnDifferences(current: Pricing, base: Pricing) {
  const comparable =
    !!current.input.unit &&
    current.input.unit === base.input.unit &&
    isCnQuotePrice(current.input.unitPriceCny) &&
    isCnQuotePrice(base.input.unitPriceCny);
  return {
    unit: comparable
      ? new QuoteDecimal(current.input.unitPriceCny).minus(base.input.unitPriceCny).toFixed()
      : null,
    total:
      comparable && current.input.quantity === base.input.quantity && current.total && base.total
        ? new QuoteDecimal(current.total).minus(base.total).toFixed()
        : null,
  };
}
