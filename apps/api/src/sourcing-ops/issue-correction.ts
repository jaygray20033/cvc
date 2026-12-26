import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

import { assertRfqFile, attachment, decide } from './rfq-file-review';
import { checkTechnicalFields } from './rfq-translation.service';
import { editVersion, staleWrite } from './sourcing-write';

export const correction = z
  .object({
    expectedVersion: z.string().datetime(),
    baseRevision: z.string().min(1).max(40),
    attachmentId: z.string().min(1).max(191).optional(),
  })
  .strict();

const spec = z.object({
  key: z.string(),
  labelVi: z.string().trim().min(1),
  valueVi: z.string().trim().min(1),
  labelZh: z.string().nullish(),
  valueZh: z.string().nullish(),
  unit: z.string().nullish(),
});
const snapshot = z
  .object({
    productNameVi: z.string().nullable(),
    productNameZh: z.string().nullable(),
    specifications: z
      .array(spec)
      .nullable()
      .transform((rows) => rows ?? []),
    technicalNotesForCn: z.string().nullable(),
    category: z
      .object({ id: z.string(), nameVi: z.string(), nameZh: z.string().nullable() })
      .nullable(),
    quantity: z.number().nullable(),
    unit: z.string().nullable(),
    attachments: z.array(z.object({ id: z.string(), fileObjectId: z.string() }).passthrough()),
  })
  .passthrough();

export const appliedRevision = {
  where: { kind: 'VN_DISPATCH', approvedAt: { not: null } },
  orderBy: { version: 'desc' },
  take: 1,
  select: { id: true, fields: true },
} as const;

export function reviewRevisionId(revision?: { id: string; fields: Prisma.JsonValue }) {
  return revision && object(revision.fields).issueCode ? revision.id : undefined;
}

// Explicit allowlist. The raw snapshot also contains internal fields and storage identifiers.
export function publicHandoff(fields: Prisma.JsonValue, allowed: Set<string>) {
  const value = object(fields);
  const parsed = snapshot.safeParse(value.handoff);
  if (!parsed.success) staleWrite();
  const h = parsed.data;
  return {
    code: typeof value.issueCode === 'string' ? value.issueCode : null,
    product: [h.productNameVi, h.productNameZh],
    category: [h.category?.nameVi, h.category?.nameZh],
    quantity: [h.quantity, h.unit],
    notes: h.technicalNotesForCn,
    specifications: h.specifications,
    attachments: h.attachments.map((f) => (allowed.has(f.id) ? f.id : null)),
  };
}

// Project just the approved technical fields, never VN's working copy.
export function appliedFields(fields: Prisma.JsonValue | undefined) {
  const handoff = snapshot.safeParse(object(fields).handoff);
  if (!handoff.success) {
    if (object(fields).handoff) staleWrite();
    return {};
  }
  const h = handoff.data;
  return {
    normalizedProductNameVi: h.productNameVi,
    normalizedProductNameZh: h.productNameZh,
    normalizedSpecs: h.specifications,
    internalNotesForCn: h.technicalNotesForCn,
    normalizedUnit: h.unit,
    normalizedQuantity: h.quantity,
    confirmedCategoryId: h.category?.id ?? null,
    confirmedCategory: h.category
      ? {
          id: h.category.id,
          name: h.category.nameVi,
          nameZh: h.category.nameZh,
          cnTeamCode: object(fields).team,
        }
      : null,
  };
}

function object(value: Prisma.JsonValue | undefined): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function clean(value?: string | null) {
  return value?.normalize('NFC').trim().replace(/\s+/gu, ' ') ?? '';
}
function signature(rows: z.infer<typeof spec>[]) {
  return JSON.stringify(
    rows
      .map((r) => JSON.stringify([r.labelVi, r.labelZh, r.valueVi, r.valueZh, r.unit].map(clean)))
      .sort(),
  );
}
function unchanged(): never {
  throw new ConflictException({
    code: 'SUPPLEMENT_UNCHANGED',
    message: 'Chưa có thay đổi đúng nhóm hoặc tệp mới được duyệt.',
  });
}

