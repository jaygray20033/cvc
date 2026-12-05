// F16 & F18 — Shared legal versioning constants and friendly product SEO slug helpers.

export const CURRENT_TERMS_VERSION = '2026.12.1' as const;
export const CURRENT_STOREFRONT_TERMS_VERSION = '2026.12.1' as const;
export const CURRENT_TERMS_EFFECTIVE_DATE = '2026-12-01' as const;

export const LEGAL_DOCUMENT_SLUGS = [
  'terms',
  'privacy',
  'operations',
  'refund-claims',
  'purchasing-risk',
  'service-terms',
] as const;

export type LegalDocumentSlug = (typeof LEGAL_DOCUMENT_SLUGS)[number];

/**
 * Strip Vietnamese diacritics and punctuation into a lowercase ASCII slug segment.
 */
export function slugifySegment(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Build friendly product slug `/san-pham/<name-slug>--<SKU>` so URLs remain SEO-friendly
 * while resolving deterministically to the public SKU endpoint.
 */
export function buildProductSlug(name: string, sku: string): string {
  const cleanName = slugifySegment(name);
  return cleanName ? `${cleanName}--${sku}` : sku;
}

/**
 * Extract the canonical SKU from either `<name-slug>--<SKU>` or a raw `<SKU>`.
 */
export function extractSkuFromProductSlug(slugOrSku: string): string {
  const trimmed = decodeURIComponent(slugOrSku).trim();
  const separatorIdx = trimmed.lastIndexOf('--');
  if (separatorIdx >= 0 && separatorIdx + 2 < trimmed.length) {
    return trimmed.slice(separatorIdx + 2).toUpperCase();
  }
  return trimmed.toUpperCase();
}
