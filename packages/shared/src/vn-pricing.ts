import { isCnQuotePrice } from './sourcing-ops';

function scaled(value: string, places: number) {
  const [whole, part = ''] = value.split('.');
  return BigInt(whole + part.padEnd(places, '0'));
}
function decimal(amount: bigint, places: number) {
  const digits = amount.toString().padStart(places + 1, '0');
  return digits.slice(0, -places) + '.' + digits.slice(-places);
}
export function validVnRate(rate: string) {
  return /^\d{1,10}(?:\.\d{1,2})?$/.test(rate) && /[1-9]/.test(rate);
}
// Q2: 4 CNY places × 2 rate places, rounded half up to hundredths of a dong.
export function vnUnitPrice(price: string, rate: string) {
  if (!isCnQuotePrice(price) || !validVnRate(rate)) return null;
  const cents = (scaled(price, 4) * scaled(rate, 2) + 5000n) / 10000n;
  return cents > 0n && cents < 10n ** 18n ? decimal(cents, 2) : null;
}
export function quoteTotal(unit: string, quantity: number | null, places: 2 | 4) {
  if (quantity == null || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
  return decimal(scaled(unit, places) * BigInt(quantity), places);
}
