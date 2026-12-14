import { z } from 'zod';

// H5.4 — Sourcing Warehouse ("Kho dữ liệu Nguồn hàng & Báo giá") query & re-quote DTOs.
export const sourcingWarehouseSearchSchema = z.object({
  review: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(120).optional(),
  categoryId: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type SourcingWarehouseSearchInput = z.infer<typeof sourcingWarehouseSearchSchema>;

export const sourcingWarehouseRequoteSchema = z
  .object({
    productId: z.string().trim().min(1).max(64),
    quantity: z.number().int().min(1).max(100_000_000),
    unit: z.string().trim().min(1).max(32).optional(),
    supplierIds: z.array(z.string().trim().min(1).max(64)).min(1).max(10),
    requestId: z.string().trim().max(64).optional(),
    dispatchToCn: z.boolean().default(false),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((input) => !input.dispatchToCn || Boolean(input.requestId), {
    message: 'requestId is required when dispatchToCn is true.',
    path: ['requestId'],
  });

export type SourcingWarehouseRequoteInput = z.infer<typeof sourcingWarehouseRequoteSchema>;
