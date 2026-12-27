import { CN_TASK_KINDS, isCnTeamCode, SOURCING_INCOTERMS } from '@cvc/shared';
import { z } from 'zod';

const positiveAmount = (digits: number, scale: number) =>
  z
    .string()
    .regex(new RegExp(`^\\d{1,${digits}}(?:\\.\\d{1,${scale}})?$`))
    .refine((value) => /[1-9]/.test(value), 'Amount must be positive');

export const salesOptionSchema = z.object({
  quoteId: z.string().min(1),
  priceCny: positiveAmount(14, 4),
  exchangeRate: positiveAmount(10, 2),
  terms: z
    .object({
      confirmed: z.literal(true),
      moq: z.number().int().min(1).max(100000000),
      leadTimeDays: z.number().int().min(1).max(365),
      incoterms: z.enum(SOURCING_INCOTERMS),
      deliveryConditions: z.string().trim().min(1).max(500),
      paymentTerms: z.string().trim().min(1).max(500),
      warrantyTerms: z.string().trim().min(1).max(300),
    })
    .strict(),
  notes: z.string().trim().max(2000),
  mediaFileIds: z.array(z.string().cuid()).max(12).optional(),
  specs: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        offered: z.string().trim().min(1).max(1000),
      }),
    )
    .max(100),
});
export const updateDraftSchema = z
  .object({
    token: z.string().length(64),
    option: salesOptionSchema.omit({ mediaFileIds: true }).strict(),
    extraSpecs: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(120),
            value: z.string().trim().min(1).max(1000),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();
export type UpdateDraftInput = z.infer<typeof updateDraftSchema>;
export const approvalSchema = z
  .object({
    token: z.string().length(64),
    option: salesOptionSchema,
    checks: z
      .object({
        company: z.literal(true),
        product: z.literal(true),
        pricing: z.literal(true),
        security: z.literal(true),
      })
      .strict(),
  })
  .strict();
export type ApprovalInput = z.infer<typeof approvalSchema>;
export const approveUpdateSchema = updateDraftSchema.extend({
  checks: approvalSchema.shape.checks,
});
export type ApproveUpdateInput = z.infer<typeof approveUpdateSchema>;
export const sendUpdateSchema = z
  .object({ confirmed: z.literal(true), quoteId: z.string().cuid(), token: z.string().length(64) })
  .strict();
export type SendUpdateInput = z.infer<typeof sendUpdateSchema>;
export const publishOptionsSchema = z
  .object({
    reviewed: z.literal(true),
    previewVersion: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    options: z.array(salesOptionSchema).min(1).max(10),
  })
  .refine(
    (input) => new Set(input.options.map((o) => o.quoteId)).size === input.options.length,
    'Duplicate quote',
  );

export type PublishOptionsInput = z.infer<typeof publishOptionsSchema>;

export const VN_INTAKE_SLA_FILTERS = [
  'ALL',
  'UNCLAIMED',
  'IN_REVIEW',
  'WAITING_CUSTOMER',
  'WARNING_12H',
  'BREACHED',
  'CN_QUOTED',
] as const;

export type VnIntakeSlaFilter = (typeof VN_INTAKE_SLA_FILTERS)[number];

export const VN_INTAKE_EDITABLE_STATUSES = [
  'IN_REVIEW',
  'WAITING_CUSTOMER_INFO',
  'READY_FOR_CN',
] as const;

export const SOURCING_CONTACT_CHANNELS = ['PHONE', 'ZALO', 'EMAIL', 'WEB_CHAT'] as const;

export const vnIntakeQueueQuerySchema = z.object({
  status: z
    .enum([
      'NEW',
      'IN_REVIEW',
      'WAITING_CUSTOMER_INFO',
      'READY_FOR_CN',
      'SENT_TO_CN',
      'CN_ACCEPTED',
      'CN_QUOTED',
      'PROPOSALS_PUBLISHED',
      'DEAL_ROOM_OPENED',
    ])
    .optional(),
  slaFilter: z.enum(VN_INTAKE_SLA_FILTERS).default('ALL'),
  teamCode: z.string().refine(isCnTeamCode).optional(),
  claimedBy: z.string().trim().max(64).optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export type VnIntakeQueueQueryInput = z.infer<typeof vnIntakeQueueQuerySchema>;

export const reassignVnIntakeSchema = z.object({
  assigneeUserId: z.string().trim().min(1).max(64),
  note: z.string().trim().max(500).optional(),
});

export type ReassignVnIntakeInput = z.infer<typeof reassignVnIntakeSchema>;

export const normalizedBilingualSpecSchema = z.object({
  key: z.string().trim().min(1).max(100),
  labelVi: z.string().trim().min(1).max(200),
  labelZh: z.string().trim().max(200).optional(),
  valueVi: z.string().trim().min(1).max(1000),
  valueZh: z.string().trim().max(1000).optional(),
  unit: z.string().trim().max(50).optional(),
});

export const intakeChecklistSchema = z.object({
  hasClearProductAndCategory: z.boolean(),
  hasSufficientSpecsOrSample: z.boolean(),
  hasConfirmedPurchaseDemand: z.boolean(),
  hasReviewedFiles: z.boolean(),
  hasProtectedCustomerData: z.boolean(),
});

export const updateVnIntakeSheetSchema = z.object({
  expectedVersion: z.string().datetime().optional(),
  normalizedProductNameVi: z.string().trim().max(200).nullable().optional(),
  normalizedProductNameZh: z.string().trim().max(200).nullable().optional(),
  confirmedCategoryId: z.string().trim().max(64).nullable().optional(),
  teamChangeConfirmed: z.boolean().optional(),
  targetCnTeamCode: z.string().refine(isCnTeamCode).nullable().optional(),
  normalizedSpecs: z.array(normalizedBilingualSpecSchema).max(50).optional(),
  normalizedQuantity: z.number().int().min(1).max(100_000_000).nullable().optional(),
  normalizedUnit: z.string().trim().min(1).max(32).nullable().optional(),
  internalNotesForCn: z.string().trim().max(4000).nullable().optional(),
  checklistState: intakeChecklistSchema.optional(),
  status: z.enum(VN_INTAKE_EDITABLE_STATUSES).optional(),
});

export type UpdateVnIntakeSheetInput = z.infer<typeof updateVnIntakeSheetSchema>;

export const promoteContactFileSchema = z.object({ expectedVersion: z.string().datetime() });
export const addCustomerContactLogSchema = z.object({
  expectedVersion: z.string().datetime().optional(),
  replyAt: z.string().datetime().optional(),
  channel: z.enum(SOURCING_CONTACT_CHANNELS),
  summary: z.string().trim().min(2).max(2000),
  addToSheet: z.boolean().optional(),
  customerReply: z.boolean().optional(),
  fileIds: z
    .array(z.string().cuid())
    .max(10)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
  manualContactConfirmed: z.boolean().optional(),
  markWaitingCustomerInfo: z.boolean().optional(),
  resumeInReview: z.boolean().optional(),
});

export type AddCustomerContactLogInput = z.infer<typeof addCustomerContactLogSchema>;

export const dispatchToCnSchema = z.object({
  expectedVersion: z.string().datetime().optional(),
  targetCnTeamCode: z.string().refine(isCnTeamCode).optional(),
  taskKind: z.enum(CN_TASK_KINDS).default('FULL_SOURCING'),
  internalNotesForCn: z.string().trim().max(4000).nullable().optional(),
});

export type DispatchToCnInput = z.infer<typeof dispatchToCnSchema>;

export const vnReplyClarificationSchema = z.object({
  cnTaskId: z.string().trim().min(1).max(64),
  message: z.string().trim().min(2).max(2000),
  replyToId: z.string().trim().max(64).optional(),
  markResolved: z.boolean().default(true),
});

export type VnReplyClarificationInput = z.infer<typeof vnReplyClarificationSchema>;
