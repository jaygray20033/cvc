import { Currency } from '@cvc/shared';

export type SupportedLocale = 'vi' | 'en' | 'zh';

const INTL_LOCALE_MAP: Record<SupportedLocale, string> = {
  vi: 'vi-VN',
  en: 'en-US',
  zh: 'zh-CN',
};

export function resolveIntlLocale(locale?: string): string {
  const key = (locale?.slice(0, 2).toLowerCase() ?? 'vi') as SupportedLocale;
  return INTL_LOCALE_MAP[key] ?? 'vi-VN';
}

/**
 * Parse a money input (string | bigint | integer/decimal) into exact minor-unit
 * parts without binary floating-point drift.
 * - VND: integer dong by default, optional hundredths for sourcing estimates
 * - CNY: 2 decimal places for money, up to 4 for quoted unit prices
 */
export function parseMoneyExact(
  raw: string | number | bigint,
  currency: Currency | 'VND' | 'CNY' | 'USD',
  cnyScale: 2 | 4 = 2,
  vndScale: 0 | 2 = 0,
): { negative: boolean; whole: bigint; fraction: string } {
  const cleaned = String(raw).trim().replace(/,/g, '');
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`Invalid money value: ${String(raw)}`);
  }
  const negative = cleaned.startsWith('-');
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');

  if (String(currency) === 'VND' && !vndScale) {
    const roundedWhole = BigInt(wholePart);
    return { negative, whole: roundedWhole, fraction: '' };
  }

  const trimmedFrac = fracPart
    .slice(0, String(currency) === 'VND' ? vndScale : cnyScale)
    .replace(/0+$/, '');
  return { negative, whole: BigInt(wholePart), fraction: trimmedFrac };
}

/**
 * F9 + CLAUDE.md — Single unified money formatter across the entire frontend.
 * Never performs float multiplication; formats BigInt whole + exact decimal string.
 */
export function formatMoney(
  amount: string | number | bigint | null | undefined,
  currency: Currency | 'VND' | 'CNY' | 'USD' = Currency.VND,
  locale: string = 'vi',
  cnyScale: 2 | 4 = 2,
  vndScale: 0 | 2 = 0,
): string {
  if (amount === null || amount === undefined || amount === '') {
    return currency === 'USD' ? '0 USD' : currency === 'CNY' ? '0 CNY' : '0 ₫';
  }
  const intlLocale = resolveIntlLocale(locale);
  const { negative, whole, fraction } = parseMoneyExact(amount, currency, cnyScale, vndScale);
  const groupedWhole = new Intl.NumberFormat(intlLocale, {
    maximumFractionDigits: 0,
  }).format(whole);
  const decimalSeparator = intlLocale === 'vi-VN' ? ',' : '.';
  const numberText = fraction ? `${groupedWhole}${decimalSeparator}${fraction}` : groupedWhole;
  const signed = negative && (whole > 0n || fraction.length > 0) ? `-${numberText}` : numberText;

  if (currency === 'USD') return `${signed} USD`;
  if (String(currency) === 'CNY') {
    return `${signed} CNY`;
  }
  return `${signed} ₫`;
}

export function formatNumber(
  value: number | bigint | string | null | undefined,
  locale: string = 'vi',
): string {
  if (value === null || value === undefined || value === '') return '0';
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (typeof numeric === 'number' && !Number.isFinite(numeric)) return '0';
  return new Intl.NumberFormat(resolveIntlLocale(locale), {
    maximumFractionDigits: 2,
  }).format(numeric);
}

export function formatDate(
  value: Date | string | number | null | undefined,
  locale: string = 'vi',
): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(resolveIntlLocale(locale), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function formatDateTime(
  value: Date | string | number | null | undefined,
  locale: string = 'vi',
): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(resolveIntlLocale(locale), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
