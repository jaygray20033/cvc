/**
 * H1.4 / H4.2 — Builds the "Gửi yêu cầu tìm hàng" deep link into the RFQ form
 * with everything the visitor already chose on the product page. If they are
 * not signed in, RequireAuth bounces through /login?next=… and lands back here.
 */
export interface RfqPrefill {
  title: string;
  sku?: string;
  quantity?: number | null;
  note?: string;
  /** Selected configuration, e.g. ["Dung tích: 700 ml"]. */
  options?: string[];
  storeSlug?: string;
  storeName?: string;
  /** H4.2 — catalogue product/category the request originates from. */
  referenceProductId?: string;
  categoryId?: string;
  categoryName?: string;
  categorySlug?: string;
}

export const RFQ_NEW_PATH = '/app/buyer/rfqs/new';

export function buildRfqPrefillPath(prefill: RfqPrefill): string {
  const sp = new URLSearchParams();
  sp.set('title', prefill.title);
  if (prefill.sku) sp.set('sku', prefill.sku);
  if (prefill.quantity && prefill.quantity > 0) sp.set('quantity', String(prefill.quantity));
  if (prefill.note?.trim()) sp.set('note', prefill.note.trim());
  for (const option of prefill.options ?? []) {
    if (option.trim()) sp.append('option', option.trim());
  }
  if (prefill.referenceProductId) sp.set('product', prefill.referenceProductId);
  if (prefill.categoryId) sp.set('category', prefill.categoryId);
  if (prefill.categoryName) sp.set('categoryName', prefill.categoryName);
  if (prefill.categorySlug) sp.set('categorySlug', prefill.categorySlug);
  if (prefill.storeSlug) {
    sp.set('store', prefill.storeSlug);
    if (prefill.storeName) sp.set('storeName', prefill.storeName);
  }
  return `${RFQ_NEW_PATH}?${sp.toString()}`;
}

/** Reads the extra prefill values (note + options) on the RFQ form side. */
export function readRfqPrefillExtras(searchParams: URLSearchParams): {
  note: string;
  options: string[];
} {
  return {
    note: (searchParams.get('note') ?? '').trim().slice(0, 1000),
    options: searchParams
      .getAll('option')
      .map((value) => value.trim().slice(0, 160))
      .filter(Boolean)
      .slice(0, 5),
  };
}
