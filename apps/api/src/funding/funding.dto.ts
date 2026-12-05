import { z } from 'zod';

// P4.50 — funding referral. CVC is NOT a credit institution: it only forwards
// an application to an appraisal partner and records that partner's decision.
// The exact disclaimer is stored on every application (DoD).
export const FUNDING_DISCLAIMER =
  'CVC không phải tổ chức cấp tín dụng. Hồ sơ chỉ được chuyển tới đối tác thẩm định; CVC không cam kết cấp vốn.';
export const FUNDING_DISCLAIMER_VERSION = 'v1';

export const fundingDocumentKindSchema = z.enum([
  'BUSINESS_LICENSE',
  'FINANCIAL_STATEMENT',
  'BANK_STATEMENT',
  'OTHER',
]);
export type FundingDocumentKind = z.infer<typeof fundingDocumentKindSchema>;

export const fundingStatusSchema = z.enum([
  'SUBMITTED',
  'REVIEWING',
  'NEED_MORE_DOCS',
  'FORWARDED',
  'DECIDED',
]);
export type FundingStatusValue = z.infer<typeof fundingStatusSchema>;

export const fundingDecisionSchema = z.enum(['APPROVED', 'DECLINED']);
export type FundingDecisionValue = z.infer<typeof fundingDecisionSchema>;

export const fundingDocumentSchema = z.object({
  fileObjectId: z.string().cuid(),
  kind: fundingDocumentKindSchema.default('OTHER'),
  name: z.string().trim().max(191).optional(),
});
export type FundingDocumentInput = z.infer<typeof fundingDocumentSchema>;

export const createFundingApplicationSchema = z.object({
  businessName: z.string().trim().min(1).max(191),
  businessType: z.string().trim().max(64).optional(),
  taxCode: z.string().trim().max(64).optional(),
  contactName: z.string().trim().max(191).optional(),
  contactPhone: z.string().trim().max(32).optional(),
  contactEmail: z.string().trim().email().max(191).optional(),
  // Optional linked sourcing order & applicant's own capital (tests.mjs #8).
  orderId: z.string().trim().min(1).max(64).optional(),
  ownCapital: z.coerce.number().min(0).max(1_000_000_000_000).optional(),
  // Demo amounts are in CNY (see P4.50); VND stays available for local use.
  amountRequested: z.coerce.number().positive().max(1_000_000_000_000),
  currency: z.enum(['CNY', 'VND']).default('CNY'),
  purpose: z.string().trim().min(5).max(1000),
  documents: z.array(fundingDocumentSchema).max(20).optional(),
  // The applicant must explicitly acknowledge the stored disclaimer.
  acceptDisclaimer: z.literal(true),
});
export type CreateFundingApplicationInput = z.infer<typeof createFundingApplicationSchema>;

export const listFundingApplicationsQuerySchema = z.object({
  status: fundingStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListFundingApplicationsQueryInput = z.infer<typeof listFundingApplicationsQuerySchema>;

export const adminListFundingApplicationsQuerySchema = listFundingApplicationsQuerySchema.extend({
  userId: z.string().cuid().optional(),
  q: z.string().trim().min(1).max(100).optional(),
});
export type AdminListFundingApplicationsQueryInput = z.infer<
  typeof adminListFundingApplicationsQuerySchema
>;

export const reviewFundingApplicationSchema = z
  .object({
    action: z.enum(['REVIEWING', 'NEED_MORE_DOCS']),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((value) => value.action !== 'NEED_MORE_DOCS' || Boolean(value.note), {
    message: 'Cần ghi rõ tài liệu cần bổ sung.',
    path: ['note'],
  });
export type ReviewFundingApplicationInput = z.infer<typeof reviewFundingApplicationSchema>;

export const forwardFundingApplicationSchema = z.object({
  partnerName: z.string().trim().min(1).max(191),
  note: z.string().trim().max(1000).optional(),
});
export type ForwardFundingApplicationInput = z.infer<typeof forwardFundingApplicationSchema>;

export const decideFundingApplicationSchema = z.object({
  decision: fundingDecisionSchema,
  note: z.string().trim().max(1000).optional(),
});
export type DecideFundingApplicationInput = z.infer<typeof decideFundingApplicationSchema>;

export const addFundingDocumentsSchema = z.object({
  documents: z.array(fundingDocumentSchema).min(1).max(20),
});
export type AddFundingDocumentsInput = z.infer<typeof addFundingDocumentsSchema>;
