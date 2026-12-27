import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

import { materialLinks, materialList, safePublishedFile } from './buyer-materials';
import { buildAnonymizedSupplierSummary, hasWarehouseEvidence } from './sourcing-data-access';
import { staleWrite } from './sourcing-write';
import { type ApprovalInput, salesOptionSchema } from './vn-intake.dto';

type Db = Prisma.TransactionClient;
type Quote = {
  id: string;
  offeredProduct: Prisma.JsonValue;
  warehouseSupplier: Prisma.WarehouseSupplierGetPayload<object>;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function proposalVersion(
  actorId: string,
  requestId: string,
  updatedAt: Date,
  prepared: { approvalToken: string; publicFields: unknown }[],
) {
  return digest([
    actorId,
    requestId,
    updatedAt,
    prepared.map(({ approvalToken, publicFields }) => [approvalToken, publicFields]),
  ]);
}
const stored = z.object({
  companyReviewed: z.boolean().optional(),
  stamp: z.string(),
  option: salesOptionSchema,
});
const required = ['company', 'product', 'pricing', 'security'];

export async function approvalReader(db: Db, requestId: string) {
  const [sources, drafts, issues, request, slots] = await Promise.all([
    db.sourcingRevision.findMany({
      where: { requestId, kind: 'CN_HANDOFF', successors: { none: {} } },
      select: {
        id: true,
        fields: true,
        quoteId: true,
        optionId: true,
        taskId: true,
        option: {
          select: {
            revisions: {
              where: { kind: 'PUBLICATION' },
              orderBy: { version: 'desc' },
              take: 1,
              select: { quoteId: true },
            },
          },
        },
        files: materialLinks,
      },
    }),
    db.sourcingRevision.findMany({
      where: { requestId, kind: 'SALES_DRAFT', successors: { none: {} } },
      select: {
        id: true,
        optionId: true,
        version: true,
        fields: true,
        checks: true,
        approvedById: true,
      },
    }),
    db.sourcingIssue.findMany({
      where: { requestId, OR: [{ replyId: null }, { correctedInId: null }] },
      select: { id: true, optionId: true },
    }),
    db.sourcingRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: { quantity: true, quantityUndetermined: true, structuredSpecs: true },
    }),
    db.sourcingBatchMember.findMany({
      where: { requestId, revision: { kind: 'CN_HANDOFF', version: 1 } },
      orderBy: [{ batch: { revision: 'asc' } }, { position: 'asc' }],
      select: { revision: { select: { optionId: true } } },
    }),
  ]);
  const common = issues.find((i) => !i.optionId);
  return (quote: Quote) => {
    const source = sources.find((row) => row.quoteId === quote.id);
    if (!source?.optionId) return null;
    const optionId = source.optionId;
    const position = slots.findIndex((s) => s.revision.optionId === optionId);
    const previous = drafts.find((row) => row.optionId === optionId);
    const issue = issues.find((i) => i.optionId === optionId);
    const files = materialList(quote.offeredProduct, source.files);
    const blocked = common
      ? 'common'
      : issue
        ? 'issue'
        : files.some((f) => f.decision === 'PENDING')
          ? 'files'
          : null;
    const stamp = digest([
      source.id,
      buildAnonymizedSupplierSummary(quote.warehouseSupplier),
      quote.warehouseSupplier.identityReviewRequired,
      request,
      [...files].sort((a, b) => a.id.localeCompare(b.id)),
    ]);
    const token = digest([stamp, previous?.id, issue?.id, common?.id]);
    const parsed = stored.safeParse(previous?.fields);
    const approved =
      !blocked &&
      parsed.success &&
      parsed.data.stamp === stamp &&
      previous?.approvedById &&
      required.every((item) =>
        previous.checks.some(
          (c) => c.item === item && c.confirmed && c.actorId === previous.approvedById,
        ),
      )
        ? parsed.data.option
        : null;
    return {
      published: !!source.option?.revisions.length,
      updatedAfterPublication:
        !!source.option?.revisions.length && source.option.revisions[0]?.quoteId !== quote.id,
      companyReviewed: parsed.success && parsed.data.companyReviewed === true,
      source,
      position,
      optionId,
      previous,
      files,
      stamp,
      view: { token, blocked, approved },
    };
  };
}
export async function checkApproval(
  db: Db,
  quote: Quote,
  option: ApprovalInput['option'],
  read: Awaited<ReturnType<typeof approvalReader>>,
  input?: ApprovalInput,
) {
  const context = read(quote);
  if (!context || context.published || context.position < 0) staleWrite();
  const { files, view } = context;
  const ids = option.mediaFileIds ?? [];
  const allowed = files.filter((f) => f.decision === 'SHARED').map((f) => f.id);
  if (
    ids.length !== allowed.length ||
    new Set(ids).size !== ids.length ||
    ids.some(
      (id) =>
        !allowed.includes(id) ||
        !context.source.files.some(
          (row) => row.fileId === id && safePublishedFile(row.file, row.grants[0]),
        ),
    ) ||
    (await hasWarehouseEvidence(db, ids))
  )
    throw new UnprocessableEntityException('Danh sách tài liệu đã thay đổi.');
  if (view.blocked)
    throw new ConflictException({
      code: 'APPROVAL_BLOCKED',
      message: 'Cần xử lý tệp hoặc yêu cầu bổ sung trước khi duyệt.',
    });
  if (input ? view.token !== input.token : !isDeepStrictEqual(view.approved, option)) staleWrite();
  return context;
}
export async function saveApproval(
  db: Db,
  requestId: string,
  actorId: string,
  quote: Quote,
  input: ApprovalInput,
  unit: Prisma.Decimal,
  companyReviewed: boolean,
) {
  const { source, optionId, previous, stamp } = await checkApproval(
    db,
    quote,
    input.option,
    await approvalReader(db, requestId),
    input,
  );
  const { option } = input;
  const now = new Date();
  return db.sourcingRevision.create({
    data: {
      requestId,
      optionId,
      streamKey: optionId,
      kind: 'SALES_DRAFT',
      sourceId: source.id,
      taskId: source.taskId,
      quoteId: quote.id,
      version: (previous?.version ?? 0) + 1,
      previousVersion: previous?.version,
      authorId: actorId,
      approvedById: actorId,
      approvedAt: now,
      priceCny: new Prisma.Decimal(option.priceCny),
      exchangeRateVnd: new Prisma.Decimal(option.exchangeRate),
      unitPriceVnd: unit,
      fields: { stamp, option, companyReviewed },
      checks: {
        create: required.map((item) => ({ item, actorId, confirmed: true, checkedAt: now })),
      },
    },
    select: { id: true, version: true },
  });
}
