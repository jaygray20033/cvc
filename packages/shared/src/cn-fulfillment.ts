export const CN_REQUIREMENTS = ['sample', 'packaging', 'documents'] as const;
export type CnRequirement = (typeof CN_REQUIREMENTS)[number];
export type CnResponse = {
  available: boolean;
  details?: string;
  reason?: string;
  alternative?: string;
};
export type CnFulfillment = Record<CnRequirement, CnResponse> & {
  sampleFeeCny?: string;
  logo?: boolean;
  oem?: boolean;
};
export type CnFulfillmentDraft = Partial<Record<CnRequirement, Partial<CnResponse>>> &
  Pick<CnFulfillment, 'sampleFeeCny' | 'logo' | 'oem'>;
export function validSampleFee(value: string) {
  return /^\d{1,14}(?:\.\d{1,4})?$/.test(value);
}
export function completeResponse(row?: Partial<CnResponse>): row is CnResponse {
  return (
    typeof row?.available === 'boolean' &&
    (row.available || !!(row.reason?.trim() && row.alternative?.trim()))
  );
}
export function normalizeFulfillment(draft: CnFulfillmentDraft = {}): CnFulfillment | null {
  const { sample, packaging, documents, logo, oem } = draft;
  const sampleFeeCny = sample?.available
    ? draft.sampleFeeCny?.trim().replace(',', '.') || undefined
    : undefined;
  if (
    !completeResponse(sample) ||
    !completeResponse(packaging) ||
    !completeResponse(documents) ||
    (sampleFeeCny && !validSampleFee(sampleFeeCny))
  )
    return null;
  const clean = (row: CnResponse) => ({
    available: row.available,
    details: row.details?.trim() || undefined,
    ...(!row.available ? { reason: row.reason?.trim(), alternative: row.alternative?.trim() } : {}),
  });
  return {
    sample: clean(sample),
    packaging: clean(packaging),
    documents: clean(documents),
    sampleFeeCny,
    logo,
    oem,
  };
}
export const CN_EXCEL_MIMES = [
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;
export const CN_QUOTE_MIMES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  ...CN_EXCEL_MIMES,
];
export function uploadLimitBytes(mime: string) {
  return (mime.startsWith('image/') ? 25 : 150) * 1024 * 1024;
}
export const cnQuoteFileLimit = uploadLimitBytes;
