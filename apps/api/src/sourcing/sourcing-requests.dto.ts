import {
  CUSTOMER_ENTITY_TYPES,
  SOURCING_REPLY_CHANNELS,
  SOURCING_TARGET_CURRENCIES,
} from '@cvc/shared';
import { z } from 'zod';

// P4A.2 — RFQ (P4.7) and sales intake (P4.8) DTOs.

export const sourcingRequestStatusSchema = z.enum([
  'OPEN',
  'QUOTED',
  'SELECTED',
  'CONVERTED',
  'EXPIRED',
  'CLOSED',
  'CANCELLED',
]);

// H4 — structured spec rows entered manually (`[{ key, label, value, unit? }]`).
export const structuredSpecSchema = z.object({
  key: z.string().trim().min(1).max(100),
  label: z.string().trim().min(1).max(200),
  value: z.string().trim().min(1).max(1000),
  unit: z.string().trim().max(50).optional(),
});

export const sourcingReplyChannelSchema = z.enum(SOURCING_REPLY_CHANNELS);
export const sourcingTargetCurrencySchema = z.enum(SOURCING_TARGET_CURRENCIES);
export const customerEntityTypeSchema = z.enum(CUSTOMER_ENTITY_TYPES);

export const createSourcingRequestSchema = z
  .object({
    // H4 form uses productName; keep title for legacy buyers/callers.
    title: z.string().trim().min(1).max(200).optional(),
    productName: z.string().trim().min(1).max(200).optional(),
    content: z.string().trim().max(2000).optional(),
    // Section 3: quantity may be omitted only when the customer ticks
    // "Tôi chưa xác định số lượng" (quantityUndetermined).
    quantity: z.number().int().positive().max(1_000_000).optional(),
    quantityUndetermined: z.boolean().optional(),
    quantityUnit: z.string().trim().min(1).max(20).optional(),
    // Target sales market (optional free text).
    market: z.string().trim().max(100).optional(),
    // P4.9: lets suppliers in the same category see the RFQ without an invite.
    categoryId: z.string().cuid().optional(),
    // Section 1: customer asked CVC to classify the product.
    categoryUnknownByCustomer: z.boolean().optional(),
    categoryBreadcrumbSnapshot: z.string().trim().max(500).optional(),
    // P4.11: reference catalogue product + immediate guided experience.
    referenceProductId: z.string().cuid().optional(),
    // G6: Targeted RFQ originating from a public SupplierStore ("Gửi yêu cầu báo giá cho gian hàng này").
    sourceStoreId: z.string().cuid().optional(),
    sourceStoreSlug: z.string().trim().max(120).optional(),
    startExperience: z.boolean().optional(),
    targetPrice: z.number().min(0).max(1_000_000_000).optional(),
    // Section 3: target unit price + explicit currency (VND/CNY/USD).
    targetUnitPrice: z.number().min(0).max(1_000_000_000).optional(),
    currency: z.enum(['VND', 'CNY']).optional(),
    targetCurrency: sourcingTargetCurrencySchema.optional(),
    // Optional deadline: expired requests accept no quotes and cannot be selected.
    expiresAt: z.coerce.date().optional(),
    // Section 2: technical spec documents, manual specs/notes and media.
    specFilesProvided: z.boolean().optional(),
    specFileObjectIds: z.array(z.string().cuid()).max(10).optional(),
    structuredSpecs: z.array(structuredSpecSchema).max(50).optional(),
    additionalRequirements: z.string().trim().max(5000).optional(),
    mediaFileIds: z.array(z.string().cuid()).max(20).optional(),
    referenceLinks: z.array(z.string().trim().url().max(2000)).max(10).optional(),
    // Section 4: sender identity, business and reply channels.
    contactFullName: z.string().trim().min(1).max(100).optional(),
    customerEntityType: customerEntityTypeSchema.optional(),
    companyName: z.string().trim().min(1).max(200).optional(),
    preferredReplyChannels: z.array(sourcingReplyChannelSchema).max(4).optional(),
    contactPhone: z.string().trim().min(6).max(20).optional(),
    contactZalo: z.string().trim().min(6).max(50).optional(),
    contactEmail: z.string().trim().email().max(200).optional(),
    // Legacy concierge/contact alias.
    contactName: z.string().trim().min(1).max(100).optional(),
    fileObjectIds: z.array(z.string().cuid()).max(10).optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.title && !value.productName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['productName'],
        message: 'Cần tên sản phẩm.',
      });
    }

    if (value.quantityUndetermined) {
      if (value.quantity != null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['quantity'],
          message: 'Đã chọn "Tôi chưa xác định số lượng" thì không nhập số lượng.',
        });
      }
    } else if (value.quantity == null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quantity'],
        message: 'Cần nhập số lượng hoặc chọn "Tôi chưa xác định số lượng".',
      });
    }

    if (value.categoryUnknownByCustomer && value.categoryId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['categoryId'],
        message: 'Đã nhờ CVC phân loại ngành hàng thì không chọn ngành hàng cụ thể.',
      });
    }

    if (value.specFilesProvided && !(value.specFileObjectIds?.length ?? 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['specFileObjectIds'],
        message: 'Cần tải lên ít nhất một tài liệu thông số kỹ thuật.',
      });
    }

    if (value.customerEntityType === 'BUSINESS' && !value.companyName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['companyName'],
        message: 'Khách doanh nghiệp cần nhập tên công ty.',
      });
    }

    const channels = value.preferredReplyChannels ?? [];
    if (new Set(channels).size !== channels.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['preferredReplyChannels'],
        message: 'Kênh nhận phản hồi không được trùng nhau.',
      });
    }
    if (channels.includes('PHONE') && !value.contactPhone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['contactPhone'],
        message: 'Chọn nhận phản hồi qua điện thoại thì cần nhập số điện thoại.',
      });
    }
    if (channels.includes('ZALO') && !value.contactZalo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['contactZalo'],
        message: 'Chọn nhận phản hồi qua Zalo thì cần nhập số Zalo.',
      });
    }
    if (channels.includes('EMAIL') && !value.contactEmail) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['contactEmail'],
        message: 'Chọn nhận phản hồi qua email thì cần nhập địa chỉ email.',
      });
    }
  });
