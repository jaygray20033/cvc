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
