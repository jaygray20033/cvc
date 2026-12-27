import { CN_QUOTE_MIMES, cnProductLimit } from '@cvc/shared';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma, SourcingAudience, SourcingGrantDecision } from '@prisma/client';

type Db = Prisma.TransactionClient;
type Link = { id: string; fileObjectId: string | null };
type Scope = { requestId: string; revisionId: string; fileId: string; target: SourcingAudience };
export const RFQ_MAX_BYTES = 15 * 1024 * 1024;
const pictures = ['image/jpeg', 'image/png', 'image/webp'];
const documents = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/zip',
  'application/octet-stream',
];
export function assertContactFile(file: Parameters<typeof assertRfqFile>[0]) {
  const mime = file.detectedMime ?? file.declaredMime;
  if (![...pictures, 'application/pdf', 'video/mp4'].includes(mime)) throw new ForbiddenException();
  const kind = mime === 'application/pdf' ? ('SPEC_DOCUMENT' as const) : ('MEDIA' as const);
  assertRfqFile(file, kind);
  return kind;
}

export async function contactFile(db: Db, requestId: string, id: string) {
  const row = await db.sourcingContactFile.findFirst({
    where: { id, log: { intakeSheet: { requestId, request: { deletedAt: null } } } },
    include: {
      fileObject: true,
      log: {
        select: {
          staffUserId: true,
          replyAt: true,
          intakeSheet: {
            select: {
              id: true,
              updatedAt: true,
              checklistState: true,
              request: { select: { status: true } },
            },
          },
        },
      },
    },
  });
  if (!row || row.fileObject.ownerId !== row.log.staffUserId) throw new NotFoundException();
  return { ...row, kind: assertContactFile(row.fileObject) };
}

export function assertRfqFile(
  file: {
    ownerType: string;
    isPublic: boolean;
    sizeBytes: number;
    purpose: string | null;
    status: string;
    scanStatus: string;
    declaredMime: string;
    detectedMime: string | null;
  },
  kind: string,
) {
  const allowed =
    kind === 'MEDIA'
      ? [...pictures, 'video/mp4']
      : kind === 'SPEC_DOCUMENT'
        ? [...pictures, ...documents]
        : kind === 'QUOTE'
          ? CN_QUOTE_MIMES
          : [
              ...pictures,
              'application/pdf',
              ...(kind === 'BUYER' ? ['video/mp4', 'video/webm'] : []),
            ];
  if (
    file.ownerType !== 'user' ||
    file.isPublic ||
    file.sizeBytes <= 0 ||
    file.sizeBytes > RFQ_MAX_BYTES ||
    (kind === 'BUYER' &&
      (file.sizeBytes > cnProductLimit(file.declaredMime) ||
        file.purpose !== 'general' ||
        (file.detectedMime != null && file.detectedMime !== file.declaredMime))) ||
    (file.purpose &&
      file.purpose !== 'general' &&
      !(kind === 'QUOTE' && file.purpose === 'cn_quote')) ||
    file.status !== 'READY' ||
    file.scanStatus !== 'CLEAN' ||
    !allowed.includes(file.detectedMime ?? file.declaredMime)
  )
    throw new ForbiddenException();
}

