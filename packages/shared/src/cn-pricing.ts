import { isCnQuotePrice, type TieredCnyPrice } from './sourcing-ops';

const quoteDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
export function cnQuoteToday() {
  return quoteDate.format(new Date());
}
export function validCnQuantity(n: number) {
  return Number.isInteger(n) && n >= 1 && n <= 100_000_000;
}

// Compare DECIMAL(18,4) as exact ten-thousandths, including padded input.
function scaled(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(4, '0'));
}
export function checkCnPricing(input: {
  quantity: number;
  moq: number;
  unit: string;
  unitPriceCny: string;
  validUntil: string;
  taxIncluded: boolean | null;
  tieredPrices?: TieredCnyPrice[];
}) {
  const { quantity, moq, unit, unitPriceCny, validUntil, tieredPrices = [] } = input;
  const issues: Array<
    | 'invalidAmount'
    | 'belowMoq'
    | 'missingUnit'
    | 'missingTax'
    | 'invalidDate'
    | 'invalidTiers'
    | 'uncovered'
    | 'mismatch'
  > = [];
  const validPrice = isCnQuotePrice(unitPriceCny);
  if (!validPrice || !validCnQuantity(quantity) || !validCnQuantity(moq))
    issues.push('invalidAmount');
  else if (quantity < moq) issues.push('belowMoq');
  if (!unit.trim() || unit.trim().length > 32) issues.push('missingUnit');
  if (typeof input.taxIncluded !== 'boolean') issues.push('missingTax');
  const date = new Date(validUntil);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== validUntil ||
    validUntil < cnQuoteToday()
  )
    issues.push('invalidDate');
  let applicable: TieredCnyPrice | undefined;
  if (
    tieredPrices.length > 10 ||
    tieredPrices.some(
      ({ minQty, maxQty, unitPriceCny: price }, i) =>
        !validCnQuantity(minQty) ||
        !isCnQuotePrice(price) ||
        (maxQty == null
          ? i !== tieredPrices.length - 1
          : !validCnQuantity(maxQty) || maxQty < minQty) ||
        (i > 0 && minQty <= (tieredPrices[i - 1].maxQty ?? Infinity)),
    )
  )
    issues.push('invalidTiers');
  else if (tieredPrices.length && validCnQuantity(quantity)) {
    applicable = tieredPrices.find(
      (t) => quantity >= t.minQty && (t.maxQty == null || quantity <= t.maxQty),
    );
    if (!applicable) issues.push('uncovered');
    else if (!validPrice || scaled(applicable.unitPriceCny) !== scaled(unitPriceCny))
      issues.push('mismatch');
  }
  return { issues, applicable };
}
