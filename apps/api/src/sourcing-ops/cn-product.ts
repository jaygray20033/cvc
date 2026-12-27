import { CN_PRODUCT_GROUPS, cnProductLimit, cnProductMime, validCnProductLink } from '@cvc/shared';
import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

export const productSchema = z
  .object({
    details: z.string().trim().max(2000).optional(),
    brand: z.string().trim().max(191),
    values: z.array(z.string().trim().max(1000)).max(50),
    alternative: z.string().trim().max(2000),
    link: z.string().trim().max(2048),
    confirmed: z.boolean(),
    files: z
      .array(
        z
          .object({
            id: z.string().min(1).max(64),
            name: z.string().min(1).max(255),
            group: z.enum(CN_PRODUCT_GROUPS),
          })
          .strict(),
      )
      .max(30)
      .refine(
        (files) =>
          new Set(files.map((f) => f.id)).size === files.length &&
          CN_PRODUCT_GROUPS.every((g) => files.filter((f) => f.group === g).length <= 10),
      ),
  })
  .strict();
export const offeredSchema = productSchema
  .extend({ title: z.string().trim().min(1).max(500) })
  .refine(
    (p) => validCnProductLink(p.link) && (!p.link || z.string().url().safeParse(p.link).success),
  );
export async function checkProductFiles(
  tx: Prisma.TransactionClient,
  ownerId: string,
  cards: {
    product?: z.infer<typeof productSchema>;
    companyFiles?: { id: string }[];
    quoteAttachmentFileIds: string[];
    businessLicenseFileId?: string | null;
    businessCardFileId?: string | null;
  }[],
) {
  const files = cards.flatMap((c) => c.product?.files ?? []);
  if (!files.length) return;
  const reserved = new Set(
    cards.flatMap((c) => [
      ...c.quoteAttachmentFileIds,
      ...(c.companyFiles ?? []).map((f) => f.id),
      c.businessLicenseFileId,
      c.businessCardFileId,
    ]),
  );
  const rows = await tx.fileObject.findMany({
    where: {
      id: { in: files.map((f) => f.id) },
      ownerType: 'user',
      ownerId,
      purpose: 'general',
      isPublic: false,
      status: 'READY',
      scanStatus: 'CLEAN',
    },
    select: { id: true, declaredMime: true, detectedMime: true, sizeBytes: true },
  });
  const allowed = new Map(rows.map((row) => [row.id, row]));
  for (const file of files) {
    const row = allowed.get(file.id);
    if (
      !row ||
      reserved.has(file.id) ||
      (row.detectedMime != null && row.detectedMime !== row.declaredMime) ||
      !cnProductMime(file.group).includes(row.declaredMime) ||
      !row.sizeBytes ||
      row.sizeBytes > cnProductLimit(row.declaredMime)
    )
      throw new UnprocessableEntityException(
        'Tệp sản phẩm không hợp lệ hoặc chưa quét xong. / 产品附件无效或扫描未完成。',
      );
  }
}

// Even the uploader must not forward warehouse evidence into a customer conversation.
export async function hasWarehouseEvidence(db: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return false;
  const supplier = await db.warehouseSupplier.findFirst({
    where: { OR: [{ businessCardFileId: { in: ids } }, { businessLicenseFileId: { in: ids } }] },
    select: { id: true },
  });
  return (
    !!supplier ||
    !!(await db.warehouseQuoteHistory.findFirst({
      where: {
        OR: ids.flatMap((id) => [
          { quoteAttachmentFileIds: { array_contains: [id] } },
          { companyFiles: { array_contains: [{ id }] } },
        ]),
      },
      select: { id: true },
    }))
  );
}
