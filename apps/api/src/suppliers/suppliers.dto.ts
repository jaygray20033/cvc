import { COMPANY_CAPABILITIES, COMPANY_PROFILE_LIMITS } from '@cvc/shared';
import { z } from 'zod';

// P4A.2 — supplier portal DTOs (P4.4) and admin supplier/account management (P4.5).

export const createSupplierSchema = z.object({
  businessRegNo: z.string().trim().min(1).max(64).toUpperCase().optional(),
  name: z.string().trim().min(1).max(191),
  province: z.string().trim().max(100).optional(),
  country: z.string().trim().length(2).optional(),
  contactName: z.string().trim().max(100).optional(),
  contactPhone: z.string().trim().max(32).optional(),
  contactWechat: z.string().trim().max(64).optional(),
  address: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(500).optional(),
});
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;

export const updateSupplierAdminSchema = createSupplierSchema.partial().extend({
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional(),
});
export type UpdateSupplierAdminInput = z.infer<typeof updateSupplierAdminSchema>;

export const adminSupplierQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional(),
  bankVerificationStatus: z.enum(['NONE', 'PENDING', 'VERIFIED', 'REJECTED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminSupplierQueryInput = z.infer<typeof adminSupplierQuerySchema>;

export const adminSupplierStoreQuerySchema = z.object({
  status: z
    .enum(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED', 'PENDING_DRAFT'])
    .optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminSupplierStoreQueryInput = z.infer<typeof adminSupplierStoreQuerySchema>;

// `createAccount` in the demo: supplier company + login account via invite email.
export const createSupplierAccountSchema = z.object({
  supplierId: z.string().cuid(),
  email: z.string().trim().email().max(191),
  title: z.string().trim().max(100).optional(),
  isPrimary: z.boolean().optional(),
});
export type CreateSupplierAccountInput = z.infer<typeof createSupplierAccountSchema>;

// `toggleAccount`: lock/unlock a supplier login.
export const supplierAccountStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
});
export type SupplierAccountStatusInput = z.infer<typeof supplierAccountStatusSchema>;

// Supplier listings use the NCC- SKU namespace (CVC- is reserved for admin).
const supplierSkuSchema = z.string().regex(/^NCC-[A-Z0-9-]{1,27}$/, 'SKU phải có dạng NCC-XXX');

export const supplierProductSchema = z.object({
  name: z.string().trim().min(1).max(200),
  categoryId: z.string().cuid(),
  spec: z.string().trim().max(500).optional(),
  moq: z.number().int().positive().max(1_000_000),
  leadTimeDays: z.number().int().min(1).max(365).optional(),
  // Supplier cost price lives on SupplierProduct (never Product.priceRef).
  costPrice: z.number().min(0),
  currency: z.enum(['CNY', 'VND']).optional(),
  supplierSku: z.string().trim().max(64).optional(),
  sku: supplierSkuSchema.optional(),
});
export type SupplierProductInput = z.infer<typeof supplierProductSchema>;

// SKU is immutable after creation.
export const updateSupplierProductSchema = supplierProductSchema.omit({ sku: true }).partial();
export type UpdateSupplierProductInput = z.infer<typeof updateSupplierProductSchema>;

export const supplierProductVisibilitySchema = z.object({
  visible: z.boolean().optional(),
  storeVisible: z.boolean().optional(),
});
export type SupplierProductVisibilityInput = z.infer<typeof supplierProductVisibilitySchema>;

export const supplierProductQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export type SupplierProductQueryInput = z.infer<typeof supplierProductQuerySchema>;

// F43 — supplier product images & specs.
export const supplierProductImagesSchema = z.object({
  fileObjectIds: z.array(z.string().cuid()).min(1).max(20),
});
export type SupplierProductImagesInput = z.infer<typeof supplierProductImagesSchema>;

export const supplierProductSpecsSchema = z.object({
  specs: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(100),
        value: z.string().trim().min(1).max(255),
      }),
    )
    .max(50),
});
export type SupplierProductSpecsInput = z.infer<typeof supplierProductSpecsSchema>;

// G3 / G10 — Supplier Storefront ("Gian hàng của tôi").
// H2 — dynamic company profile payload (normalized again server-side).
const companyProfileFieldSchema = z.object({
  key: z.string().trim().max(40).optional(),
  label: z.string().trim().max(COMPANY_PROFILE_LIMITS.labelMax),
  value: z.string().trim().max(COMPANY_PROFILE_LIMITS.valueMax),
});

