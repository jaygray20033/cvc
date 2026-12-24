import { ConflictException } from '@nestjs/common';
import { Prisma, type SourcingAudience } from '@prisma/client';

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
  taskId?: string | null;
  quoteId?: string;
  proposalId?: string;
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
  const issues = await tx.sourcingIssue.findMany({
    where: { requestId, OR: [{ replyId: null }, { correctedInId: null }] },
    select: { optionId: true },
  });
  if (issues.some((i) => !i.optionId)) staleWrite();
  let original = await tx.sourcingRevision.findFirst({ where: { requestId, kind: 'ORIGINAL' } });
  if (!original) {
    const r = await tx.sourcingRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: { buyerId: true, title: true, structuredSpecs: true, quantity: true },
    });
    original = await tx.sourcingRevision.create({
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
  for (const [position, item] of items.entries()) {
    const { taskId, quoteId, proposalId, fields, ...money } = item;
    const source =
      buyer && quoteId
        ? await tx.sourcingRevision.findFirst({ where: { requestId, quoteId, kind: 'CN_HANDOFF' } })
        : target === 'VN' && taskId
          ? await tx.sourcingRevision.findFirst({
              where: { requestId, taskId, kind: 'VN_DISPATCH' },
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
        version: (last?.version ?? 0) + 1,
        previousVersion: last?.version,
        ...money,
        approvedAt: time,
        approvedById: authorId,
        fields: JSON.parse(JSON.stringify(fields)) as Prisma.InputJsonValue,
      },
    });
    await tx.sourcingBatchMember.create({
      data: { requestId, batchId: batch.id, revisionId: revision.id, position },
    });
  }
}