export async function originalRevision(tx: Db, requestId: string) {
  const original = await tx.sourcingRevision.findFirst({ where: { requestId, kind: 'ORIGINAL' } });
  if (original) return original;
  const r = await tx.sourcingRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: { buyerId: true, title: true, structuredSpecs: true, quantity: true },
  });
  return tx.sourcingRevision.create({
    data: {
      requestId,
      kind: 'ORIGINAL',
      streamKey: 'REQUEST',
      version: 1,
      authorId: r.buyerId,
      fields: { title: r.title, structuredSpecs: r.structuredSpecs, quantity: r.quantity },
    },
  });
}
export async function cnScope(db: Db, requestId: string, taskId?: string) {
  return db.sourcingRevision.findFirst({
    where: taskId ? { requestId, taskId, kind: 'VN_DISPATCH' } : { requestId, kind: 'ORIGINAL' },
    orderBy: { version: 'desc' },
    select: { id: true },
  });
}
// Legacy tasks receive a scoped record only when Sales explicitly reviews a file.
export async function reviewRevision(
  tx: Db,
  requestId: string,
  taskId: string | undefined,
  actorId: string,
) {
  const current = await cnScope(tx, requestId, taskId);
  if (current) return current.id;
  await tx.sourcingLifecycle.upsert({ where: { requestId }, create: { requestId }, update: {} });
  const original = await originalRevision(tx, requestId);
  if (!taskId) return original.id;
  const task = await tx.cnSourcingTask.findFirst({ where: { id: taskId, requestId } });
  if (!task) throw new NotFoundException();
  const previous = await tx.sourcingRevision.findFirst({
    where: { requestId, kind: 'VN_DISPATCH' },
    orderBy: { version: 'desc' },
  });
  return (
    await tx.sourcingRevision.create({
      data: {
        requestId,
        taskId,
        authorId: actorId,
        sourceId: original.id,
        streamKey: 'REQUEST',
        kind: 'VN_DISPATCH',
        version: (previous?.version ?? 0) + 1,
        previousVersion: previous?.version,
        fields: { legacyFileReview: true },
      },
    })
  ).id;
}
export async function latest(db: Db, key: Scope) {
  return db.sourcingFileReview.findFirst({ where: key, orderBy: { sequence: 'desc' } });
}
export async function decide(
  db: Db,
  key: Scope,
  purpose: string,
  decision: SourcingGrantDecision,
  actorId: string,
  decidedAt = new Date(),
) {
  const { requestId, revisionId, fileId } = key;
  const link = await db.sourcingRevisionFile.upsert({
    where: { requestId_revisionId_fileId: { requestId, revisionId, fileId } },
    create: { requestId, revisionId, fileId, purpose },
    update: {},
  });
  if (link.purpose !== purpose) throw new ConflictException('Tệp đã thay đổi. Hãy tải lại phiếu.');
  const last = await latest(db, key);
  if (last?.decision === decision && !(purpose === 'MATERIAL' && decision === 'SHARED'))
    return last;
  return db.sourcingFileReview.create({
    data: { ...key, actorId, decision, sequence: (last?.sequence ?? 0) + 1, decidedAt },
  });
}
export async function reviewedFiles(
  db: Db,
  links: Link[],
  requestId: string,
  taskId?: string,
  internal?: Set<string>,
) {
  const result = new Set<string>();
  if (!links.length) return result;
  const revision = await cnScope(db, requestId, taskId);
  if (!revision) return result;
  const files = await db.sourcingRevisionFile.findMany({
    where: { requestId, revisionId: revision.id },
    include: {
      file: true,
      grants: { where: { target: 'CN' }, orderBy: { sequence: 'desc' }, take: 1 },
    },
  });
  for (const file of files) {
    if (
      file.grants[0]?.decision === 'INTERNAL' &&
      links.some((l) => l.id === file.purpose && l.fileObjectId === file.fileId)
    )
      internal?.add(file.purpose);
    if (
      file.grants[0]?.decision === 'SHARED' &&
      file.file.status === 'READY' &&
      file.file.scanStatus === 'CLEAN' &&
      !file.file.isPublic &&
      links.some((l) => l.id === file.purpose && l.fileObjectId === file.fileId)
    )
      result.add(file.purpose);
  }
  return result;
}

