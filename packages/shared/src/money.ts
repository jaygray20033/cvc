// Money input helpers. Amount is VND with dot separators like "1.000.000"
// (demo parseAmount). Returns null when the value is not a positive integer.

const VND_TEXT = /^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:\.\d{3})+)$/;

export function parseVndAmount(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== 'string') return null;

  const text = value.trim();
  if (!VND_TEXT.test(text)) return null;

  const amount = Number(text.replace(/\./g, ''));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}
