import {
  CN_PRODUCT_GROUPS,
  CN_RECHECK,
  CN_REVISION_FIELDS,
  CN_VERIFICATIONS,
  type CnRevisionInfo,
} from '@cvc/shared';
import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

import { checkProductFiles, hasWarehouseEvidence,offeredSchema } from './cn-product';
import { cnSupplierOptionSubmissionSchema } from './cn-sourcing.dto';
import { bindBatchFiles } from './rfq-file-review';
import { staleWrite } from './sourcing-write';

const field = z.enum(CN_REVISION_FIELDS);
const base = {
  revisionId: z.string().min(1).max(40),
  field,
  reason: z.string().trim().min(2).max(1000),
};
export const revisionAction = z
  .discriminatedUnion('action', [
    z.object({ ...base, action: z.literal('request') }).strict(),
    z
      .object({
        ...base,
        action: z.literal('confirm'),
        issueId: z.string().min(1).max(40).optional(),
        value: z.string().trim().min(1).max(2000),
        checked: z.array(z.enum(CN_VERIFICATIONS)).min(1).max(2),
        confirmed: z.literal(true),
        file: z
          .object({
            id: z.string().cuid(),
            group: z.enum(CN_PRODUCT_GROUPS),
            name: z.string().trim().min(1).max(255),
            replaceId: z.string().cuid().optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
  ])
  .refine(
    (input) =>
      input.action === 'request' ||
      (input.field === 'productFiles'
        ? !!input.file && input.value === input.file.id
        : !input.file),
  );
export type RevisionAction = z.infer<typeof revisionAction>;
export const currentQuote: Prisma.WarehouseQuoteHistoryWhereInput = {
  flowRevisions: { none: { kind: 'CN_HANDOFF', successors: { some: {} } } },
};
export const revisionSelect = Prisma.validator<Prisma.SourcingRevisionSelect>()({
  id: true,
  version: true,
  optionId: true,
  taskId: true,
  option: {
    select: {
      issues: {
        where: { OR: [{ replyId: null }, { correctedInId: null }] },
        select: { id: true, field: true, question: { select: { body: true } } },
      },
      revisions: {
        where: { kind: 'CN_HANDOFF', version: { gt: 1 } },
        orderBy: { version: 'desc' },
        select: {
          version: true,
          fields: true,
          reason: true,
          quote: { select: { unitPriceCny: true } },
          corrections: { select: { question: { select: { body: true } } } },
        },
      },
    },
  },
});
const change = z.object({
  field,
  before: z.string(),
  after: z.string(),
  fileId: z.string().optional(),
});
export function revisionInfo(
  row?: Prisma.SourcingRevisionGetPayload<{ select: typeof revisionSelect }>,
): CnRevisionInfo | null {
  if (!row?.option || !row.taskId || !row.optionId) return null;
  const issue = row.option.issues[0];
  return {
    optionId: row.optionId,
    id: row.id,
    version: row.version,
    taskId: row.taskId,
    pending: issue
      ? { id: issue.id, field: field.parse(issue.field), reason: issue.question.body }
      : null,
    history: row.option.revisions.map((r) => ({
      ...z.object({ change }).parse(r.fields).change,
      version: r.version,
      reason: r.reason ?? '',
      question: r.corrections[0]?.question.body ?? null,
      unitPriceCny: r.quote!.unitPriceCny.toString(),
    })),
  };
}

export async function updateHandoff(
  tx: Prisma.TransactionClient,
  requestId: string,
  taskId: string,
  actorId: string,
  teamCode: string,
  input: RevisionAction,
) {
  const flow = await tx.sourcingLifecycle.update({
    where: { requestId },
    data: { revision: { increment: 1 } },
  });
  if (flow.selectedRevisionId) staleWrite();
  const prior = await tx.sourcingRevision.findFirst({
    where: {
      requestId,
      taskId,
      id: input.revisionId,
      kind: 'CN_HANDOFF',
      successors: { none: {} },
    },
    include: { quote: true },
  });
  if (!prior?.optionId || !prior.quote || !prior.sourceId) staleWrite();
  const { optionId, quote } = prior;
  const open = await tx.sourcingIssue.findMany({
    where: { requestId, optionId, OR: [{ replyId: null }, { correctedInId: null }] },
  });
  const issue = open[0];
  const now = new Date();
  const message = {
    requestId,
    threadTask: taskId,
    recordedById: actorId,
    body: input.reason,
    occurredAt: now,
    internal: true,
  };
  if (input.action === 'request') {
    if (issue) staleWrite();
    const question = await tx.sourcingMessage.create({
      data: { ...message, speaker: 'VN', threadTeam: 'VN' },
    });
    await tx.sourcingIssue.create({
      data: { requestId, optionId, field: input.field, questionId: question.id },
    });
    return { messageId: question.id, optionId };
  }
  if (issue?.id !== input.issueId || (issue && issue.field !== input.field) || open.length > 1)
    staleWrite();
  if (
    await tx.sourcingIssue.count({
      where: { requestId, optionId: null, OR: [{ replyId: null }, { correctedInId: null }] },
    })
  )
    staleWrite();
  if (
    !CN_RECHECK[input.field].every((k) => input.checked.includes(k)) ||
    input.checked.length !== CN_RECHECK[input.field].length
  )
    throw new UnprocessableEntityException();
  const fields = z.record(z.unknown()).parse(prior.fields);
  const key = input.field;
  const numeric = ['leadTimeDays', 'quantity', 'moq'].includes(key);
  if (numeric && !/^[1-9]\d*$/.test(input.value)) throw new UnprocessableEntityException();
  const value = numeric ? Number(input.value) : input.value;

  let offeredProduct = quote.offeredProduct ?? undefined;
  let patch: Prisma.InputJsonObject = { [key]: value };
  let before = String(fields[key] ?? '');
  let after = input.value;
  if (input.file) {
    const { replaceId, ...file } = input.file;
    const parsedProduct = offeredSchema.safeParse(fields.product);
    if (!parsedProduct.success) throw new UnprocessableEntityException();
    const product = parsedProduct.data;
    const old = product.files.find((f) => f.id === replaceId);
    if (
      (replaceId && !old) ||
      product.files.some((f) => f.id === file.id) ||
      (await hasWarehouseEvidence(tx, [file.id]))
    )
      throw new UnprocessableEntityException();
    await checkProductFiles(tx, actorId, [
      { product: { ...product, files: [file] }, quoteAttachmentFileIds: [] },
    ]);
    const files = old
      ? product.files.map((f) => (f.id === replaceId ? file : f))
      : [...product.files, file];
    patch = { product: { ...product, files } };
    if (!offeredProduct || typeof offeredProduct !== 'object' || Array.isArray(offeredProduct))
      staleWrite();
    offeredProduct = { ...offeredProduct, files };
    before = old?.name ?? '';
    after = file.name;
  }
  const parsed = cnSupplierOptionSubmissionSchema.safeParse({ ...fields, ...patch });
  if (!parsed.success) throw new UnprocessableEntityException(parsed.error.issues);
  const opt = parsed.data;

  if (
    (!input.file && before === input.value) ||
    (key === 'unitPriceCny' && quote.unitPriceCny.equals(opt.unitPriceCny))
  )
    throw new UnprocessableEntityException();
  const saved = await tx.warehouseQuoteHistory.create({
    data: {
      warehouseSupplierId: quote.warehouseSupplierId,
      warehouseProductId: quote.warehouseProductId,
      rfqId: requestId,
      cnTaskId: taskId,
      supplierModel: quote.supplierModel,
      quotedByUserId: actorId,
      quotedAt: now,
      currency: quote.currency,
      exchangeRateVnd: quote.exchangeRateVnd,
      discoverySnapshot: quote.discoverySnapshot ?? undefined,
      offeredProduct,
      companyFiles: quote.companyFiles ?? undefined,
      quantity: opt.quantity,
      unit: opt.unit,
      unitPriceCny: new Prisma.Decimal(opt.unitPriceCny),
      validUntil: new Date(opt.validUntil),
      tieredPrices: quote.tieredPrices ?? undefined,
      moq: opt.moq,
      incoterms: opt.incoterms,
      taxIncluded: opt.taxIncluded,
      leadTimeDays: opt.leadTimeDays,
      deliveryPlace: opt.deliveryPlace,
      preliminaryPayment: opt.preliminaryPayment,
      fulfillment: opt.fulfillment,
      manualReview: opt.manualReview,
      warrantyTerms: opt.warrantyTerms ?? null,
      specMatchStatus: opt.specMatchStatus,
      specDiffNotes: opt.specDiffNotes ?? null,
      quoteAttachmentFileIds: quote.quoteAttachmentFileIds ?? undefined,
      sourceChannel: quote.sourceChannel,
      sourceNote: quote.sourceNote,
    },
  });
  const revision = await tx.sourcingRevision.create({
    data: {
      requestId,
      taskId,
      optionId,
      streamKey: optionId,
      kind: 'CN_HANDOFF',
      quoteId: saved.id,
      sourceId: prior.sourceId,
      authorId: actorId,
      approvedAt: now,
      approvedById: actorId,
      version: prior.version + 1,
      previousVersion: prior.version,
      reason: input.reason,
      fields: {
        ...(prior.fields as Prisma.JsonObject),
        ...patch,
        change: { field: key, before, after, ...(input.file ? { fileId: input.file.id } : {}) },
      },
    },
  });
  const revisionId = revision.id;
  await tx.sourcingRevisionCheck.createMany({
    data: input.checked.map((item) => ({ requestId, revisionId, item, actorId, confirmed: true })),
  });
  await bindBatchFiles(
    tx,
    requestId,
    revisionId,
    prior.sourceId,
    'VN',
    actorId,
    opt.quoteAttachmentFileIds,
    false,
  );
  const batch = await tx.sourcingBatch.create({
    data: {
      requestId,
      target: 'VN',
      revision: flow.revision,
      createdById: actorId,
      confirmedById: actorId,
      confirmedAt: now,
    },
  });
  await tx.sourcingBatchMember.create({
    data: { requestId, batchId: batch.id, revisionId, position: 0 },
  });
  const reply = await tx.sourcingMessage.create({
    data: { ...message, speaker: 'CN', threadTeam: teamCode, replyToId: issue?.questionId },
  });
  if (issue)
    await tx.sourcingIssue.update({
      where: { requestId_id: { requestId, id: issue.id }, replyId: null, correctedInId: null },
      data: { replyId: reply.id, correctedInId: revisionId },
    });
  return { messageId: reply.id, optionId };
}
