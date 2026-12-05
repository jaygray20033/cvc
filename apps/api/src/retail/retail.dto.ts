import { z } from 'zod';

// P4.39 — catalog filters. `category` is the category slug (same as the public
// catalog), `q` searches the listing title / product name / SKU.
export const listRetailListingsSchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListRetailListingsQueryInput = z.infer<typeof listRetailListingsSchema>;

const moneyAmount = z
  .number()
  .positive()
  .max(1_000_000_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: 'Số tiền tối đa 2 chữ số thập phân.',
  });

export const signMethodSchema = z.enum(['OTP', 'E_SIGN', 'WET_INK', 'MANUAL']);
export type RetailSignMethodInput = z.infer<typeof signMethodSchema>;

// P4.40 — register a quantity of a listing at a point of sale. The quantity is
// reserved atomically; the store must be an active store.
export const createRetailRegistrationSchema = z.object({
  listingId: z.string().cuid(),
  storeId: z.string().cuid(),
  quantity: z.number().int().min(1).max(1_000_000),
  note: z.string().trim().max(500).optional(),
});
export type CreateRetailRegistrationInput = z.infer<typeof createRetailRegistrationSchema>;

export const signRetailRegistrationSchema = z.object({
  method: signMethodSchema.default('MANUAL'),
  note: z.string().trim().max(500).optional(),
});
export type SignRetailRegistrationInput = z.infer<typeof signRetailRegistrationSchema>;

// P5.11 — the deposit endpoint creates the payment request when called without
// proof fields and submits the transfer screenshot when they are present. All
// proof fields travel together; a partial set is rejected.
export const retailDepositSchema = z
  .object({
    fileObjectId: z.string().cuid().optional(),
    amount: moneyAmount.optional(),
    transferredAt: z.coerce.date().optional(),
    senderBank: z.string().trim().min(2).max(100).optional(),
    transactionRef: z.string().trim().min(3).max(100).optional(),
    note: z.string().trim().max(255).optional(),
  })
  .superRefine((value, ctx) => {
    const proofFields = ['fileObjectId', 'amount', 'transferredAt', 'senderBank', 'transactionRef'];
    const present = proofFields.filter((field) => value[field as keyof typeof value] !== undefined);
    if (present.length > 0 && present.length < proofFields.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Cần gửi đủ ảnh minh chứng, số tiền, thời điểm, ngân hàng gửi và mã giao dịch.',
        path: ['fileObjectId'],
      });
    }
  });
export type RetailDepositInput = z.infer<typeof retailDepositSchema>;

export const cancelRetailRegistrationSchema = z.object({
  reason: z.string().trim().min(3).max(500).optional(),
});
export type CancelRetailRegistrationInput = z.infer<typeof cancelRetailRegistrationSchema>;

export const listRetailRegistrationsQuerySchema = z.object({
  status: z
    .enum(['REGISTERED', 'PENDING_SIGN', 'PENDING_DEPOSIT', 'ACTIVE', 'REJECTED', 'CANCELLED'])
    .optional(),
  listingId: z.string().cuid().optional(),
  userId: z.string().cuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListRetailRegistrationsQueryInput = z.infer<typeof listRetailRegistrationsQuerySchema>;

export const approveRetailRegistrationSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ApproveRetailRegistrationInput = z.infer<typeof approveRetailRegistrationSchema>;

export const rejectRetailRegistrationSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectRetailRegistrationInput = z.infer<typeof rejectRetailRegistrationSchema>;

export const approveRetailDepositSchema = z.object({
  receivedAmount: moneyAmount,
  note: z.string().trim().max(500).optional(),
});
export type ApproveRetailDepositInput = z.infer<typeof approveRetailDepositSchema>;

export const rejectRetailDepositSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectRetailDepositInput = z.infer<typeof rejectRetailDepositSchema>;

export const createRetailStoreSchema = z.object({
  name: z.string().trim().min(2).max(191),
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9-]{2,32}$/, 'Mã điểm bán chỉ gồm chữ in hoa, số và dấu gạch ngang.')
    .optional(),
  province: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(20).optional(),
});
export type CreateRetailStoreInput = z.infer<typeof createRetailStoreSchema>;
