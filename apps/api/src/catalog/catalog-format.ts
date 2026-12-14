/**
 * H1.4 — Defensive reader for the `Product.options` JSON column. Anything that
 * is not `[{ label: string, values: string[] }]` is dropped so malformed rows can
 * never break the public product page.
 */
export function normalizeProductOptions(
  value: unknown,
): Array<{ label: string; values: string[] }> {
  if (!Array.isArray(value)) return [];
  const result: Array<{ label: string; values: string[] }> = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const label = (raw as { label?: unknown }).label;
    const values = (raw as { values?: unknown }).values;
    if (typeof label !== 'string' || !label.trim() || !Array.isArray(values)) continue;
    const cleanValues = values
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim())
      .slice(0, 20);
    if (cleanValues.length) result.push({ label: label.trim(), values: cleanValues });
  }
  return result.slice(0, 5);
}

// Workbook specifications and notes can embed purchase prices in otherwise public text.
const PURCHASE_PRICE_LABEL =
  /^(?:giá\s*(?:[:：]|vốn|nhập|sỉ|xuất xưởng|chưa gồm|\d|bản\s)|đơn giá(?:\s|[:：]|$)|(?:purchase|cost) price(?:\s|[:：]|$)|(?:采购价|成本价))/iu;
const CURRENCY_AMOUNT =
  /(?:\d[\d.,]*\s*(?:CNY\b|RMB\b|NDT\b|VND\b|VNĐ|元|人民币)|(?:\bCNY|\bRMB|\bNDT|\bVND|\bVNĐ|人民币|[¥￥])\s*\d)/iu;

export function containsPurchasePrice(value: string): boolean {
  return PURCHASE_PRICE_LABEL.test(value.trim()) || CURRENCY_AMOUNT.test(value);
}