export type CreateSourcingRequestInput = z.infer<typeof createSourcingRequestSchema>;

export const sourcingRequestQuerySchema = z.object({
  status: sourcingRequestStatusSchema.optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export type SourcingRequestQueryInput = z.infer<typeof sourcingRequestQuerySchema>;

export const adminSourcingRequestQuerySchema = sourcingRequestQuerySchema.extend({
  assignee: z.string().cuid().optional(),
  assignedOnly: z.enum(['true', 'false']).optional(),
  overdueOnly: z.enum(['true', 'false']).optional(),
});
export type AdminSourcingRequestQueryInput = z.infer<typeof adminSourcingRequestQuerySchema>;

export const assignSourcingRequestSchema = z.object({
  assigneeId: z.string().cuid(),
  note: z.string().trim().max(500).optional(),
});
export type AssignSourcingRequestInput = z.infer<typeof assignSourcingRequestSchema>;

export const addSourcingNoteSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});
export type AddSourcingNoteInput = z.infer<typeof addSourcingNoteSchema>;

// P4.9 — supplier quoting. One quote per supplier per RFQ; MOQ may not exceed
// the requested quantity, price must be positive.
export const createQuoteSchema = z.object({
  unitPrice: z.number().positive().max(1_000_000_000),
  currency: z.enum(['VND', 'CNY']).optional(),
  moq: z.number().int().positive().max(1_000_000),
  leadTimeDays: z.number().int().min(0).max(365),
  validUntil: z.coerce.date().optional(),
  deliveryTerms: z.string().trim().max(500).optional(),
  note: z.string().trim().max(1000).optional(),
});
export type CreateQuoteInput = z.infer<typeof createQuoteSchema>;

export const updateQuoteSchema = createQuoteSchema.partial();
export type UpdateQuoteInput = z.infer<typeof updateQuoteSchema>;

export const supplierRequestQuerySchema = z.object({
  status: z
    .enum(['OPEN', 'QUOTED', 'SELECTED', 'CONVERTED', 'EXPIRED', 'CLOSED', 'ALL'])
    .optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
export type SupplierRequestQueryInput = z.infer<typeof supplierRequestQuerySchema>;

// P4.8/P4.9: sales invites one or more suppliers to quote on an RFQ.
export const inviteSuppliersSchema = z.object({
  supplierIds: z.array(z.string().cuid()).min(1).max(50),
});
export type InviteSuppliersInput = z.infer<typeof inviteSuppliersSchema>;

// P4.10 — buyer picks the winning quote.
export const selectProposalSchema = z
  .object({ boardVersion: z.number().int().positive().max(4294967295).optional() })
  .strict()
  .default({});
export type SelectProposalInput = z.infer<typeof selectProposalSchema>;

export const selectQuoteSchema = z.object({
  quoteId: z.string().cuid(),
  note: z.string().trim().max(500).optional(),
});
export type SelectQuoteInput = z.infer<typeof selectQuoteSchema>;

// P4.11 — CVC concierge: sales files a request for a walk-in customer (or an
// existing buyer) and opens a private Deal Room with a matched supplier.
export const adminConciergeRequestSchema = z
  .object({
    buyerId: z.string().cuid().optional(),
    buyerName: z.string().trim().min(1).max(100).optional(),
    buyerPhone: z.string().trim().min(6).max(20).optional(),
    title: z.string().trim().min(1).max(200),
    content: z.string().trim().max(2000).optional(),
    quantity: z.number().int().positive().max(1_000_000),
    categoryId: z.string().cuid().optional(),
    referenceProductId: z.string().cuid().optional(),
    market: z.string().trim().max(100).optional(),
    targetPrice: z.number().positive().max(1_000_000_000).optional(),
    currency: z.enum(['VND', 'CNY']).optional(),
    expiresAt: z.coerce.date().optional(),
    // When true the supplier is matched and the Deal Room opened immediately.
    startExperience: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.buyerId && !value.buyerName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['buyerName'],
        message: 'Cần buyerId hoặc tên khách hàng.',
      });
    }
  });
export type AdminConciergeRequestInput = z.infer<typeof adminConciergeRequestSchema>;

export const openConciergeRoomSchema = z.object({
  requestId: z.string().cuid(),
  // Optional: connect an exact quote, or an explicit supplier without a quote.
  quoteId: z.string().cuid().optional(),
  supplierId: z.string().cuid().optional(),
});
export type OpenConciergeRoomInput = z.infer<typeof openConciergeRoomSchema>;
