import { CN_VERIFICATIONS } from '@cvc/shared';

import { manualReviewDraft, submittedReview } from './cn-verification';
import { maskWarehouse } from './warehouse-access';

describe('K5.7 six manual checks', () => {
  it.each(CN_VERIFICATIONS)('allows a draft but rejects submission without %s', (key) => {
    const data = { checked: CN_VERIFICATIONS.filter((k) => k !== key) };
    expect(manualReviewDraft.safeParse(data).success).toBe(true);
    expect(submittedReview.safeParse(data).success).toBe(false);
  });
  it('rejects repeated, fabricated or malformed checks and oversized notes', () => {
    for (const data of [
      { checked: Array(6).fill('contact') },
      { checked: ['fake'] },
      { checked: true },
      { checked: CN_VERIFICATIONS, comment: 'x'.repeat(2001) },
      { checked: CN_VERIFICATIONS, verifiedBy: 'someone' },
    ])
      expect(manualReviewDraft.safeParse(data).success).toBe(false);
    expect(submittedReview.safeParse({ checked: [...CN_VERIFICATIONS].reverse() }).success).toBe(
      true,
    );
  });
  it('hides per-quote internal notes without either warehouse permission', () => {
    const payload = { manualReview: { checked: CN_VERIFICATIONS, cautions: 'internal' } };
    for (const contacts of [false, true])
      for (const costs of [true, false])
        expect(maskWarehouse(payload, { contacts, costs, exportExcel: false })).toEqual(
          contacts && costs ? payload : { manualReview: null },
        );
  });
});
