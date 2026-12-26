import {
  balancePercent,
  checkCnPricing,
  CN_BALANCE_TIMINGS,
  CN_COMPANY_TYPES,
  CN_QUOTE_SOURCES,
  CN_SOURCING_CHANNELS,
  isCnQuotePrice,
  isCnTeamCode,
  normalizeCnCode,
  normalizeCnSourcingChannels,
  SOURCING_INCOTERMS,
  SPEC_MATCH_STATUSES,
  validCnCode,
} from '@cvc/shared';
import { z } from 'zod';

import { companyFilesSchema } from './cn-company';
import { fulfillmentSchema } from './cn-fulfillment';
import { optionDraft } from './cn-option-draft';
import { offeredSchema } from './cn-product';
import { submittedReview } from './cn-verification';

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
  identityName: z.string().trim().min(1).max(191).optional(),
  identityCode: z.string().trim().max(64).transform(normalizeCnCode).refine(validCnCode).optional(),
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

export const companyRequired = z
  .object({
    legalNameZh: z.string().trim().min(2).max(191),
    unifiedSocialCreditCode: z
      .string()
      .refine(validCnCode, 'Cần mã doanh nghiệp 18 ký tự. / 请填写18位统一社会信用代码。'),
    companyType: z.enum(CN_COMPANY_TYPES),
    province: z.string().trim().min(1).max(100),
    city: z.string().trim().min(1).max(100),
    companyAddress: z.string().trim().min(1).max(500),
    mainProducts: z.string().trim().min(1).max(500),
    contactName: z.string().trim().min(1).max(100),
    contactPhone: z.string().trim().max(64).nullish(),
    contactWechat: z.string().trim().max(100).nullish(),
  })
  .refine((o) => !!(o.contactPhone || o.contactWechat), {
    path: ['contactPhone'],
    message: 'Cần điện thoại hoặc WeChat. / 请填写电话或微信。',
  });
const paymentNote = z.string().trim().max(500).optional();
export const preliminaryPaymentSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('PREPAID'), note: paymentNote }).strict(),
  z.object({ mode: z.literal('UNCONFIRMED'), note: paymentNote }).strict(),
  z
    .object({
      mode: z.literal('DEPOSIT'),
      depositPercent: z
        .string()
        .trim()
        .refine((p) => balancePercent(p) !== null),
      balanceTiming: z.enum(CN_BALANCE_TIMINGS),
      note: paymentNote,
    })
    .strict(),
  z
    .object({
      mode: z.literal('DEFERRED'),
      creditDays: z.number().int().positive().safe(),
      note: paymentNote,
    })
    .strict(),
  z
    .object({
      mode: z.literal('OTHER'),
      description: z.string().trim().min(1).max(500),
      note: paymentNote,
    })
    .strict(),
]);

export const cnSupplierOptionSubmissionSchema = z
  .object({
    model: z.string().trim().max(191).optional(),
    product: offeredSchema.optional(),
    linkedOption: z.number().int().min(0).max(8).optional(),
    existingWarehouseSupplierId: z.string().trim().max(64).optional(),
    legalNameZh: z.string().trim().max(191).optional(),
    displayNameVi: z.string().trim().max(191).optional(),
    legalNameEn: z.string().trim().max(191).optional(),
    companyType: z.enum(CN_COMPANY_TYPES).optional(),
    mainProducts: z.string().trim().min(1).max(500).optional(),
    companyAddress: z.string().trim().min(1).max(500).optional(),
    companyFiles: companyFilesSchema.optional(),
    unifiedSocialCreditCode: z
      .string()
      .max(64)
      .transform(normalizeCnCode)
      .refine(validCnCode)
      .optional(),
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
    validUntil: z.string().date(),
    unitPriceCny: cnQuotePriceSchema,
    tieredPrices: z.array(tieredCnyPriceItemSchema).max(10).optional(),
    quantity: z.number().int().min(1).max(100_000_000),
    unit: z.string().trim().min(1).max(32),
    moq: z.number().int().min(1).max(100_000_000),
    incoterms: z.enum(SOURCING_INCOTERMS),
    deliveryPlace: z.string().trim().min(1).max(300),
    preliminaryPayment: preliminaryPaymentSchema,
    fulfillment: fulfillmentSchema,
    manualReview: submittedReview,
    taxIncluded: z.boolean(),
    leadTimeDays: z.number().int().min(1).max(365),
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
  .superRefine((opt, ctx) => {
    const messages = {
      invalidAmount: ['unitPriceCny', 'Đơn giá, lượng báo và MOQ phải dương.'],
      belowMoq: ['quantity', 'Lượng báo thấp hơn MOQ.'],
      missingUnit: ['unit', 'Cần đơn vị báo giá.'],
      missingTax: ['taxIncluded', 'Cần xác định thuế.'],
      invalidDate: ['validUntil', 'Ngày hiệu lực không hợp lệ hoặc đã hết hạn.'],
      invalidTiers: ['tieredPrices', 'Các bậc phải tăng, không chồng lấn và chỉ bậc cuối được mở.'],
      uncovered: ['tieredPrices', 'Không có bậc phủ lượng báo.'],
      mismatch: ['unitPriceCny', 'Đơn giá không khớp bậc áp dụng.'],
    };
    for (const error of checkCnPricing(opt).issues) {
      const [field, message] = messages[error];
      ctx.addIssue({ code: 'custom', path: [field], message });
    }
    if (opt.existingWarehouseSupplierId) return;
    const result = companyRequired.safeParse(opt);
    if (!result.success) for (const issue of result.error.issues) ctx.addIssue(issue);
  })

  .refine(
    (opt) =>
      opt.specMatchStatus === 'EXACT_MATCH' ||
      opt.specMatchStatus === 'NEEDS_REVIEW' ||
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
    remainingDraft: optionDraft.optional(),
    options: z.array(cnSupplierOptionSubmissionSchema).min(1).max(10),
  })
  .superRefine(({ options, sourcingChannelsUsed, remainingDraft }, ctx) => {
    if (options.length + (remainingDraft?.cards.length ?? 0) > 10)
      ctx.addIssue({
        code: 'custom',
        path: ['remainingDraft'],
        message: 'Tối đa 10 phương án. / 最多十个方案。',
      });
    // Compare complete parsed options within this submission only. Different offers
    // from the same factory and subsequent RFQs must retain their own prices.
    const seen = new Set<string>();
    options.forEach((opt, index) => {
      // Internal notes and the order of confirmations do not distinguish two offers.
      const key = JSON.stringify({ ...opt, manualReview: undefined });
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
