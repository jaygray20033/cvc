import { z } from 'zod';

// P4.32 — sign / pay / proof inputs for a lot participation. Money stays in
// VND with at most 2 decimals (matches Decimal(18,2)).
const moneyAmount = z
  .number()
  .positive()
  .max(1_000_000_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: 'Số tiền tối đa 2 chữ số thập phân.',
  });

export const signMethodSchema = z.enum(['OTP', 'E_SIGN', 'WET_INK', 'MANUAL']);
export type SignMethodInput = z.infer<typeof signMethodSchema>;

export const signParticipationSchema = z.object({
  method: signMethodSchema.default('MANUAL'),
  note: z.string().trim().max(500).optional(),
});
export type SignParticipationInput = z.infer<typeof signParticipationSchema>;

export const requestParticipationPaymentSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type RequestParticipationPaymentInput = z.infer<typeof requestParticipationPaymentSchema>;

export const participationProofSchema = z.object({
  fileObjectId: z.string().cuid(),
  amount: moneyAmount,
  transferredAt: z.coerce.date(),
  senderBank: z.string().trim().min(2).max(100),
  transactionRef: z.string().trim().min(3).max(100),
  note: z.string().trim().max(255).optional(),
});
export type ParticipationProofInput = z.infer<typeof participationProofSchema>;

export const cancelParticipationSchema = z.object({
  reason: z.string().trim().min(3).max(500).optional(),
});
export type CancelParticipationInput = z.infer<typeof cancelParticipationSchema>;

export const approveParticipationPaymentSchema = z.object({
  // Amount actually seen on the bank statement.
  receivedAmount: moneyAmount,
  note: z.string().trim().max(500).optional(),
});
export type ApproveParticipationPaymentInput = z.infer<typeof approveParticipationPaymentSchema>;

export const rejectParticipationPaymentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectParticipationPaymentInput = z.infer<typeof rejectParticipationPaymentSchema>;

export const listParticipationsQuerySchema = z.object({
  status: z
    .enum(['PENDING_SIGN', 'PENDING_PAYMENT', 'PAID', 'ACTIVE', 'CANCELLED', 'EXPIRED'])
    .optional(),
  campaignId: z.string().cuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListParticipationsQueryInput = z.infer<typeof listParticipationsQuerySchema>;

// P4.35 — collect the whole share of a participation at a pick-up point.
export const pickupGoodsSchema = z.object({
  storeId: z.string().cuid(),
  scheduledAt: z.coerce.date().optional(),
  note: z.string().trim().max(300).optional(),
});
export type PickupGoodsInput = z.infer<typeof pickupGoodsSchema>;

// P4.35 — consign goods to a store to be sold on behalf. Omitted items = all
// the share that has not been handed over yet.
export const sendToResaleSchema = z.object({
  storeId: z.string().cuid(),
  title: z.string().trim().max(200).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().cuid(),
        quantity: z.number().int().min(1).max(1_000_000),
      }),
    )
    .max(50)
    .optional(),
});
export type SendToResaleInput = z.infer<typeof sendToResaleSchema>;
