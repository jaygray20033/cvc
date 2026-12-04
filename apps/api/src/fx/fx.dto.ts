import { z } from 'zod';

const currencyCode = z
  .string()
  .trim()
  .length(3)
  .regex(/^[A-Za-z]{3}$/, 'Mã tiền tệ phải gồm 3 chữ cái ISO (ví dụ CNY, VND).')
  .transform((v) => v.toUpperCase());

const moneyAmount = z
  .number()
  .positive()
  .max(1_000_000_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: 'Số tiền tối đa 2 chữ số thập phân.',
  });

const nonNegativeMoney = z
  .number()
  .min(0)
  .max(1_000_000_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: 'Phí tối đa 2 chữ số thập phân.',
  });

export const proposeFxRateSchema = z
  .object({
    baseCode: currencyCode.default('CNY'),
    quoteCode: currencyCode.default('VND'),
    rate: z.number().positive().max(1_000_000_000),
    effectiveAt: z.coerce.date().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((data) => data.baseCode !== data.quoteCode, {
    path: ['quoteCode'],
    message: 'Đồng tiền cơ sở và đồng tiền định giá phải khác nhau.',
  });
export type ProposeFxRateInput = z.infer<typeof proposeFxRateSchema>;

export const approveFxRateSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ApproveFxRateInput = z.infer<typeof approveFxRateSchema>;

export const rejectFxRateSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectFxRateInput = z.infer<typeof rejectFxRateSchema>;

export const listFxRatesSchema = z.object({
  baseCode: currencyCode.optional(),
  quoteCode: currencyCode.optional(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListFxRatesInput = z.infer<typeof listFxRatesSchema>;

export const activeFxRateQuerySchema = z.object({
  baseCode: currencyCode.default('CNY'),
  quoteCode: currencyCode.default('VND'),
});
export type ActiveFxRateQueryInput = z.infer<typeof activeFxRateQuerySchema>;

export const createFxSettlementSchema = z.object({
  direction: z.enum(['OUTBOUND', 'INBOUND']).default('OUTBOUND'),
  exchangeRateId: z.string().cuid(),
  foreignAmount: moneyAmount,
  quoteAmount: moneyAmount.optional(),
  feeAmount: nonNegativeMoney.default(0),
  feeCurrency: currencyCode.optional(),
  externalRef: z.string().trim().min(3).max(100),
  transferredAt: z.coerce.date(),
  fileObjectIds: z.array(z.string().cuid()).min(1).max(10),
  voucherKind: z
    .enum(['REMITTANCE_SLIP', 'INVOICE', 'CONTRACT', 'OTHER'])
    .default('REMITTANCE_SLIP'),
  orderId: z.string().trim().min(1).max(64).optional(),
  campaignId: z.string().trim().min(1).max(64).optional(),
  supplierId: z.string().trim().min(1).max(64).optional(),
  counterpartyName: z.string().trim().min(2).max(191).optional(),
  note: z.string().trim().max(500).optional(),
});
export type CreateFxSettlementInput = z.infer<typeof createFxSettlementSchema>;

export const fxReconciliationChecklistSchema = z.object({
  matchedVoucher: z.boolean(),
  matchedLockedRate: z.boolean(),
  matchedForeignAmount: z.boolean(),
  matchedQuoteAmount: z.boolean(),
  matchedCounterparty: z.boolean(),
});
export type FxReconciliationChecklistInput = z.infer<typeof fxReconciliationChecklistSchema>;

export const reconcileFxSettlementSchema = z.object({
  checklist: fxReconciliationChecklistSchema,
  note: z.string().trim().max(500).optional(),
});
export type ReconcileFxSettlementInput = z.infer<typeof reconcileFxSettlementSchema>;

export const rejectFxSettlementSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectFxSettlementInput = z.infer<typeof rejectFxSettlementSchema>;

export const listFxSettlementsSchema = z.object({
  status: z.enum(['PENDING_APPROVAL', 'RECONCILED', 'REJECTED', 'CANCELLED']).optional(),
  baseCurrency: currencyCode.optional(),
  orderId: z.string().trim().max(64).optional(),
  supplierId: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListFxSettlementsInput = z.infer<typeof listFxSettlementsSchema>;