export async function sendCorrection(
  tx: Prisma.TransactionClient,
  requestId: string,
  taskId: string,
  authorId: string,
  questionId: string,
  input: z.infer<typeof correction>,
) {
  const issue = await tx.sourcingIssue.findFirst({
    where: {
      requestId,
      questionId,
      optionId: null,
      question: { threadTask: taskId, speaker: 'CN', internal: true, channel: null },
    },
    include: { question: { select: { occurredAt: true } } },
  });
  if (!issue) throw new ForbiddenException();
  if (issue.correctedInId) return null;
  const sheet = await tx.sourcingIntakeSheet.findUniqueOrThrow({
    where: { requestId },
    include: {
      confirmedCategory: true,
      request: {
        select: {
          contactPhone: true,
          contactFullName: true,
          contactZalo: true,
          companyName: true,
          contactEmail: true,
        },
      },
    },
  });
  editVersion(sheet.updatedAt, input.expectedVersion);
  if (sheet.status === 'WAITING_CUSTOMER_INFO' || sheet.slaPausedAt) staleWrite();
  const latest = await tx.sourcingRevision.findFirst({
    where: { requestId, kind: 'VN_DISPATCH' },
    orderBy: { version: 'desc' },
    include: {
      files: {
        include: {
          file: true,
          grants: { where: { target: 'CN' }, orderBy: { sequence: 'desc' }, take: 1 },
        },
      },
    },
  });
  if (!latest || latest.id !== input.baseRevision || latest.taskId !== taskId || !latest.approvedAt)
    staleWrite();
  const fields = object(latest.fields);
  const parsed = snapshot.safeParse(fields.handoff);
  if (!parsed.success) staleWrite();
  const h = parsed.data;
  const now = new Date();
  let extra: string | undefined;
  if (issue.field !== 'files' && input.attachmentId) unchanged();
  switch (issue.field) {
    case 'specs': {
      const next = z.array(spec).min(1).safeParse(sheet.normalizedSpecs);
      if (!next.success || signature(next.data) === signature(h.specifications)) unchanged();
      h.specifications = next.data;
      break;
    }
    case 'notes': {
      const notes = clean(sheet.internalNotesForCn);
      if (!notes || notes === clean(h.technicalNotesForCn)) unchanged();
      h.technicalNotesForCn = sheet.internalNotesForCn;
      break;
    }
    case 'product': {
      const cat = sheet.confirmedCategory;
      if (!cat || !sheet.normalizedProductNameVi?.trim() || sheet.targetCnTeamCode !== fields.team)
        staleWrite();
      if (
        clean(h.productNameVi) === clean(sheet.normalizedProductNameVi) &&
        clean(h.productNameZh) === clean(sheet.normalizedProductNameZh) &&
        h.category?.id === cat.id
      )
        unchanged();
      h.productNameVi = sheet.normalizedProductNameVi;
      h.productNameZh = sheet.normalizedProductNameZh;
      h.category = { id: cat.id, nameVi: cat.name, nameZh: cat.nameZh };
      break;
    }
    case 'files': {
      const row = latest.files.find((r) => r.purpose === input.attachmentId);
      const grant = row?.grants[0];
      if (!row || grant?.decision !== 'SHARED' || grant.decidedAt < issue.question.occurredAt)
        unchanged();
      const promoted = await tx.sourcingContactFile.findFirst({
        where: {
          id: row.purpose,
          fileObjectId: row.fileId,
          addedAt: { gte: issue.question.occurredAt },
          log: { intakeSheet: { requestId }, staffUserId: row.file.ownerId },
        },
      });
      if (!promoted) unchanged();
      const previous = await tx.sourcingRevision.findMany({
        where: { requestId, kind: 'VN_DISPATCH' },
        select: { fields: true },
      });
      const used = previous.flatMap(
        (r) =>
          snapshot
            .safeParse(object(r.fields).handoff)
            .data?.attachments.map((a) => a.fileObjectId) ?? [],
      );
      if (
        used.includes(row.fileId) ||
        (row.file.sha256 &&
          (await tx.fileObject.count({ where: { id: { in: used }, sha256: row.file.sha256 } })))
      )
        unchanged();
      extra = row.fileId;
      break;
    }
    default:
      unchanged();
  }
  checkTechnicalFields(
    {
      normalizedProductNameVi: h.productNameVi,
      normalizedProductNameZh: h.productNameZh,
      normalizedSpecs: h.specifications.map((r) => ({
        ...r,
        labelZh: r.labelZh ?? undefined,
        valueZh: r.valueZh ?? undefined,
        unit: r.unit ?? undefined,
      })),
      internalNotesForCn: h.technicalNotesForCn,
    },
    sheet.request,
  );
  const sent = new Set(h.attachments.map((a) => a.fileObjectId));
  if (extra) sent.add(extra);
  h.attachments = [];
  for (const row of latest.files) {
    if (row.grants[0]?.decision !== 'SHARED' || !sent.has(row.fileId)) continue;
    const link = await attachment(tx, requestId, row.purpose);
    if (!link.fileObject || link.fileObjectId !== row.fileId) staleWrite();
    assertRfqFile(row.file, link.kind);
    h.attachments.push({
      id: row.purpose,
      fileObjectId: row.fileId,
      kind: link.kind,
      declaredMime: row.file.declaredMime,
      sizeBytes: row.file.sizeBytes,
    });
  }
  h.dispatchedToCnAt = now.toISOString();
  const flow = await tx.sourcingLifecycle.update({
    where: { requestId },
    data: { revision: { increment: 1 } },
  });
  if (flow.selectedRevisionId) staleWrite();
  const revision = await tx.sourcingRevision.create({
    data: {
      requestId,
      authorId,
      taskId,
      kind: 'VN_DISPATCH',
      streamKey: latest.streamKey,
      sourceId: latest.id,
      version: latest.version + 1,
      previousVersion: latest.version,
      approvedAt: now,
      approvedById: authorId,
      fields: JSON.parse(
        JSON.stringify({
          ...fields,
          nameVi: h.productNameVi,
          nameZh: h.productNameZh,
          specs: h.specifications,
          notes: h.technicalNotesForCn,
          handoff: h,
          issueCode: issue.id,
          group: issue.field,
        }),
      ) as Prisma.InputJsonValue,
    },
  });
  for (const row of latest.files) {
    const grant = row.grants[0];
    if (grant)
      await decide(
        tx,
        { requestId, revisionId: revision.id, fileId: row.fileId, target: 'CN' },
        row.purpose,
        grant.decision,
        grant.actorId,
        grant.decidedAt,
      );
  }
  const batch = await tx.sourcingBatch.create({
    data: {
      requestId,
      target: 'CN',
      revision: flow.revision,
      createdById: authorId,
      confirmedById: authorId,
      confirmedAt: now,
    },
  });
  await tx.sourcingBatchMember.create({
    data: { requestId, batchId: batch.id, revisionId: revision.id, position: 0 },
  });
  await tx.sourcingIssue.update({
    where: { requestId_id: { requestId, id: issue.id }, correctedInId: null },
    data: { correctedInId: revision.id },
  });
  await tx.cnSourcingTask.update({ where: { id: taskId }, data: { updatedAt: now } });
  return revision.id;
}
