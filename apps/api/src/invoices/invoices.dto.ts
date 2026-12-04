import { z } from 'zod';

const moneyPositive = z
  .number()
  .positive()
  .max(1_000_000_000_000)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, {
    message: 'Số tiền tối đa 2 chữ số thập phân.',
  });

const moneyNonNegative = z
  .number()
  .min(0)
  .max(1_000_000_000_000)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, {
    message: 'Số tiền tối đa 2 chữ số thập phân.',
  });

export const createManualInvoiceSchema = z.object({
  serialNo: z
    .string()
    .trim()
    .min(1, 'Ký hiệu hóa đơn là bắt buộc.')
    .max(32)
    .transform((v) => v.toUpperCase()),
  externalInvoiceNo: z.string().trim().min(1, 'Số hóa đơn là bắt buộc.').max(64),
  issuedAt: z.coerce.date().optional(),
  lookupCode: z.string().trim().min(1).max(100).optional(),
  lookupUrl: z.string().trim().url('Link tra cứu không hợp lệ.').max(500).optional(),
  buyerName: z.string().trim().min(1, 'Tên người mua là bắt buộc.').max(191),
  buyerTaxCode: z.string().trim().max(32).optional(),
  buyerAddress: z.string().trim().max(300).optional(),
  buyerEmail: z.string().trim().email('Email người mua không hợp lệ.').max(191).optional(),
  ownerType: z.enum(['user', 'order', 'store', 'supplier']).optional(),
  ownerId: z.string().trim().min(1).max(64).optional(),
  orderId: z.string().cuid().optional(),
  paymentId: z.string().cuid().optional(),
  settlementId: z.string().cuid().optional(),
  subtotalAmount: moneyNonNegative.optional(),
  taxRate: z.number().min(0).max(100).optional(),
  taxAmount: moneyNonNegative.optional(),
  amount: moneyPositive,
  currency: z
    .string()
    .trim()
    .length(3)
    .default('VND')
    .transform((v) => v.toUpperCase()),
  pdfFileObjectId: z.string().cuid().optional(),
  xmlFileObjectId: z.string().cuid().optional(),
  note: z.string().trim().max(500).optional(),
});
export type CreateManualInvoiceInput = z.infer<typeof createManualInvoiceSchema>;

export const adjustInvoiceSchema = z
  .object({
    kind: z.enum(['CANCELLATION', 'ADJUSTMENT', 'REPLACEMENT']),
    reason: z.string().trim().min(3, 'Lý do hủy/điều chỉnh/thay thế tối thiểu 3 ký tự.').max(500),
    serialNo: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .transform((v) => v.toUpperCase())
      .optional(),
    externalInvoiceNo: z.string().trim().min(1).max(64).optional(),
    issuedAt: z.coerce.date().optional(),
    lookupCode: z.string().trim().min(1).max(100).optional(),
    lookupUrl: z.string().trim().url('Link tra cứu không hợp lệ.').max(500).optional(),
    buyerName: z.string().trim().min(1).max(191).optional(),
    buyerTaxCode: z.string().trim().max(32).optional(),
    buyerAddress: z.string().trim().max(300).optional(),
    buyerEmail: z.string().trim().email('Email người mua không hợp lệ.').max(191).optional(),
    subtotalAmount: moneyNonNegative.optional(),
    taxRate: z.number().min(0).max(100).optional(),
    taxAmount: moneyNonNegative.optional(),
    amount: moneyPositive.optional(),
    pdfFileObjectId: z.string().cuid().optional(),
    xmlFileObjectId: z.string().cuid().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.kind === 'ADJUSTMENT' || data.kind === 'REPLACEMENT') {
      if (!data.serialNo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['serialNo'],
          message: 'Ký hiệu hóa đơn mới là bắt buộc khi điều chỉnh hoặc thay thế.',
        });
      }
      if (!data.externalInvoiceNo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['externalInvoiceNo'],
          message: 'Số hóa đơn mới là bắt buộc khi điều chỉnh hoặc thay thế.',
        });
      }
    }
  });
export type AdjustInvoiceInput = z.infer<typeof adjustInvoiceSchema>;

export const markInvoiceExemptionSchema = z.object({
  sourceType: z.enum(['payment', 'settlement']),
  sourceId: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(3, 'Lý do không xuất hóa đơn tối thiểu 3 ký tự.').max(500),
});
export type MarkInvoiceExemptionInput = z.infer<typeof markInvoiceExemptionSchema>;

export const listInvoicesQuerySchema = z.object({
  status: z.enum(['DRAFT', 'ISSUED', 'PAID', 'CANCELLED', 'REPLACED', 'ADJUSTED']).optional(),
  kind: z.enum(['ORIGINAL', 'ADJUSTMENT', 'REPLACEMENT', 'CANCELLATION']).optional(),
  q: z.string().trim().max(100).optional(),
  paymentId: z.string().trim().max(64).optional(),
  settlementId: z.string().trim().max(64).optional(),
  orderId: z.string().trim().max(64).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListInvoicesQueryInput = z.infer<typeof listInvoicesQuerySchema>;

export const exportInvoicesQuerySchema = z.object({
  format: z.enum(['xlsx', 'csv', 'json']).default('xlsx'),
  status: z.enum(['DRAFT', 'ISSUED', 'PAID', 'CANCELLED', 'REPLACED', 'ADJUSTED']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
export type ExportInvoicesQueryInput = z.infer<typeof exportInvoicesQuerySchema>;
