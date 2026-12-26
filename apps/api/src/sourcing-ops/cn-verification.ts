import { CN_VERIFICATIONS, completeCnReview } from '@cvc/shared';
import { z } from 'zod';

const note = z.string().trim().max(2000).optional();
export const manualReviewDraft = z
  .object({
    checked: z
      .array(z.enum(CN_VERIFICATIONS))
      .max(CN_VERIFICATIONS.length)
      .refine((keys) => keys.length === new Set(keys).size),
    strengths: note,
    limitations: note,
    cautions: note,
    comment: note,
  })
  .strict();
export const submittedReview = manualReviewDraft.refine(completeCnReview, {
  path: ['checked'],
  message: 'Cần xác nhận đủ 6 mục cho từng phương án. / 每个方案须完成六项核验。',
});
