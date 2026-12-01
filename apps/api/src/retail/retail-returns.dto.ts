import { z } from 'zod';

// P4.45 — faulty/returned goods at a point of sale. A request always carries at
// least one photo; admin approval decides restock vs scrap.

const moneyAmount = z
  .number()
  .min(0)
  .max(1_000_000_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: 'Số tiền tối đa 2 chữ số thập phân.',
  });

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);

export const retailReturnLineSchema = z
  .object({
    productId: z.string().cuid().optional(),
    sku: z.string().trim().max(64).optional(),
    quantity: z.number().int().min(1).max(1_000_000),
    unitPrice: moneyAmount.optional(),
  })
  .refine((value) => Boolean(value.productId || value.sku), {
    message: 'Mỗi dòng trả hàng cần productId hoặc SKU.',
    path: ['productId'],
  });
export type RetailReturnLineInput = z.infer<typeof retailReturnLineSchema>;

export const createRetailReturnSchema = z.object({
  storeId: z.string().cuid(),
  saleId: z.string().cuid().optional(),
  reason: z.string().trim().min(3).max(1000),
  // Uploaded files are referenced by id/url; photos are mandatory (P4.45).
  photos: z.array(z.string().trim().min(1).max(500)).min(1).max(10),
  lines: z.array(retailReturnLineSchema).min(1).max(50),
});
export type CreateRetailReturnInput = z.infer<typeof createRetailReturnSchema>;

export const approveRetailReturnSchema = z.object({
  resolution: z.enum(['RESTOCK', 'SCRAP', 'EXCHANGE']),
  note: z.string().trim().max(1000).optional(),
});
export type ApproveRetailReturnInput = z.infer<typeof approveRetailReturnSchema>;

export const rejectRetailReturnSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
});
export type RejectRetailReturnInput = z.infer<typeof rejectRetailReturnSchema>;

export const listRetailReturnsQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
  page,
  limit,
});
export type ListRetailReturnsQueryInput = z.infer<typeof listRetailReturnsQuerySchema>;
