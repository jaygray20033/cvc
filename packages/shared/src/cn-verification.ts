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
