import { z } from 'zod';

// P4.44 — period settlement for consignment sales.

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);

export const settlementStatusSchema = z.enum([
  'DRAFT',
  'CONFIRMED_BY_RETAILER',
  'PENDING',
  'APPROVED',
  'DISPUTED',
  'PAID',
  'CANCELLED',
]);

export const generateSettlementSchema = z
  .object({
    storeId: z.string().cuid(),
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
    periodType: z.enum(['WEEKLY', 'MONTHLY']).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((value) => value.periodStart < value.periodEnd, {
    message: 'Ngày bắt đầu kỳ phải trước ngày kết thúc kỳ.',
    path: ['periodEnd'],
  });
export type GenerateSettlementInput = z.infer<typeof generateSettlementSchema>;

export const listSettlementsQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  status: settlementStatusSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page,
  limit,
});
export type ListSettlementsQueryInput = z.infer<typeof listSettlementsQuerySchema>;

export const disputeSettlementSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  evidenceFileIds: z.array(z.string().cuid()).max(10).optional(),
});
export type DisputeSettlementInput = z.infer<typeof disputeSettlementSchema>;

export const approveSettlementSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});
export type ApproveSettlementInput = z.infer<typeof approveSettlementSchema>;

export const paySettlementSchema = z.object({
  transactionRef: z.string().trim().min(3).max(100),
  paidAt: z.coerce.date().optional(),
  note: z.string().trim().max(500).optional(),
});
export type PaySettlementInput = z.infer<typeof paySettlementSchema>;
