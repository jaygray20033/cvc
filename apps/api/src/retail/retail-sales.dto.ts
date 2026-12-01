import { z } from 'zod';

// Money with at most 2 decimals; a sale price may be zero but never negative.
const salePrice = z
  .number()
  .min(0)
  .max(1_000_000_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: 'Số tiền tối đa 2 chữ số thập phân.',
  });

const quantity = z.number().int().min(1).max(1_000_000);

const saleLineSchema = z
  .object({
    productId: z.string().cuid().optional(),
    sku: z.string().trim().min(1).max(32).optional(),
    quantity,
    unitPrice: salePrice,
  })
  .superRefine((value, ctx) => {
    if (!value.productId && !value.sku) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Mỗi dòng bán cần productId hoặc SKU.',
        path: ['productId'],
      });
    }
  });
export type SaleLineInput = z.infer<typeof saleLineSchema>;

// P4.42 — manual sale entry. clientRef is the cashier/POS transaction code used
// to reject a duplicate submission; soldAt defaults to now.
export const createSaleSchema = z.object({
  storeId: z.string().cuid(),
  campaignId: z.string().cuid().optional(),
  clientRef: z.string().trim().min(1).max(120).optional(),
  soldAt: z.coerce.date().optional(),
  note: z.string().trim().max(500).optional(),
  lines: z.array(saleLineSchema).min(1).max(200),
});
export type CreateSaleInput = z.infer<typeof createSaleSchema>;

// POST /retail/sales/scan — a QR payload is the product SKU, product id or an
// active resale listing id. Price falls back to the listing price when omitted.
export const scanSaleSchema = z.object({
  storeId: z.string().cuid(),
  code: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(100_000).default(1),
  unitPrice: salePrice.optional(),
  campaignId: z.string().cuid().optional(),
  clientRef: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().max(500).optional(),
});
export type ScanSaleInput = z.infer<typeof scanSaleSchema>;

// POST /retail/pos-sync — best-effort batch ingest. externalId is mapped to
// clientRef so replaying the same batch skips already-recorded sales.
export const posSyncSchema = z.object({
  storeId: z.string().cuid(),
  transactions: z
    .array(
      z.object({
        externalId: z.string().trim().min(1).max(120),
        soldAt: z.coerce.date().optional(),
        note: z.string().trim().max(500).optional(),
        lines: z.array(saleLineSchema).min(1).max(200),
      }),
    )
    .min(1)
    .max(200),
});
export type PosSyncInput = z.infer<typeof posSyncSchema>;

// POST /retail/sales/import — CSV text. dryRun = preview only. onError 'abort'
// cancels the whole file, 'skip' imports the valid rows and reports the rest.
export const importSalesSchema = z.object({
  storeId: z.string().cuid(),
  fileName: z.string().trim().min(1).max(255),
  content: z.string().min(1).max(5_000_000),
  onError: z.enum(['abort', 'skip']).default('abort'),
  dryRun: z.boolean().default(false),
  campaignId: z.string().cuid().optional(),
});
export type ImportSalesInput = z.infer<typeof importSalesSchema>;

export const reverseSaleSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type ReverseSaleInput = z.infer<typeof reverseSaleSchema>;

export const listSalesQuerySchema = z.object({
  storeId: z.string().cuid().optional(),
  campaignId: z.string().cuid().optional(),
  status: z.enum(['COMPLETED', 'REVERSED']).optional(),
  source: z.enum(['MANUAL', 'IMPORT', 'SCAN', 'POS_SYNC']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListSalesQueryInput = z.infer<typeof listSalesQuerySchema>;
