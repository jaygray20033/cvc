import { z } from 'zod';

// P4.19 / P5.10 / P5.11 — manual P2P payment requests, VietQR, and 1..N proof submission (D3/D13).
const moneyAmount = z
  .number()
  .positive()
  .max(1_000_000_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: 'Số tiền tối đa 2 chữ số thập phân.',
  });

export const orderPaymentKindSchema = z.enum(['DEPOSIT', 'FINAL', 'SAMPLE_FEE']);
export type OrderPaymentKindInput = z.infer<typeof orderPaymentKindSchema>;

export const createOrderPaymentSchema = z.object({
  kind: orderPaymentKindSchema,
  note: z.string().trim().max(500).optional(),
});
export type CreateOrderPaymentInput = z.infer<typeof createOrderPaymentSchema>;

// P5.11: accepts either single `fileObjectId` (backward compatible) OR `fileObjectIds` (1..N).
// Requires at least one uploaded proof image/PDF — there is no "mark paid" without proof.
export const submitPaymentProofSchema = z
  .object({
    fileObjectId: z.string().cuid().optional(),
    fileObjectIds: z.array(z.string().cuid()).min(1).max(20).optional(),
    amount: moneyAmount,
    transferredAt: z.coerce.date().refine((value) => value.getTime() <= Date.now() + 10 * 60_000, {
      message: 'Thời điểm chuyển khoản không hợp lệ (không được ở tương lai).',
    }),
    senderBank: z.string().trim().min(2).max(100),
    senderName: z.string().trim().min(2).max(191).optional(),
    transactionRef: z.string().trim().min(3).max(100),
    note: z.string().trim().max(255).optional(),
  })
  .refine(
    (data) =>
      Boolean(data.fileObjectId) || Boolean(data.fileObjectIds && data.fileObjectIds.length > 0),
    {
      path: ['fileObjectIds'],
      message: 'Vui lòng tải lên ít nhất 1 ảnh hoặc tệp PDF minh chứng chuyển khoản.',
    },
  );
export type SubmitPaymentProofInput = z.infer<typeof submitPaymentProofSchema>;

export const paymentQrQuerySchema = z.object({
  format: z.enum(['json', 'svg', 'png']).default('json'),
  size: z.coerce.number().int().min(128).max(1024).default(512),
});
export type PaymentQrQueryInput = z.infer<typeof paymentQrQuerySchema>;

export const proofFileDownloadQuerySchema = z.object({
  variant: z.enum(['original', 'thumbnail']).default('original'),
});
export type ProofFileDownloadQueryInput = z.infer<typeof proofFileDownloadQuerySchema>;

export const paymentVerificationChecklistSchema = z.object({
  correctReceivingAccount: z.boolean(),
  correctAmount: z.boolean(),
  correctReference: z.boolean(),
  validTransferTime: z.boolean(),
  uniqueProofImage: z.boolean(),
  settledInBankStatement: z.boolean(),
});
export type PaymentVerificationChecklistInput = z.infer<typeof paymentVerificationChecklistSchema>;

export const approvePaymentSchema = z.object({
  // Admin enters the amount actually seen on the bank statement.
  receivedAmount: moneyAmount,
  // P5.12: 6-item reconciliation checklist (optional for legacy API callers,
  // strictly validated whenever supplied by the finance review workbench).
  checklist: paymentVerificationChecklistSchema.optional(),
  note: z.string().trim().max(500).optional(),
});
export type ApprovePaymentInput = z.infer<typeof approvePaymentSchema>;

export const paymentExceptionCodes = [
  'FAKE_OR_EDITED_PROOF',
  'THIRD_PARTY_UNVERIFIED',
  'WRONG_REFERENCE',
  'OTHER',
] as const;

export const rejectPaymentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  exceptionCode: z.enum(paymentExceptionCodes).optional(),
});
export type RejectPaymentInput = z.infer<typeof rejectPaymentSchema>;

export const requestMorePaymentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RequestMorePaymentInput = z.infer<typeof requestMorePaymentSchema>;

export const reopenExpiredPaymentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  extendHours: z.coerce.number().int().min(1).max(168).default(24),
});
export type ReopenExpiredPaymentInput = z.infer<typeof reopenExpiredPaymentSchema>;

export const reverseApprovedPaymentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type ReverseApprovedPaymentInput = z.infer<typeof reverseApprovedPaymentSchema>;

export const paymentStatuses = [
  'AWAITING_PROOF',
  'PROOF_SUBMITTED',
  'APPROVED',
  'PARTIAL',
  'REJECTED',
  'EXPIRED',
  'CONFIRMED',
] as const;

const booleanQueryParam = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return value;
}, z.boolean().optional());

export const listAdminPaymentsSchema = z.object({
  status: z.enum(paymentStatuses).optional(),
  purposeType: z.enum(['order', 'participation', 'retail_registration', 'fee']).optional(),
  orderId: z.string().cuid().optional(),
  overdueOnly: booleanQueryParam,
  awaitingSecondApproval: booleanQueryParam,
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListAdminPaymentsInput = z.infer<typeof listAdminPaymentsSchema>;

export const listMyPaymentsSchema = z.object({
  status: z.enum(paymentStatuses).optional(),
  purposeType: z.enum(['order', 'participation', 'retail_registration', 'fee']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListMyPaymentsInput = z.infer<typeof listMyPaymentsSchema>;