const companyProfileGroupSchema = z.object({
  key: z.string().trim().max(40).optional(),
  title: z.string().trim().max(COMPANY_PROFILE_LIMITS.titleMax),
  fields: z.array(companyProfileFieldSchema).max(COMPANY_PROFILE_LIMITS.maxFieldsPerGroup),
  attachmentFileIds: z
    .array(z.string().cuid())
    .max(COMPANY_PROFILE_LIMITS.maxAttachmentsPerGroup)
    .default([]),
});

const httpsLinkSchema = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((value) => value.startsWith('https://'), 'Đường dẫn cần bắt đầu bằng https://');

export const updateSupplierStoreSchema = z.object({
  name: z.string().trim().min(2).max(191).optional(),
  tagline: z.string().trim().max(300).nullable().optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  logoFileId: z.string().cuid().nullable().optional(),
  bannerFileId: z.string().cuid().nullable().optional(),
  province: z.string().trim().max(100).nullable().optional(),
  country: z.string().trim().length(2).optional(),
  establishedYear: z.coerce.number().int().min(1900).max(2100).nullable().optional(),
  factoryScale: z.string().trim().max(191).nullable().optional(),
  moqSummary: z.string().trim().max(191).nullable().optional(),
  leadTimeSummary: z.string().trim().max(191).nullable().optional(),
  industrySummary: z.string().trim().max(191).nullable().optional(),
  certificatesSummary: z.string().trim().max(300).nullable().optional(),
  capabilities: z.array(z.enum(COMPANY_CAPABILITIES)).max(COMPANY_CAPABILITIES.length).optional(),
  profileGroups: z
    .array(companyProfileGroupSchema)
    .max(COMPANY_PROFILE_LIMITS.maxGroups)
    .optional(),
  videoUrl: httpsLinkSchema.nullable().optional(),
  tour360Url: httpsLinkSchema.nullable().optional(),
  displayedProductIds: z.array(z.string().cuid()).max(100).optional(),
  acceptTerms: z.boolean().optional(),
});
export type UpdateSupplierStoreInput = z.infer<typeof updateSupplierStoreSchema>;

export const submitSupplierStoreSchema = z.object({
  acceptTerms: z.boolean().optional(),
});
export type SubmitSupplierStoreInput = z.infer<typeof submitSupplierStoreSchema>;

export const createSupplierStoreMediaSchema = z
  .object({
    type: z.enum(['GALLERY', 'CERTIFICATE', 'VIDEO']),
    fileObjectId: z.string().cuid().optional(),
    videoUrl: z.string().trim().url().max(500).optional(),
    caption: z.string().trim().max(300).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === 'VIDEO') {
      if (!value.videoUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['videoUrl'],
          message: 'Cần nhập đường dẫn video nhúng (YouTube/Vimeo/CVC CDN).',
        });
      }
      if (value.fileObjectId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['fileObjectId'],
          message: 'Video gian hàng chỉ hỗ trợ link nhúng, không tải tệp video trực tiếp.',
        });
      }
    }
    if (value.type !== 'VIDEO' && !value.fileObjectId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fileObjectId'],
        message: 'Cần tải tệp lên trước khi lưu.',
      });
    }
  });
export type CreateSupplierStoreMediaInput = z.infer<typeof createSupplierStoreMediaSchema>;

export const updateSupplierStoreMediaCaptionSchema = z.object({
  caption: z.string().trim().max(300).nullable(),
});
export type UpdateSupplierStoreMediaCaptionInput = z.infer<
  typeof updateSupplierStoreMediaCaptionSchema
>;

export const reorderSupplierStoreMediaSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().cuid(),
        caption: z.string().trim().max(300).optional(),
      }),
    )
    .max(50),
});
export type ReorderSupplierStoreMediaInput = z.infer<typeof reorderSupplierStoreMediaSchema>;

export const reviewSupplierStoreSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'SUSPEND', 'RESTORE']),
    reason: z.string().trim().max(500).optional(),
    verifiedBadge: z.boolean().optional(),
    checklist: z
      .object({
        noDirectContact: z.boolean(),
        noWatermarkOrCopy: z.boolean(),
        authenticInfo: z.boolean(),
        validCertificates: z.boolean(),
      })
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (
      (value.decision === 'REJECT' ||
        value.decision === 'REQUEST_CHANGES' ||
        value.decision === 'SUSPEND') &&
      (!value.reason || value.reason.length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'Cần nêu lý do từ chối / yêu cầu chỉnh sửa / khóa gian hàng.',
      });
    }
  });
