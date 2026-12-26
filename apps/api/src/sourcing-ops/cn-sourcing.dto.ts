import {
  CN_QUOTE_SOURCES,
  CN_SOURCING_CHANNELS,
  isCnQuotePrice,
  isCnTeamCode,
  normalizeCnSourcingChannels,
  SOURCING_INCOTERMS,
  SPEC_MATCH_STATUSES,
} from '@cvc/shared';
import { z } from 'zod';

import { optionDraft } from './cn-option-draft';

export const CN_QUEUE_STAGE_FILTERS = [
  'ALL',
  'DUE_SOON',
  'CLARIFICATION',
  'PENDING_ACCEPT',
  'IN_PROGRESS',
  'COMPLETED',
] as const;

export type CnQueueStageFilter = (typeof CN_QUEUE_STAGE_FILTERS)[number];

export const cnSourcingQueueQuerySchema = z.object({
  teamCode: z.string().refine(isCnTeamCode).optional(),
  stage: z.enum(CN_QUEUE_STAGE_FILTERS).default('ALL'),
  mineOnly: z.coerce.boolean().default(false),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export type CnSourcingQueueQueryInput = z.infer<typeof cnSourcingQueueQuerySchema>;

export const cnWarehouseSupplierSearchSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  account: z.enum(['linked', 'external']).optional(),
  q: z.string().trim().max(120).optional(),
  province: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type CnWarehouseSupplierSearchInput = z.infer<typeof cnWarehouseSupplierSearchSchema>;

export const cnAskClarificationSchema = z.object({
  message: z.string().trim().min(2).max(2000),
  replyToId: z.string().trim().max(64).optional(),
});

export type CnAskClarificationInput = z.infer<typeof cnAskClarificationSchema>;

// Checkboxes describe a set. Validate each code before deduplicating for storage and audit.
const checkedChannels = z.array(z.enum(CN_SOURCING_CHANNELS)).max(CN_SOURCING_CHANNELS.length);

export const cnSaveProgressSchema = z.object({
  draft: optionDraft.optional(),
  expectedVersion: z.string().datetime().optional(),
  sourcingChannelsUsed: checkedChannels.transform(normalizeCnSourcingChannels).optional(),
  cnResultNotes: z.string().trim().max(4000).nullable().optional(),
});

export type CnSaveProgressInput = z.infer<typeof cnSaveProgressSchema>;

const cnQuotePriceSchema = z.string().trim().refine(isCnQuotePrice, 'Đơn giá CNY không hợp lệ.');

export const tieredCnyPriceItemSchema = z
  .object({
    minQty: z.number().int().min(1).max(100_000_000),
    maxQty: z.number().int().min(1).max(100_000_000).nullable().optional(),
    unitPriceCny: cnQuotePriceSchema,
  })
  .refine((tier) => tier.maxQty == null || tier.maxQty >= tier.minQty, {
    message: 'Số lượng tối đa phải từ số lượng tối thiểu trở lên.',
    path: ['maxQty'],
  });

export const cnSupplierOptionSubmissionSchema = z
  .object({
    existingWarehouseSupplierId: z.string().trim().max(64).optional(),
    legalNameZh: z.string().trim().max(191).optional(),
    displayNameVi: z.string().trim().max(191).optional(),
    unifiedSocialCreditCode: z.string().trim().max(64).optional(),
    province: z.string().trim().max(100).optional(),
    city: z.string().trim().max(100).optional(),
    industrialCluster: z.string().trim().max(191).optional(),
    establishedYear: z
      .number()
      .int()
      .min(1000)
      .refine((year) => year <= new Date().getUTCFullYear())
      .optional(),
    factoryScale: z.string().trim().max(191).optional(),
    certificationsSummary: z.string().trim().max(500).optional(),
    source1688Url: z.string().trim().max(500).optional(),
    websiteUrl: z.string().trim().max(500).optional(),
    contactName: z.string().trim().max(100).optional(),
    contactPhone: z.string().trim().max(64).optional(),
    contactWechat: z.string().trim().max(100).optional(),
    businessLicenseFileId: z.string().trim().min(1).max(64).nullable().optional(),
    businessCardFileId: z.string().trim().min(1).max(64).nullable().optional(),
    legalVerificationConfirmed: z.boolean().default(false),
    sourceChannel: z.enum(CN_QUOTE_SOURCES),
    sourceNote: z.string().trim().max(300).optional(),
    validUntil: z.string().date().optional(),
    unitPriceCny: cnQuotePriceSchema,
    tieredPrices: z.array(tieredCnyPriceItemSchema).max(10).optional(),
    quantity: z.number().int().min(1).max(100_000_000),
    unit: z.string().trim().min(1).max(32).default('pcs'),
    moq: z.number().int().min(1).max(100_000_000).default(1),
    incoterms: z.enum(SOURCING_INCOTERMS).default('EXW'),
    taxIncluded: z.boolean().default(false),
    leadTimeDays: z.number().int().min(1).max(365).optional(),
    warrantyTerms: z.string().trim().max(300).optional(),
    revisionReview: z
      .object({
        revisionId: z.string().min(1).max(40),
        product: z.literal(true),
        verification: z.literal(true),
      })
      .strict()
      .optional(),
    specMatchStatus: z.enum(SPEC_MATCH_STATUSES).default('EXACT_MATCH'),
    specDiffNotes: z.string().trim().max(2000).optional(),
    quoteAttachmentFileIds: z
      .array(z.string().trim().min(1).max(64))
      .max(15)
      .default([])
      .transform((ids) => [...new Set(ids)]),
  })
  .refine(
    (opt) =>
      Boolean(
        (opt.existingWarehouseSupplierId && opt.existingWarehouseSupplierId.length > 0) ||
        (opt.legalNameZh && opt.legalNameZh.length >= 2),
      ),
    {
      message: 'Either existingWarehouseSupplierId or legalNameZh (公司全称) is required.',
      path: ['legalNameZh'],
    },
  )
  .refine(
    (opt) =>
      opt.specMatchStatus === 'EXACT_MATCH' ||
      Boolean(opt.specDiffNotes && opt.specDiffNotes.trim().length >= 2),
    {
      message: 'specDiffNotes is required when specMatchStatus is not EXACT_MATCH.',
      path: ['specDiffNotes'],
    },
  );

export type CnSupplierOptionSubmissionInput = z.infer<typeof cnSupplierOptionSubmissionSchema>;

export const cnSubmitResultsSchema = z
  .object({
    expectedVersion: z.string().datetime().optional(),
    sourcingChannelsUsed: checkedChannels.transform(normalizeCnSourcingChannels),
    cnResultNotes: z.string().trim().max(4000).nullable().optional(),
    options: z.array(cnSupplierOptionSubmissionSchema).min(1).max(10),
  })
  .superRefine(({ options, sourcingChannelsUsed }, ctx) => {
    // Compare complete parsed options within this submission only. Different offers
    // from the same factory and subsequent RFQs must retain their own prices.
    const seen = new Set<string>();
    options.forEach((opt, index) => {
      const key = JSON.stringify(opt);
      if (seen.has(key))
        ctx.addIssue({
          code: 'custom',
          path: ['options', index],
          message: 'Phương án báo giá bị trùng. / 报价方案重复。',
        });
      seen.add(key);
      if (
        opt.sourceChannel !== 'DIRECT_RECONTACT' &&
        !sourcingChannelsUsed.includes(opt.sourceChannel)
      )
        ctx.addIssue({
          code: 'custom',
          path: ['options', index, 'sourceChannel'],
          message: 'Chọn nguồn đã tra cứu cho từng nhà cung cấp.',
        });
      if (
        (opt.sourceChannel === 'INTERNAL_DB' || opt.sourceChannel === 'DIRECT_RECONTACT') &&
        !opt.existingWarehouseSupplierId
      )
        ctx.addIssue({
          code: 'custom',
          path: ['options', index, 'existingWarehouseSupplierId'],
          message: 'Cần chọn hồ sơ nhà cung cấp đã lưu trong kho.',
        });
    });
  });

export type CnSubmitResultsInput = z.infer<typeof cnSubmitResultsSchema>;
