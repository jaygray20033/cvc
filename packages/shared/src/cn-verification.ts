export const CN_VERIFICATIONS = [
  'contact',
  'legal',
  'price',
  'specs',
  'capacity',
  'terms',
] as const;
export type CnVerification = (typeof CN_VERIFICATIONS)[number];
export const CN_REVIEW_NOTES = ['strengths', 'limitations', 'cautions', 'comment'] as const;
export type CnManualReview = { checked: CnVerification[] } & Partial<
  Record<(typeof CN_REVIEW_NOTES)[number], string>
>;
export function completeCnReview(review?: CnManualReview | null): review is CnManualReview {
  return (
    !!review &&
    review.checked.length === CN_VERIFICATIONS.length &&
    CN_VERIFICATIONS.every((key) => review.checked.includes(key))
  );
}

export const CN_REVISION_FIELDS = [
  'warrantyTerms',
  'leadTimeDays',
  'deliveryPlace',
  'moq',
  'quantity',
  'unitPriceCny',
  'validUntil',
  'specDiffNotes',
  'productFiles',
  'productSpec',
] as const;
export type CnRevisionField = (typeof CN_REVISION_FIELDS)[number];
export const CN_RECHECK: Record<CnRevisionField, CnVerification[]> = {
  warrantyTerms: ['terms'],
  leadTimeDays: ['terms'],
  deliveryPlace: ['terms'],
  moq: ['price'],
  quantity: ['price', 'capacity'],
  unitPriceCny: ['price'],
  validUntil: ['terms'],
  specDiffNotes: ['specs'],
  productFiles: ['specs'],
  productSpec: ['specs'],
};
export type CnRevisionChange = {
  field: CnRevisionField;
  before: string;
  after: string;
  label?: string;
  fileId?: string;
};
export interface CnRevisionInfo {
  extraSpecs?: { name: string; value: string }[];
  optionId: string;
  id: string;
  taskId: string;
  version: number;
  pending: { id: string; field: CnRevisionField; reason: string } | null;
  history: {
    version: number;
    field: CnRevisionField;
    before: string;
    after: string;
    fileId?: string;
    changes?: CnRevisionChange[];
    reason: string;
    question: string | null;
    unitPriceCny: string;
  }[];
}
