import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';

// Reuse only the clean published QA pair from F14, never the internal originals.
export async function qaBoards(buyers: string[], actorId: string) {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    process.env.RUN_K92 !== '1' ||
    process.env.NODE_ENV !== 'development' ||
    url.hostname !== 'k92-db' ||
    url.pathname !== '/k92'
  )
    throw Error('Requires isolated K92');
  const db = new PrismaClient();
  try {
    const rows = await db.sourcingFileReview.findMany({
      where: { target: 'BUYER', decision: 'SHARED', actor: { email: { startsWith: 'j71-' } } },
      orderBy: { decidedAt: 'desc' },
      take: 80,
    });
    for (const row of rows) {
      const { requestId: source, revisionId: version } = row;
      const files = await db.sourcingRevisionFile.findMany({
        where: { requestId: source, revisionId: version },
        include: {
          file: true,
          grants: { where: { target: 'BUYER' }, orderBy: { sequence: 'desc' }, take: 1 },
        },
      });
      const approved = files.filter(
        (x) =>
          x.grants[0]?.decision === 'SHARED' &&
          x.file.status === 'READY' &&
          x.file.scanStatus === 'CLEAN' &&
          !x.file.isPublic,
      );
      const image = approved.find(
        (x) => x.file.detectedMime === 'image/png' && x.file.width === 2200,
      );
      const pdf = approved.find(
        (x) => x.file.detectedMime === 'application/pdf' && x.file.sizeBytes === 150 * 1024 * 1024,
      );
      if (!image || !pdf) continue;
      const boards = [];
      for (const buyerId of buyers)
        boards.push(
          await db.$transaction(async (tx) => {
            const now = new Date();
            const { id: requestId } = await tx.sourcingRequest.create({
              data: {
                title: 'F15 QA',
                requestNo: 'F15-' + randomUUID().slice(0, 24),
                buyerId,
                lifecycle: { create: { boardVersion: 1 } },
              },
            });
            const { id: proposalId } = await tx.sourcingOptionProposal.create({
              data: {
                requestId,
                optionCode: 'A',
                optionLabel: 'QA',
                displayUnitPriceVnd: '1',
                anonymizedSupplierSummary: {},
                status: 'PUBLISHED',
                publishedAt: now,
                mediaFileIds: [image.fileId, pdf.fileId],
              },
            });
            const { id: intakeSheetId } = await tx.sourcingIntakeSheet.create({
              data: { requestId, slaDueAt: new Date(Date.now() + 172800000) },
            });
            const { id: taskId } = await tx.cnSourcingTask.create({
              data: { requestId, intakeSheetId, teamCode: 'CN01', completedAt: now },
            });
            const { id: optionId } = await tx.sourcingFlowOption.create({
              data: { requestId, taskId },
            });
            const { id: sourceId } = await tx.sourcingRevision.create({
              data: {
                requestId,
                kind: 'ORIGINAL',
                authorId: buyerId,
                fields: {},
                streamKey: 'REQUEST',
                version: 1,
              },
            });
            const { id: revisionId } = await tx.sourcingRevision.create({
              data: {
                requestId,
                proposalId,
                kind: 'PUBLICATION',
                authorId: actorId,
                fields: {},
                sourceId,
                optionId,
                streamKey: optionId,
                priceCny: '1',
                exchangeRateVnd: '1',
                unitPriceVnd: '1',
                version: 1,
                approvedAt: now,
                approvedById: actorId,
              },
            });
            for (const { fileId, purpose } of [image, pdf]) {
              await tx.sourcingRevisionFile.create({
                data: { requestId, revisionId, fileId, purpose },
              });
              await tx.sourcingFileReview.create({
                data: {
                  requestId,
                  revisionId,
                  fileId,
                  target: 'BUYER',
                  sequence: 1,
                  decision: 'SHARED',
                  actorId,
                },
              });
            }
            const { id: batchId } = await tx.sourcingBatch.create({
              data: {
                requestId,
                target: 'BUYER',
                createdById: actorId,
                confirmedById: actorId,
                confirmedAt: now,
                revision: 1,
                boardVersion: 1,
              },
            });
            await tx.sourcingBatchMember.create({
              data: { requestId, batchId, revisionId, position: 1 },
            });
            const path =
              '/api/v1/sourcing-requests/' + requestId + '/proposals/' + proposalId + '/files/';
            return { image: path + image.fileId, pdf: path + pdf.fileId };
          }),
        );
      return boards;
    }
    throw Error('Run F14 first');
  } finally {
    await db.$disconnect();
  }
}
