import { CN_SOURCING_CHANNELS } from '@cvc/shared';
import { z } from 'zod';

// H5.4 — Sourcing Warehouse ("Kho dữ liệu Nguồn hàng & Báo giá") query & re-quote DTOs.
export const sourcingWarehouseSearchSchema = z.object({
  review: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(120).optional(),
  categoryId: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const supplierContactSchema = z
  .object({
    channel: z.enum(['WECHAT', 'PHONE', 'EMAIL', 'VISIT', 'OTHER']),
    summary: z.string().trim().min(1).max(1000),
  })
  .strict();
export type SupplierContactInput = z.infer<typeof supplierContactSchema>;

export const linkSupplierSchema = z
  .object({
    companyId: z.string().trim().min(1).max(64),
    creditCode: z.string().trim().min(1).max(64),
  })
  .strict();
export type LinkSupplierInput = z.infer<typeof linkSupplierSchema>;

export type SourcingWarehouseSearchInput = z.infer<typeof sourcingWarehouseSearchSchema>;

export const supplierParams = z.object({ supplierId: z.string().trim().min(1).max(64) });
export const mediaParams = supplierParams.extend({ fileId: z.string().trim().min(1).max(64) });
export const documentParams = supplierParams.extend({ kind: z.enum(['license', 'card']) });
export const historyPage = sourcingWarehouseSearchSchema.pick({ page: true, limit: true }).strict();

const keyword = z.string().trim().min(1).max(120).optional();
const price = z
  .string()
  .regex(/^\d{1,14}(\.\d{1,4})?$/)
  .optional();
export const supplierDirectorySchema = sourcingWarehouseSearchSchema
  .extend({
    location: keyword,
    category: keyword,
    product: keyword,
    spec: keyword,
    author: keyword,
    source: z.enum(CN_SOURCING_CHANNELS).optional(),
    account: z.enum(['linked', 'external']).optional(),
    minPrice: price,
    maxPrice: price,
    maxMoq: z.coerce.number().int().positive().max(2147483647).optional(),
    from: z.string().date().optional(),
    to: z.string().date().optional(),
  })
  .strict()
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    path: ['to'],
    message: 'Invalid date range',
  })
  .refine((v) => !v.minPrice || !v.maxPrice || priceUnits(v.minPrice) <= priceUnits(v.maxPrice), {
    path: ['maxPrice'],
    message: 'Invalid price range',
  });
function priceUnits(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(4, '0'));
}
export type SupplierDirectoryInput = z.infer<typeof supplierDirectorySchema>;

export const reQuoteContextSchema = z.object({
  productId: z.string().trim().min(1).max(64),
  quantity: z.number().int().min(1).max(100_000_000),
  unit: z.string().trim().min(1).max(32),
  supplierIds: z.array(z.string().trim().min(1).max(64)).min(1).max(10),
});

export const sourcingWarehouseRequoteSchema = reQuoteContextSchema
  .partial({ unit: true })
  .extend({
    requestId: z.string().trim().max(64).optional(),
    dispatchToCn: z.boolean().default(false),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((input) => !input.dispatchToCn || Boolean(input.requestId), {
    message: 'requestId is required when dispatchToCn is true.',
    path: ['requestId'],
  });

export type SourcingWarehouseRequoteInput = z.infer<typeof sourcingWarehouseRequoteSchema>;