export type ReviewSupplierStoreInput = z.infer<typeof reviewSupplierStoreSchema>;

// F46 — Supplier legal profile & receiving bank account (requires re-verification on change).
export const updateSupplierProfileSchema = z.object({
  name: z.string().trim().min(2).max(191),
  province: z.string().trim().max(100).nullable().optional(),
  country: z.string().trim().length(2).optional(),
  address: z.string().trim().max(500).nullable().optional(),
  contactName: z.string().trim().max(100).nullable().optional(),
  contactPhone: z.string().trim().max(32).nullable().optional(),
  taxId: z.string().trim().max(64).nullable().optional(),
  businessRegNo: z.string().trim().max(64).nullable().optional(),
  representativeName: z.string().trim().max(191).nullable().optional(),
});
export type UpdateSupplierProfileInput = z.infer<typeof updateSupplierProfileSchema>;

export const updateSupplierBankAccountSchema = z.object({
  bankName: z.string().trim().min(2).max(100),
  holderName: z.string().trim().min(2).max(191),
  accountNo: z
    .string()
    .trim()
    .regex(/^[A-Z0-9]{6,34}$/i, 'Số tài khoản ngân hàng gồm 6–34 ký tự chữ hoặc số.'),
  currency: z.enum(['CNY', 'VND']).default('CNY'),
});
export type UpdateSupplierBankAccountInput = z.infer<typeof updateSupplierBankAccountSchema>;

export const verifySupplierBankSchema = z.object({
  decision: z.enum(['VERIFIED', 'REJECTED']),
  note: z.string().trim().max(500).optional(),
});
export type VerifySupplierBankInput = z.infer<typeof verifySupplierBankSchema>;

// G4 / G8 — Admin store moderation shortcuts, sponsorship & violation reports.
export const adminStoreActionBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
  note: z.string().trim().max(500).optional(),
  verifiedBadge: z.boolean().optional(),
  checklist: z
    .object({
      noDirectContact: z.boolean(),
      noWatermarkOrCopy: z.boolean(),
      authenticInfo: z.boolean(),
      validCertificates: z.boolean(),
    })
    .optional(),
});
export type AdminStoreActionBodyInput = z.infer<typeof adminStoreActionBodySchema>;

export const updateStoreSponsorSchema = z.object({
  isSponsored: z.boolean(),
  sponsoredLabel: z.string().trim().max(100).nullable().optional(),
  sponsoredOrder: z.coerce.number().int().min(0).max(10_000).optional(),
  sponsoredStartsAt: z.coerce.date().nullable().optional(),
  sponsoredEndsAt: z.coerce.date().nullable().optional(),
});
export type UpdateStoreSponsorInput = z.infer<typeof updateStoreSponsorSchema>;

export const adminStoreReportQuerySchema = z.object({
  status: z.enum(['OPEN', 'RESOLVED', 'DISMISSED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminStoreReportQueryInput = z.infer<typeof adminStoreReportQuerySchema>;

export const resolveStoreReportSchema = z.object({
  decision: z.enum(['RESOLVED', 'DISMISSED']),
  resolutionNote: z.string().trim().max(500).optional(),
  suspendStore: z.boolean().optional(),
});
export type ResolveStoreReportInput = z.infer<typeof resolveStoreReportSchema>;

// G5 / G7 — Public storefront browsing & violation reporting.
export const publicStoresQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.string().trim().max(120).optional(),
  province: z.string().trim().max(100).optional(),
  capability: z.enum(COMPANY_CAPABILITIES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(12),
});
export type PublicStoresQueryInput = z.infer<typeof publicStoresQuerySchema>;

export const publicStoreProductsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(12),
});
export type PublicStoreProductsQueryInput = z.infer<typeof publicStoreProductsQuerySchema>;

export const createStoreReportSchema = z.object({
  reason: z.enum(['DIRECT_CONTACT', 'FAKE_INFO', 'COPYRIGHT', 'PROHIBITED_GOODS', 'OTHER']),
  details: z.string().trim().min(5).max(1000),
  reporterEmail: z.string().trim().email().max(191).optional(),
  website: z.string().max(500).optional(),
});
export type CreateStoreReportInput = z.infer<typeof createStoreReportSchema>;