export async function bindBatchFiles(
  tx: Db,
  requestId: string,
  revisionId: string,
  originalId: string,
  target: SourcingAudience,
  actorId: string,
  fileIds: string[],
  firstDispatch: boolean,
  sourceId?: string,
) {
  if (target === 'CN') {
    if (!firstDispatch) return;
    const pending = await tx.sourcingRevisionFile.findMany({
      where: { requestId, revisionId: originalId },
      include: {
        file: true,
        grants: { where: { target: 'CN' }, orderBy: { sequence: 'desc' }, take: 1 },
      },
    });
    for (const row of pending) {
      const grant = row.grants[0];
      if (!grant || (grant.decision !== 'SHARED' && grant.decision !== 'INTERNAL')) continue;
      const link = await tx.sourcingRequestAttachment.findFirst({
        where: {
          requestId,
          id: row.purpose,
          fileObjectId: row.fileId,
          request: { buyerId: row.file.ownerId },
        },
      });
      if (grant.decision === 'INTERNAL') {
        await decide(
          tx,
          { requestId, revisionId, fileId: row.fileId, target },
          row.purpose,
          grant.decision,
          grant.actorId,
          grant.decidedAt,
        );
        continue;
      }
      if (!link) {
        const added = await tx.sourcingContactFile.findFirst({
          where: {
            id: row.purpose,
            fileObjectId: row.fileId,
            addedAt: { not: null },
            log: { staffUserId: row.file.ownerId, intakeSheet: { requestId } },
          },
        });
        if (!added) continue;
        assertContactFile(row.file);
      } else assertRfqFile(row.file, link.kind);
      await decide(
        tx,
        { requestId, revisionId, fileId: row.fileId, target },
        row.purpose,
        'SHARED',
        grant.actorId,
        grant.decidedAt,
      );
    }
    return;
  }
  for (const fileId of new Set(fileIds)) {
    const file = await tx.fileObject.findFirst({
      where: { id: fileId, ...(target === 'VN' ? { ownerId: actorId } : {}) },
    });
    if (target === 'BUYER') {
      const grant =
        sourceId && (await latest(tx, { requestId, revisionId: sourceId, fileId, target }));
      if (!grant || grant.decision !== 'SHARED' || !file || file.updatedAt > grant.decidedAt)
        throw new ForbiddenException();
    }
    if (!file) throw new ForbiddenException();
    assertRfqFile(file, target === 'VN' ? 'QUOTE' : 'BUYER');
    await decide(
      tx,
      { requestId, revisionId, fileId, target },
      target === 'VN' ? 'QUOTE' : 'PROPOSAL',
      target === 'VN' ? 'INTERNAL' : 'SHARED',
      actorId,
    );
  }
}

/** Only files belonging to this request, including promoted customer replies. */
export async function dispatchFiles(db: Db, requestId: string) {
  const original = await db.sourcingRequestAttachment.findMany({
    where: { requestId, kind: { in: ['SPEC_DOCUMENT', 'MEDIA'] } },
    include: { fileObject: true, request: { select: { buyerId: true } } },
    orderBy: { sortIndex: 'asc' },
  });
  const added = await db.sourcingContactFile.findMany({
    where: { addedAt: { not: null }, log: { intakeSheet: { requestId } } },
    include: { fileObject: true, log: { select: { staffUserId: true } } },
    orderBy: { addedAt: 'asc' },
  });
  const links = [
    ...original.map((l) => ({ ...l, owner: l.request.buyerId })),
    ...added.map((l) => ({
      ...l,
      owner: l.log.staffUserId,
      kind: l.fileObject.declaredMime === 'application/pdf' ? 'SPEC_DOCUMENT' : 'MEDIA',
    })),
  ];
  const internal = new Set<string>();
  const shared = await reviewedFiles(db, links, requestId, undefined, internal);
  const attachments = [];
  for (const row of links) {
    if (internal.has(row.id)) continue;
    const file = row.fileObject;
    if (!file || row.owner !== file.ownerId || !shared.has(row.id))
      throw new ConflictException({
        code: 'INTAKE_FILES_PENDING',
        message: 'Kiểm tra và quyết định cho từng tệp trước khi gửi.',
      });
    assertRfqFile(file, row.kind);
    attachments.push({
      id: row.id,
      fileObjectId: file.id,
      kind: row.kind,
      declaredMime: file.declaredMime,
      sizeBytes: file.sizeBytes,
    });
  }
  return attachments;
}

export async function attachment(db: Prisma.TransactionClient, requestId: string, id: string) {
  const row = await db.sourcingRequestAttachment.findFirst({
    where: {
      id,
      requestId,
      kind: { in: ['SPEC_DOCUMENT', 'MEDIA'] },
      request: { deletedAt: null },
    },
    include: { fileObject: true, request: { select: { buyerId: true } } },
  });
  if (!row) {
    const added = await contactFile(db, requestId, id);
    if (!added.addedAt) throw new NotFoundException();
    return { ...added, request: { buyerId: null } };
  }
  if (!row?.fileObject || row.request.buyerId !== row.fileObject.ownerId)
    throw new NotFoundException();
  return row;
}
