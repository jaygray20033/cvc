import { CN_QUOTE_MIMES, cnQuoteFileLimit, completeResponse, validSampleFee } from '@cvc/shared';
import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

const row = z
  .object({
    available: z.boolean(),
    details: z.string().trim().max(1000).optional(),
    reason: z.string().trim().max(1000).optional(),
    alternative: z.string().trim().max(1000).optional(),
  })
  .strict();
const answer = row.refine(
  (r) => completeResponse(r) && (!r.available || (!r.reason && !r.alternative)),
  'Cần lý do và phương án thay thế khi không đáp ứng.',
);
const extras = { logo: z.boolean().optional(), oem: z.boolean().optional() };
export const fulfillmentDraft = z
  .object({
    sample: row.partial(),
    packaging: row.partial(),
    documents: row.partial(),
    sampleFeeCny: z.string().max(40),
    ...extras,
  })
  .partial()
  .strict();
export const fulfillmentSchema = z
  .object({
    sample: answer,
    packaging: answer,
    documents: answer,
    sampleFeeCny: z.string().trim().refine(validSampleFee).optional(),
    ...extras,
  })
  .strict()
  .refine((data) => data.sample.available || data.sampleFeeCny === undefined, {
    path: ['sampleFeeCny'],
    message: 'Chỉ nhập phí khi có mẫu.',
  });

export async function checkQuoteFiles(
  tx: Prisma.TransactionClient,
  ownerId: string,
  cards: {
    quoteAttachmentFileIds: string[];
    businessLicenseFileId?: string | null;
    businessCardFileId?: string | null;
  }[],
) {
  const ids = new Set(cards.flatMap((c) => c.quoteAttachmentFileIds));
  if (!ids.size) return;
  const rows = await tx.fileObject.findMany({
    where: {
      id: { in: [...ids] },
      ownerType: 'user',
      ownerId,
      isPublic: false,
      status: 'READY',
      scanStatus: 'CLEAN',
      purpose: { in: ['general', 'cn_quote'] },
    },
    select: { id: true, purpose: true, declaredMime: true, detectedMime: true, sizeBytes: true },
  });
  if (
    cards.some(
      (c) => ids.has(c.businessLicenseFileId ?? '') || ids.has(c.businessCardFileId ?? ''),
    ) ||
    rows.length !== ids.size ||
    rows.some(
      (f) =>
        !CN_QUOTE_MIMES.includes(f.declaredMime) ||
        f.sizeBytes <= 0 ||
        f.sizeBytes > cnQuoteFileLimit(f.declaredMime) ||
        (f.purpose === 'general' &&
          !f.declaredMime.startsWith('image/') &&
          f.declaredMime !== 'application/pdf') ||
        ((f.purpose === 'cn_quote' || f.detectedMime !== null) &&
          f.detectedMime !== f.declaredMime),
    )
  )
    throw new UnprocessableEntityException('Tệp báo giá gốc không hợp lệ. / 原始报价单无效。');
}
