import { z } from 'zod';

const quantity = z.number().int().min(1).max(1_000_000);

// P4.41 — an ops allocation from the central warehouse of a campaign to a store.
export const allocationLineSchema = z.object({
  productId: z.string().cuid(),
  quantity,
});
export type AllocationLineInput = z.infer<typeof allocationLineSchema>;

export const createAllocationSchema = z
  .object({
    campaignId: z.string().cuid(),
    storeId: z.string().cuid(),
    lines: z.array(allocationLineSchema).min(1).max(100),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const line of value.lines) {
      if (seen.has(line.productId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Mỗi sản phẩm chỉ được xuất hiện một lần trong phiếu phân bổ.',
          path: ['lines'],
        });
        return;
      }
      seen.add(line.productId);
    }
  });
export type CreateAllocationInput = z.infer<typeof createAllocationSchema>;

export const advanceAllocationSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type AdvanceAllocationInput = z.infer<typeof advanceAllocationSchema>;

export const listAllocationsQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  campaignId: z.string().cuid().optional(),
  status: z.enum(['ALLOCATED', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListAllocationsQueryInput = z.infer<typeof listAllocationsQuerySchema>;

// P4.41 — store-to-store transfer. The lot is optional: when absent the
// service picks the FEFO lot that actually holds the stock.
export const createTransferSchema = z
  .object({
    fromStoreId: z.string().cuid(),
    toStoreId: z.string().cuid(),
    productId: z.string().cuid(),
    lotId: z.string().cuid().optional(),
    campaignId: z.string().cuid().optional(),
    quantity,
    note: z.string().trim().max(500).optional(),
  })
  .refine((value) => value.fromStoreId !== value.toStoreId, {
    message: 'Điểm bán gửi và điểm bán nhận phải khác nhau.',
    path: ['toStoreId'],
  });
export type CreateTransferInput = z.infer<typeof createTransferSchema>;

export const receiveTransferSchema = z.object({
  receivedQuantity: z.number().int().min(0).max(1_000_000),
  discrepancyReason: z.string().trim().max(500).optional(),
  note: z.string().trim().max(500).optional(),
  receipts: z
    .array(
      z.object({
        fileObjectId: z.string().cuid().optional(),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .max(10)
    .optional(),
});
export type ReceiveTransferInput = z.infer<typeof receiveTransferSchema>;

export const listTransfersQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  campaignId: z.string().cuid().optional(),
  status: z.enum(['CREATED', 'IN_TRANSIT', 'RECEIVED', 'DISCREPANCY', 'CANCELLED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListTransfersQueryInput = z.infer<typeof listTransfersQuerySchema>;
