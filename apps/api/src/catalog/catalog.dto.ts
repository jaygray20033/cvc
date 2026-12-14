import { isCnTeamCode } from '@cvc/shared';
import { z } from 'zod';

// P4A.1 — catalog DTOs (products, categories, sourcing cases).

// SKU format mirrors the demo catalog: CVC-<alphanumeric-with-dashes>.
const skuSchema = z
  .string()
  .regex(/^CVC-[A-Z0-9][A-Z0-9-]{0,23}$/, 'SKU phải có dạng CVC-XXX (chữ hoa, số, gạch ngang)');

const specItemSchema = z.object({
  key: z.string().trim().min(1).max(100),
  value: z.string().trim().min(1).max(255),
});

// H1.4 — selectable configuration shown on the product detail page
// (e.g. "Dung tích: 500 ml | 700 ml"). Purely descriptive; never priced.
export const productOptionSchema = z.object({
  label: z.string().trim().min(1).max(60),
  values: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
});
export type ProductOption = z.infer<typeof productOptionSchema>;

// Only https links are ever rendered publicly (no javascript:/data: URLs).
const httpsUrlSchema = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((value) => value.startsWith('https://'), 'Đường dẫn video phải bắt đầu bằng https://');

export const createProductSchema = z.object({
  sku: skuSchema,
  name: z.string().trim().min(1).max(200),
  categoryId: z.string().cuid(),
  spec: z.string().trim().max(500).optional(),
  moq: z.number().int().positive().max(1_000_000),
  leadTimeDays: z.number().int().min(1).max(365).optional(),
  priceRef: z.number().min(0).optional(),
  currency: z.enum(['VND', 'CNY']).optional(),
  specs: z.array(specItemSchema).max(50).optional(),
  description: z.string().trim().max(5000).optional(),
  options: z.array(productOptionSchema).max(5).optional(),
  packagingInfo: z.string().trim().max(1000).optional(),
  deliveryInfo: z.string().trim().max(1000).optional(),
  certificationInfo: z.string().trim().max(1000).optional(),
  videoUrl: httpsUrlSchema.optional(),
});
export type CreateProductInput = z.infer<typeof createProductSchema>;

// SKU is immutable after creation (referenced by orders/cases).
export const updateProductSchema = createProductSchema.omit({ sku: true }).partial();
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const visibilitySchema = z.object({ visible: z.boolean() });
export type VisibilityInput = z.infer<typeof visibilitySchema>;

export const productImagesSchema = z.object({
  // Must reference confirmed file objects (READY, not infected).
  fileObjectIds: z.array(z.string().cuid()).min(1).max(20),
  // C2 — optional image license provenance metadata.
  sourceUrl: z.string().trim().max(500).optional(),
  licenseType: z.string().trim().max(64).optional(),
  licenseHolder: z.string().trim().max(191).optional(),
  licenseVerifiedAt: z.coerce.date().optional(),
});
export type ProductImagesInput = z.infer<typeof productImagesSchema>;

export const replaceSpecsSchema = z.object({ specs: z.array(specItemSchema).max(50) });
export type ReplaceSpecsInput = z.infer<typeof replaceSpecsSchema>;

export const publishCaseSchema = z.object({
  // The catalog product this completed-order case is based on.
  productId: z.string().cuid(),
  name: z.string().trim().min(1).max(200),
  spec: z.string().trim().max(500).optional(),
});
export type PublishCaseInput = z.infer<typeof publishCaseSchema>;

export const productQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export type ProductQueryInput = z.infer<typeof productQuerySchema>;

// Admin list filters.
export const adminProductQuerySchema = productQuerySchema.extend({
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  supplierPending: z.enum(['true', 'false']).optional(),
});
export type AdminProductQueryInput = z.infer<typeof adminProductQuerySchema>;

export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  nameZh: z.string().trim().min(1).max(100).nullable().optional(),
  parentId: z.string().trim().min(1).max(191).nullable().optional(),
  cnTeamCode: z.string().refine(isCnTeamCode).nullable().optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug chỉ gồm chữ thường, số và dấu gạch ngang.'),
  sortIndex: z.number().int().min(0).max(9999).optional(),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = createCategorySchema
  .partial()
  .extend({ hidden: z.boolean().optional(), updatedAt: z.string().datetime().optional() });
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
