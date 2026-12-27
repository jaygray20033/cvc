import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma, SourcingGrantDecision } from '@prisma/client';
import { z } from 'zod';

import { hasWarehouseEvidence, offeredSchema } from './cn-product';
import { assertRfqFile, decide } from './rfq-file-review';

export const materialDecision = z
  .object({
    sequence: z.number().int().nonnegative(),
    decision: z.enum(['PENDING', 'SHARED', 'INTERNAL']),
    proof: z.string().uuid().optional(),
    checks: z
      .object({
        contact: z.literal(true),
        cost: z.literal(true),
        source: z.literal(true),
        identity: z.literal(true),
        internal: z.literal(true),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => v.decision !== 'SHARED' || !!v.checks);
export const materialLinks = {
  where: { purpose: 'MATERIAL' },
  select: {
    fileId: true,
    file: {
      select: {
        declaredMime: true,
        updatedAt: true,
        ownerType: true,
        isPublic: true,
        sizeBytes: true,
        purpose: true,
        status: true,
        scanStatus: true,
        detectedMime: true,
      },
    },
    grants: { where: { target: 'BUYER' }, orderBy: { sequence: 'desc' }, take: 1 },
  },
} as const;
type Link = Prisma.SourcingRevisionFileGetPayload<{ select: typeof materialLinks.select }>;
export function materialList(product: Prisma.JsonValue, links: Link[]) {
  const parsed = offeredSchema.safeParse(
    product && typeof product === 'object' && !Array.isArray(product)
      ? Object.fromEntries(Object.entries(product).filter(([key]) => key !== 'requested'))
      : product,
  );
  const items = new Map<string, string>();
  if (parsed.success) for (const f of parsed.data.files) items.set(f.id, f.group);
  for (const l of links)
    if (!items.has(l.fileId)) {
      const mime = l.file.declaredMime;
      items.set(
        l.fileId,
        mime.startsWith('video/') ? 'video' : mime === 'application/pdf' ? 'catalog' : 'photo',
      );
    }
  return Array.from(items, ([id, group]) => {
    const link = links.find((l) => l.fileId === id);
    const grant = link?.grants[0];
    const decision: SourcingGrantDecision =
      grant &&
      link &&
      grant.decidedAt >= link.file.updatedAt &&
      (grant.decision === 'INTERNAL' || safePublishedFile(link.file, grant))
        ? grant.decision
        : 'PENDING';
    return { id, group, decision, sequence: grant?.sequence ?? 0 };
  });
}
export async function buyerMaterial(
  db: Prisma.TransactionClient,
  requestId: string,
  quoteId: string,
  fileId: string,
  attachOwner?: string,
) {
  const revision = await db.sourcingRevision.findFirst({
    where: {
      requestId,
      quoteId,
      kind: 'CN_HANDOFF',
      successors: { none: {} },
      quote: { rfqId: requestId, optionProposals: { none: { publishedAt: { not: null } } } },
    },
    select: { id: true, files: materialLinks, quote: { select: { offeredProduct: true } } },
  });
  if (!revision?.quote) throw new NotFoundException();
  const list = materialList(revision.quote.offeredProduct, revision.files);
  const entry = list.find((e) => e.id === fileId);
  const file = await db.fileObject.findUnique({ where: { id: fileId } });
  if (
    !file ||
    (!entry && (!attachOwner || file.ownerId !== attachOwner)) ||
    (await hasWarehouseEvidence(db, [fileId]))
  )
    throw new NotFoundException();
  assertRfqFile(file, 'BUYER');
  const group = file.declaredMime.startsWith('video/')
    ? 'video'
    : file.declaredMime === 'application/pdf'
      ? 'catalog'
      : 'photo';
  if (!entry && list.filter((e) => e.group === group).length >= 10) throw new ConflictException();
  const sequence = entry?.sequence ?? 0;
  return {
    revisionId: revision.id,
    sequence,
    stamp: revision.id + ':' + sequence,
    updatedAt: file.updatedAt,
  };
}

export function safePublishedFile(
  file: Parameters<typeof assertRfqFile>[0] & { updatedAt: Date },
  grant?: { decision: string; decidedAt: Date },
) {
  if (grant?.decision !== 'SHARED' || file.updatedAt > grant.decidedAt) return false;
  try {
    assertRfqFile(file, 'BUYER');
    return true;
  } catch (error) {
    if (error instanceof ForbiddenException) return false;
    throw error;
  }
}

// Copy only decisions, never file bytes or buyer access. Preserve the inspection time.
export async function carryMaterialReviews(
  db: Prisma.TransactionClient,
  requestId: string,
  optionId: string,
  priorId: string,
  revisionId: string,
  originalIds: string[],
  retainedIds: string[],
) {
  const publication = await db.sourcingRevision.findFirst({
    where: { requestId, optionId, kind: 'PUBLICATION' },
    select: { id: true },
  });
  if (!publication) return;
  const links = await db.sourcingRevisionFile.findMany({
    where: { requestId, revisionId: priorId, ...materialLinks.where },
    select: materialLinks.select,
  });
  for (const { fileId, file, grants } of links) {
    if (originalIds.includes(fileId) && !retainedIds.includes(fileId)) continue;
    const grant = grants[0];
    if (
      !grant ||
      grant.decidedAt < file.updatedAt ||
      !(grant.decision === 'INTERNAL' || safePublishedFile(file, grant)) ||
      (await hasWarehouseEvidence(db, [fileId]))
    )
      continue;
    await decide(
      db,
      { requestId, revisionId, fileId, target: 'BUYER' },
      'MATERIAL',
      grant.decision,
      grant.actorId,
      grant.decidedAt,
    );
  }
}
