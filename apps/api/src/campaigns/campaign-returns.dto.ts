import { z } from 'zod';

// P4.36 — inputs for the 45-day + 3% return flow. Units are whole numbers and
// every money step is VND with at most 2 decimals (Decimal(18,2)).
const returnItemSchema = z.object({
  productId: z.string().cuid(),
  quantity: z.number().int().min(1).max(1_000_000),
});

const note = z.string().trim().min(3).max(1000);

// Omitted items = everything still eligible for this participation.
export const createReturnSchema = z.object({
  items: z.array(returnItemSchema).min(1).max(50).optional(),
  reason: note.optional(),
});
export type CreateReturnInput = z.infer<typeof createReturnSchema>;

// Staff records the inspection result before deciding.
export const inspectReturnSchema = z.object({
  note,
  storeId: z.string().cuid().optional(),
});
export type InspectReturnInput = z.infer<typeof inspectReturnSchema>;

// Approving fewer units than asked is the normal "partial return" case; the
// payout is rebuilt from what was approved. shippingFee (D5) is the way-back
// shipping charged to this person and must stay below value + bonus.
export const approveReturnSchema = z.object({
  items: z.array(returnItemSchema).min(1).max(50).optional(),
  shippingFee: z.number().int().min(0).max(1_000_000_000).optional(),
  note: z.string().trim().max(1000).optional(),
});
export type ApproveReturnInput = z.infer<typeof approveReturnSchema>;

export const rejectReturnSchema = z.object({ note });
export type RejectReturnInput = z.infer<typeof rejectReturnSchema>;

// The bank transfer is done outside the system: proof image + its reference.
export const completeReturnSchema = z.object({
  fileObjectId: z.string().cuid(),
  transactionRef: z.string().trim().min(3).max(100),
  bankAccountId: z.string().cuid().optional(),
  paidAt: z.coerce.date().optional(),
  note: z.string().trim().max(500).optional(),
});
export type CompleteReturnInput = z.infer<typeof completeReturnSchema>;

export const cancelReturnSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type CancelReturnInput = z.infer<typeof cancelReturnSchema>;

export const listReturnsQuerySchema = z.object({
  status: z
    .enum(['ELIGIBLE', 'REQUESTED', 'INSPECTING', 'APPROVED', 'REJECTED', 'REFUNDED', 'CANCELLED'])
    .optional(),
  campaignId: z.string().cuid().optional(),
  participationId: z.string().cuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListReturnsQueryInput = z.infer<typeof listReturnsQuerySchema>;
