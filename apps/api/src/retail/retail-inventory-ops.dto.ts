import { z } from 'zod';

// P4.43 — inventory reads, reasoned adjustments/stock counts and restock
// requests. `store` is a store id or an empty value for the central warehouse.

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(50);

export const listInventoryQuerySchema = z.object({
  store: z.string().trim().max(64).optional(),
  sku: z.string().trim().max(64).optional(),
  lowStockOnly: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((value) => value === true || value === 'true' || value === '1')
    .optional(),
  page,
  limit,
});
export type ListInventoryQueryInput = z.infer<typeof listInventoryQuerySchema>;

export const createAdjustmentSchema = z
  .object({
    storeId: z.string().cuid().optional(),
    lotId: z.string().cuid().optional(),
    productId: z.string().cuid().optional(),
    quantity: z.number().int().min(-1_000_000).max(1_000_000).optional(),
    countedQuantity: z.number().int().min(0).max(1_000_000).optional(),
    reason: z.string().trim().min(3).max(500),
    note: z.string().trim().max(500).optional(),
  })
  .refine((value) => value.quantity !== undefined || value.countedQuantity !== undefined, {
    message: 'Cần nhập số lượng điều chỉnh hoặc số lượng kiểm đếm thực tế.',
    path: ['quantity'],
  })
  .refine((value) => Boolean(value.lotId || value.productId), {
    message: 'Cần chọn lô hàng hoặc sản phẩm.',
    path: ['lotId'],
  });
export type CreateAdjustmentInput = z.infer<typeof createAdjustmentSchema>;

export const createStockCountSchema = z.object({
  storeId: z.string().cuid().optional(),
  lotId: z.string().cuid(),
  countedQuantity: z.number().int().min(0).max(1_000_000),
  reason: z.string().trim().min(3).max(500).optional(),
  note: z.string().trim().max(500).optional(),
});
export type CreateStockCountInput = z.infer<typeof createStockCountSchema>;

export const decideAdjustmentSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type DecideAdjustmentInput = z.infer<typeof decideAdjustmentSchema>;

export const rejectAdjustmentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectAdjustmentInput = z.infer<typeof rejectAdjustmentSchema>;

export const listAdjustmentsQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  page,
  limit,
});
export type ListAdjustmentsQueryInput = z.infer<typeof listAdjustmentsQuerySchema>;

export const createRestockRequestSchema = z.object({
  storeId: z.string().cuid(),
  productId: z.string().cuid(),
  quantity: z.number().int().min(1).max(1_000_000),
  sourceCampaignId: z.string().cuid().optional(),
  sourceLotId: z.string().cuid().optional(),
  reason: z.string().trim().max(500).optional(),
});
export type CreateRestockRequestInput = z.infer<typeof createRestockRequestSchema>;

export const listRestockRequestsQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  status: z.enum(['OPEN', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
  page,
  limit,
});
export type ListRestockRequestsQueryInput = z.infer<typeof listRestockRequestsQuerySchema>;

export const approveRestockRequestSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ApproveRestockRequestInput = z.infer<typeof approveRestockRequestSchema>;

export const rejectRestockRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectRestockRequestInput = z.infer<typeof rejectRestockRequestSchema>;
