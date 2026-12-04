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

export const approvePaymentSchema = z.object({
  // Admin enters the amount actually seen on the bank statement.
  receivedAmount: moneyAmount,
  note: z.string().trim().max(500).optional(),
});
export type ApprovePaymentInput = z.infer<typeof approvePaymentSchema>;

export const rejectPaymentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectPaymentInput = z.infer<typeof rejectPaymentSchema>;

export const requestMorePaymentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RequestMorePaymentInput = z.infer<typeof requestMorePaymentSchema>;

export const paymentStatuses = [
  'AWAITING_PROOF',
  'PROOF_SUBMITTED',
  'APPROVED',
  'PARTIAL',
  'REJECTED',
  'EXPIRED',
  'CONFIRMED',
] as const;

export const listAdminPaymentsSchema = z.object({
  status: z.enum(paymentStatuses).optional(),
  orderId: z.string().cuid().optional(),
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
