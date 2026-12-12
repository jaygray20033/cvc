// H4 — shared vocabulary for the new 4-part sourcing-request form
// (`mẫu phiếu yêu cầu tìm nguồn hàng.pdf`). Keep api validation and web UI
// using the same enums so labels/options never drift.

export const SOURCING_REPLY_CHANNELS = ['PHONE', 'ZALO', 'EMAIL', 'WEB_CHAT'] as const;
export type SourcingReplyChannel = (typeof SOURCING_REPLY_CHANNELS)[number];

export const SOURCING_TARGET_CURRENCIES = ['VND', 'CNY', 'USD'] as const;
export type SourcingTargetCurrencyCode = (typeof SOURCING_TARGET_CURRENCIES)[number];

export const CUSTOMER_ENTITY_TYPES = ['INDIVIDUAL', 'BUSINESS'] as const;
export type CustomerEntityTypeCode = (typeof CUSTOMER_ENTITY_TYPES)[number];

// Common units shown in the quantity dropdown; the API also accepts short
// custom units so the list is not a hard restriction.
export const SOURCING_QUANTITY_UNITS = [
  'Cái',
  'Bộ',
  'Chiếc',
  'Hộp',
  'Thùng',
  'Kg',
  'Tấn',
  'Mét',
  'Cuộn',
  'Túi',
  'Lô',
] as const;

export interface StructuredSpecValue {
  key: string;
  label: string;
  value: string;
  unit?: string;
}
