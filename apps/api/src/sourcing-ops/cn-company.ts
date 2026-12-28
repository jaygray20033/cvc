import { CN_COMPANY_GROUPS, type CnCompanyFile, cnCompanyMime } from '@cvc/shared';
import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

import { companyLimitMb } from '../files/files.dto';

export const companyFilesSchema = z
  .array(
    z
      .object({
        group: z.enum(CN_COMPANY_GROUPS),
        id: z.string().trim().min(1).max(64),
        name: z.string().trim().min(1).max(255),
      })
      .strict(),
  )
  .max(40)
  .refine(
    (files) =>
      new Set(files.map((f) => f.id)).size === files.length &&
      CN_COMPANY_GROUPS.every((group) => files.filter((f) => f.group === group).length <= 10),
    'Tối đa 10 tệp khác nhau mỗi nhóm. / 每组最多10个文件。',
  );

export async function checkCompanyFiles(
  tx: Prisma.TransactionClient,
  userId: string,
  options: Array<{
    companyFiles?: CnCompanyFile[];
    quoteAttachmentFileIds: string[];
    businessLicenseFileId?: string | null;
    businessCardFileId?: string | null;
  }>,
) {
  const files = options.flatMap((o) => o.companyFiles ?? []);
  if (!files.length) return;
  const quotes = new Set(options.flatMap((o) => o.quoteAttachmentFileIds));
  const rows = await tx.fileObject.findMany({
    where: {
      id: { in: files.map((f) => f.id) },
      isPublic: false,
      ownerType: 'user',
      ownerId: userId,
      purpose: { in: ['general', 'cn_company'] },
      status: 'READY',
      scanStatus: 'CLEAN',
      sizeBytes: { gt: 0, lte: 25 * 1024 * 1024 },
    },
    select: { id: true, declaredMime: true, detectedMime: true, sizeBytes: true, purpose: true },
  });
  const mimes = new Map(
    rows
      .filter((row) =>
        row.purpose === 'cn_company'
          ? row.detectedMime === row.declaredMime &&
            row.sizeBytes <= companyLimitMb(row.declaredMime) * 1024 * 1024
          : row.sizeBytes <= 15 * 1024 * 1024,
      )
      .map((row) => [row.id, row.declaredMime]),
  );
  if (
    files.some(
      (f) => quotes.has(f.id) || !cnCompanyMime(f.group).includes(mimes.get(f.id) ?? ''),
    ) ||
    options.some((o) => o.companyFiles?.length && (o.businessLicenseFileId || o.businessCardFileId))
  )
    throw new UnprocessableEntityException(
      'Tệp hồ sơ không hợp lệ hoặc sai nhóm. / 企业资料文件无效或分类错误。',
    );
}
