import { z } from 'zod';

// P4.46/P4.47 — field inspection visits, discrepancy thresholds and lot QC.
// Counts are integers so the discrepancy arithmetic is exact (DoD P4.46).

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(50);

const boolQuery = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((value) => value === true || value === 'true' || value === '1')
  .optional();

export const createVisitSchema = z.object({
  // Omit / empty for the central warehouse.
  storeId: z.string().cuid().optional(),
  note: z.string().trim().max(1000).optional(),
  inspectedAt: z.coerce.date().optional(),
});
export type CreateVisitInput = z.infer<typeof createVisitSchema>;

export const inspectionCountItemSchema = z.object({
  lotId: z.string().cuid(),
  countedQuantity: z.number().int().min(0).max(1_000_000),
  note: z.string().trim().max(500).optional(),
});
export type InspectionCountItemInput = z.infer<typeof inspectionCountItemSchema>;

export const submitInspectionCountsSchema = z
  .object({
    counts: z.array(inspectionCountItemSchema).min(1).max(100),
  })
  .refine((value) => new Set(value.counts.map((item) => item.lotId)).size === value.counts.length, {
    message: 'Mỗi lô hàng chỉ được kiểm đếm một lần trong cùng lần gửi.',
    path: ['counts'],
  });
export type SubmitInspectionCountsInput = z.infer<typeof submitInspectionCountsSchema>;

export const attachInspectionPhotoSchema = z.object({
  fileObjectId: z.string().cuid(),
  caption: z.string().trim().max(300).optional(),
});
export type AttachInspectionPhotoInput = z.infer<typeof attachInspectionPhotoSchema>;

export const listVisitsQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  status: z.enum(['PENDING', 'COUNTED', 'DISCREPANCY', 'INVESTIGATION']).optional(),
  page,
  limit,
});
export type ListVisitsQueryInput = z.infer<typeof listVisitsQuerySchema>;

export const listInspectionReportsQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  status: z.enum(['PENDING', 'COUNTED', 'DISCREPANCY', 'INVESTIGATION']).optional(),
  requiresInvestigation: boolQuery,
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page,
  limit,
});
export type ListInspectionReportsQueryInput = z.infer<typeof listInspectionReportsQuerySchema>;

// --------------------------------------------------------------------- QC

export const qcChecklistItemSchema = z.object({
  key: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(191),
  required: z.boolean().optional().default(true),
});
export type QcChecklistItemInput = z.infer<typeof qcChecklistItemSchema>;

export const createQcChecklistSchema = z.object({
  name: z.string().trim().min(3).max(191),
  categoryId: z.string().cuid().optional(),
  description: z.string().trim().max(500).optional(),
  items: z.array(qcChecklistItemSchema).min(1).max(100),
});
export type CreateQcChecklistInput = z.infer<typeof createQcChecklistSchema>;

export const listQcChecklistsQuerySchema = z.object({
  categoryId: z.string().cuid().optional(),
  includeInactive: boolQuery,
});
export type ListQcChecklistsQueryInput = z.infer<typeof listQcChecklistsQuerySchema>;

export const qcReportItemSchema = z.object({
  key: z.string().trim().min(1).max(64),
  label: z.string().trim().max(191).optional(),
  passed: z.boolean(),
  required: z.boolean().optional(),
  note: z.string().trim().max(500).optional(),
  defect: z.string().trim().max(500).optional(),
});
export type QcReportItemInput = z.infer<typeof qcReportItemSchema>;

export const qcDefectSchema = z.object({
  code: z.string().trim().max(64).optional(),
  description: z.string().trim().min(1).max(500),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  quantity: z.number().int().min(0).max(1_000_000).optional(),
});
export type QcDefectInput = z.infer<typeof qcDefectSchema>;

export const qcMediaSchema = z.object({
  fileObjectId: z.string().cuid(),
  kind: z.enum(['PHOTO', 'VIDEO']).default('PHOTO'),
  caption: z.string().trim().max(300).optional(),
});
export type QcMediaInput = z.infer<typeof qcMediaSchema>;

export const createQcReportSchema = z
  .object({
    orderId: z.string().cuid().optional(),
    lotId: z.string().cuid().optional(),
    campaignId: z.string().cuid().optional(),
    templateId: z.string().cuid().optional(),
    passed: z.boolean(),
    items: z.array(qcReportItemSchema).max(100).optional(),
    defects: z.array(qcDefectSchema).max(100).optional(),
    media: z.array(qcMediaSchema).max(30).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((value) => Boolean(value.orderId || value.lotId || value.campaignId), {
    message: 'Cần chọn đơn hàng, lô hàng hoặc chương trình để ghi nhận QC.',
    path: ['lotId'],
  });
export type CreateQcReportInput = z.infer<typeof createQcReportSchema>;

export const qcDecisionSchema = z
  .object({
    decision: z.enum(['REMEDY', 'DISCOUNT', 'REJECT_LOT', 'COMPENSATION']),
    note: z.string().trim().min(3).max(1000),
    remedyDueAt: z.coerce.date().optional(),
    discountAmount: z.number().min(0).max(1_000_000_000_000).optional(),
    compensationAmount: z.number().min(0).max(1_000_000_000_000).optional(),
    currency: z.string().trim().length(3).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'REMEDY' && !value.remedyDueAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Yêu cầu khắc phục cần hạn hoàn thành.',
        path: ['remedyDueAt'],
      });
    }
    if (value.decision === 'DISCOUNT' && !value.discountAmount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Giảm giá lô hàng cần số tiền giảm.',
        path: ['discountAmount'],
      });
    }
    if (value.decision === 'COMPENSATION' && !value.compensationAmount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Bồi hoàn cần số tiền yêu cầu.',
        path: ['compensationAmount'],
      });
    }
  });
export type QcDecisionInput = z.infer<typeof qcDecisionSchema>;

export const listQcReportsQuerySchema = z.object({
  orderId: z.string().cuid().optional(),
  lotId: z.string().cuid().optional(),
  campaignId: z.string().cuid().optional(),
  passed: boolQuery,
  decision: z.enum(['REMEDY', 'DISCOUNT', 'REJECT_LOT', 'COMPENSATION']).optional(),
  page,
  limit,
});
export type ListQcReportsQueryInput = z.infer<typeof listQcReportsQuerySchema>;
