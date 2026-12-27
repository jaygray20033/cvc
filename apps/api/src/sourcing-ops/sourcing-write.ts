import { ConflictException } from '@nestjs/common';
import { Prisma, type SourcingAudience } from '@prisma/client';

import { bindBatchFiles, originalRevision } from './rfq-file-review';

export function staleWrite(): never {
  throw new ConflictException({
    code: 'SOURCING_VERSION_CONFLICT',
    message: 'Phiếu đã thay đổi. Tải lại trang và kiểm tra trước khi lưu. 请刷新页面后重试。',
    details: { reload: true },
  });
}

export function editVersion(updatedAt: Date, expected?: string) {
  if (expected && updatedAt.toISOString() !== expected) staleWrite();
  return new Date(Math.max(Date.now(), updatedAt.getTime() + 1));
}

export function mapWriteConflict(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ['P2025', 'P2034', 'P2002'].includes(error.code)
  )
    staleWrite();
  throw error;
}

type Tx = Prisma.TransactionClient;
type Item = {
  fileIds?: string[];
  taskId?: string | null;
  quoteId?: string;
  proposalId?: string;
  boardPosition?: number;
  replaces?: string;
  fields: unknown;
  priceCny?: Prisma.Decimal;
  exchangeRateVnd?: Prisma.Decimal;
  unitPriceVnd?: Prisma.Decimal;
};

export async function recordBatch(
  tx: Tx,
  requestId: string,
  authorId: string,
  target: SourcingAudience,
  items: Item[],
  pendingOptions = 0,
) {
  if (!items.length || (target === 'CN' && items.length !== 1)) staleWrite();
  const time = new Date();
  const buyer = target === 'BUYER';
  const flow = await tx.sourcingLifecycle.upsert({
    where: { requestId },
    create: { requestId, revision: 1, boardVersion: buyer ? 1 : 0 },
    update: { revision: { increment: 1 }, ...(buyer ? { boardVersion: { increment: 1 } } : {}) },
  });
  if (flow.selectedRevisionId) staleWrite();
  // The lifecycle update serializes batches, including simultaneous tasks for one request.
  if (
    target === 'VN' &&
    (await tx.sourcingFlowOption.count({ where: { requestId } })) + items.length + pendingOptions >
      10
  )
    throw new ConflictException('Tối đa 10 phương án trên phiếu. / 每单最多十个方案。');
  const issues = await tx.sourcingIssue.findMany({
    where: { requestId, OR: [{ replyId: null }, { correctedInId: null }] },
    select: { optionId: true },
  });
  if (issues.some((i) => !i.optionId)) staleWrite();
  const original = await originalRevision(tx, requestId);
  const batch = await tx.sourcingBatch.create({
    data: {
      requestId,
      target,
      revision: flow.revision,
      boardVersion: buyer ? flow.boardVersion : null,
      createdById: authorId,
      confirmedById: authorId,
      confirmedAt: time,
    },
  });
  // Each buyer board keeps the exact revisions already visible, without republishing them.
  if (buyer && flow.boardVersion > 1) {
    const prior = await tx.sourcingBatchMember.findMany({
      where: { requestId, batch: { target: 'BUYER', boardVersion: flow.boardVersion - 1 } },
      select: { position: true, revisionId: true },
    });
    const replacement = items[0]?.replaces;
    if (
      replacement &&
      (items.length !== 1 ||
        !prior.some(
          (row) => row.position === items[0].boardPosition && row.revisionId === replacement,
        ))
    )
      staleWrite();
    const retained = prior.filter((row) => row.revisionId !== replacement);
    if (!prior.length || retained.length + items.length > 10) staleWrite();
    if (retained.length)
      await tx.sourcingBatchMember.createMany({
        data: retained.map((row) => ({ ...row, requestId, batchId: batch.id })),
      });
  }
  for (const [position, item] of items.entries()) {
    const { taskId, quoteId, proposalId, boardPosition, replaces, fields, fileIds, ...money } =
      item;
    const source =
      buyer && quoteId
        ? await tx.sourcingRevision.findFirst({
            where: { requestId, quoteId, kind: 'CN_HANDOFF', successors: { none: {} } },
          })
        : target === 'VN' && taskId
          ? await tx.sourcingRevision.findFirst({
              where: { requestId, taskId, kind: 'VN_DISPATCH' },
              orderBy: { version: 'desc' },
            })
          : null;
    // A legacy handoff may predate the version tables. Never infer a file approval.
    const optionId =
      target === 'CN'
        ? null
        : (source?.optionId ??
          (taskId
            ? (await tx.sourcingFlowOption.create({ data: { requestId, taskId } })).id
            : null));
    if (target !== 'CN' && !optionId) staleWrite();
    if (issues.some((i) => i.optionId === optionId)) staleWrite();
    const kind = buyer ? 'PUBLICATION' : target === 'CN' ? 'VN_DISPATCH' : 'CN_HANDOFF';
    const streamKey = optionId ?? 'REQUEST';
    const last = await tx.sourcingRevision.findFirst({
      where: { requestId, kind, streamKey },
      orderBy: { version: 'desc' },
    });
    if (replaces && (!buyer || last?.id !== replaces || flow.boardVersion < 2)) staleWrite();
    const revision = await tx.sourcingRevision.create({
      data: {
        requestId,
        authorId,
        kind,
        taskId,
        optionId,
        streamKey,
        quoteId,
        proposalId,
        sourceId: source?.id ?? original.id,
        reason: buyer && replaces ? source?.reason : null,
        version: (last?.version ?? 0) + 1,
        previousVersion: last?.version,
        ...money,
        approvedAt: time,
        approvedById: authorId,
        fields: JSON.parse(JSON.stringify(fields)) as Prisma.InputJsonValue,
      },
    });
    await bindBatchFiles(
      tx,
      requestId,
      revision.id,
      original.id,
      target,
      authorId,
      fileIds ?? [],
      !last,
      source?.id,
    );
    await tx.sourcingBatchMember.create({
      data: {
        requestId,
        batchId: batch.id,
        revisionId: revision.id,
        position: boardPosition ?? position,
      },
    });
  }
}
