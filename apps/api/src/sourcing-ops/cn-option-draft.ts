import {
  CN_BALANCE_TIMINGS,
  CN_COMPANY_TYPES,
  CN_PAYMENT_MODES,
  CN_QUOTE_SOURCES,
  CN_SOURCING_CHANNELS,
  normalizeCnCode,
  SOURCING_INCOTERMS,
  SPEC_MATCH_STATUSES,
} from '@cvc/shared';
import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

import { checkCompanyFiles, companyFilesSchema } from './cn-company';
import { checkQuoteFiles, fulfillmentDraft } from './cn-fulfillment';
import { checkProductFiles, productSchema } from './cn-product';
import { manualReviewDraft } from './cn-verification';

const id = z.string().min(1).max(64);
const short = z.string().max(191);
const raw = z.string().max(40);
const uid = z.string().regex(/^opt-[a-zA-Z0-9-]{1,70}$/);
const filename = z.string().max(255);
const card = z
  .object({
    uid,
    linkedUid: uid.optional(),
    mode: z.enum(['NEW', 'EXISTING']),
    supplierId: id.optional(),
    product: productSchema.optional(),
    productName: z.string().max(500),
    model: short,
    legalNameZh: short,
    legalNameEn: short.default(''),
    companyAddress: z.string().max(500).default(''),
    mainProducts: z.string().max(500).default(''),
    companyType: z.union([z.enum(CN_COMPANY_TYPES), z.literal('')]).default(''),
    companyFiles: companyFilesSchema.default([]),
    unifiedSocialCreditCode: short.transform(normalizeCnCode),
    province: short,
    city: short,
    industrialCluster: short,
    establishedYear: raw,
    factoryScale: short,
    certificationsSummary: z.string().max(500),
    sourceChannel: z.union([z.enum(CN_QUOTE_SOURCES), z.literal('')]),
    sourceNotes: z.record(z.enum(CN_QUOTE_SOURCES), z.string().max(1000)),
    validUntil: raw,
    source1688Url: z.string().max(1000),
    websiteUrl: z.string().max(1000),
    supplierContactName: short,
    supplierContactPhone: short,
    contactWechat: short,
    businessLicenseFileId: id.nullable(),
    businessLicenseName: filename,
    businessCardFileId: id.nullable(),
    businessCardName: filename,
    legalVerificationConfirmed: z.boolean(),
    unitPriceCny: raw,
    quantityRaw: raw,
    unit: short,
    moqRaw: raw,
    incoterms: z.enum(SOURCING_INCOTERMS),
    taxIncluded: z.boolean().nullable(),
    leadTimeDaysRaw: raw,
    deliveryPlace: z.string().max(300).optional(),
    preliminaryPayment: z
      .object({
        mode: z.union([z.literal(''), z.enum(CN_PAYMENT_MODES)]),
        depositPercent: raw.optional(),
        balanceTiming: z.enum(CN_BALANCE_TIMINGS).optional(),
        creditDays: raw.optional(),
        description: z.string().max(500).optional(),
        note: z.string().max(500).optional(),
      })
      .strict()
      .optional(),
    fulfillment: fulfillmentDraft.optional(),
    manualReview: manualReviewDraft.optional(),
    warrantyTerms: z.string().max(2000),
    reviewB: id.optional(),
    reviewD: id.optional(),
    specMatchStatus: z.enum(SPEC_MATCH_STATUSES),
    specDiffNotes: z.string().max(4000),
    tieredPrices: z
      .array(
        z
          .object({
            minQty: z.number().int(),
            maxQty: z.number().int().nullable().optional(),
            unitPriceCny: raw,
          })
          .strict(),
      )
      .max(10),
    quoteAttachmentFileIds: z.array(id).max(15),
    quoteFileNames: z.array(filename).max(15),
  })
  .strict()
  .refine(
    (c) =>
      (c.mode === 'EXISTING' || !c.supplierId) &&
      c.quoteFileNames.length === c.quoteAttachmentFileIds.length,
  );
export const optionDraft = z
  .object({ cards: z.array(card).min(1).max(10), active: uid })
  .strict()
  .refine(
    (d) =>
      new Set(d.cards.map((c) => c.uid)).size === d.cards.length &&
      d.cards.some((c) => c.uid === d.active),
  );
export const savedDraft = z
  .object({
    draft: optionDraft,
    notes: z.string().max(4000).nullable(),
    channels: z.array(z.enum(CN_SOURCING_CHANNELS)),
  })
  .strict();
// A masked round trip must never replace original values with blanks.
export function protectedDraft(
  draft: z.infer<typeof optionDraft>,
  rights: { contacts: boolean; costs: boolean },
) {
  return draft.cards.some(
    (c) =>
      (!rights.contacts &&
        (c.companyAddress ||
          c.companyFiles.length ||
          c.supplierContactName ||
          c.supplierContactPhone ||
          c.contactWechat ||
          c.websiteUrl ||
          c.source1688Url ||
          c.businessLicenseFileId ||
          c.businessCardFileId)) ||
      (!rights.costs && (c.companyFiles.length || c.unitPriceCny || c.tieredPrices.length)) ||
      ((!rights.contacts || !rights.costs) &&
        (c.quoteAttachmentFileIds.length > 0 ||
          !!c.product ||
          !!c.fulfillment ||
          !!c.manualReview ||
          !!c.deliveryPlace ||
          (!!c.preliminaryPayment && Object.values(c.preliminaryPayment).some(Boolean)))),
  );
}
export async function storeDraft(
  tx: Prisma.TransactionClient,
  taskId: string,
  userId: string,
  payload: z.infer<typeof savedDraft>,
  allowed?: string[],
) {
  const { cards } = payload.draft;
  await checkQuoteFiles(tx, userId, cards);
  await checkCompanyFiles(tx, userId, cards);
  await checkProductFiles(tx, userId, cards);
  const ids = [...new Set(cards.flatMap((c) => (c.supplierId ? [c.supplierId] : [])))];
  if (
    (allowed && cards.some((c) => !c.supplierId || !allowed.includes(c.supplierId))) ||
    (ids.length &&
      (await tx.warehouseSupplier.count({ where: { id: { in: ids } } })) !== ids.length)
  )
    throw new UnprocessableEntityException('Nhà cung cấp không hợp lệ. / 供应商无效。');
  const files = [
    ...new Set(
      cards
        .flatMap((c) => [c.businessLicenseFileId, c.businessCardFileId])
        .filter((v): v is string => !!v),
    ),
  ];
  if (
    files.length &&
    (await tx.fileObject.count({
      where: {
        id: { in: files },
        isPublic: false,
        ownerType: 'user',
        ownerId: userId,
        purpose: 'general',
        status: 'READY',
        scanStatus: 'CLEAN',
        sizeBytes: { gt: 0, lte: 150 * 1024 * 1024 },
        declaredMime: { in: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] },
      },
    })) !== files.length
  )
    throw new UnprocessableEntityException(
      'Tệp không hợp lệ hoặc chưa quét xong. / 附件无效或扫描未完成。',
    );
  await tx.cnOptionDraft.upsert({
    where: { taskId_userId: { taskId, userId } },
    create: { taskId, userId, payload },
    update: { payload },
  });
}
