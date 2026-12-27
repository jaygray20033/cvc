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

import { carryMaterialReviews } from './buyer-materials';
import { checkProductFiles, hasWarehouseEvidence, offeredSchema } from './cn-product';
import { cnSupplierOptionSubmissionSchema, tieredCnyPriceItemSchema } from './cn-sourcing.dto';
import { bindBatchFiles } from './rfq-file-review';
import { staleWrite } from './sourcing-write';

const field = z.enum(CN_REVISION_FIELDS);
const base = {
  revisionId: z.string().min(1).max(40),
  field,
  reason: z.string().trim().min(2).max(1000),
};
const extraSpec = z.object({
  name: z.string().trim().min(1).max(120),
  value: z.string().trim().min(1).max(1000),
});
const editRow = z
  .object({
    field,
    value: z.string().trim().min(1).max(2000),
    specName: extraSpec.shape.name.optional(),
    specIndex: z.number().int().min(0).max(49).optional(),
    removeId: z.string().cuid().optional(),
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
  .strict();
function validRow(row: z.infer<typeof editRow>) {
  const { field, file, removeId, specName, specIndex, value } = row;
  if (field === 'productFiles')
    return (
      !specName &&
      specIndex === undefined &&
      !!file !== !!removeId &&
      value === (file?.id ?? removeId)
    );
  if (file || removeId) return false;
  return field === 'productSpec'
    ? value.length <= 1000 && !!specName !== (specIndex !== undefined)
    : !specName && specIndex === undefined;
}
export const revisionAction = z
  .discriminatedUnion('action', [
    z.object({ ...base, action: z.literal('request') }).strict(),
    editRow.extend({
      ...base,
      action: z.literal('confirm'),
      issueId: z.string().min(1).max(40).optional(),
      checked: z.array(z.enum(CN_VERIFICATIONS)).min(1).max(CN_VERIFICATIONS.length),
      confirmed: z.literal(true),
      additional: z.array(editRow).max(89).optional(),
    }),
  ])
  .refine(
    (input) =>
      input.action === 'request' || (validRow(input) && (input.additional ?? []).every(validRow)),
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
  replacedId: z.string().optional(),
  label: z.string().optional(),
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
    extraSpecs: z
      .object({ extraSpecs: z.array(extraSpec).optional() })
      .safeParse(row.option.revisions[0]?.fields).data?.extraSpecs,
    history: row.option.revisions.map((r) => ({
      ...z.object({ change }).parse(r.fields).change,
      changes: z.object({ changes: z.array(change).optional() }).parse(r.fields).changes,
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
  const edits = [input, ...(input.additional ?? [])];
  const required = new Set(edits.flatMap((row) => CN_RECHECK[row.field]));
  if (
    required.size !== input.checked.length ||
    [...required].some((k) => !input.checked.includes(k))
  )
    throw new UnprocessableEntityException();
  const fields = z.record(z.unknown()).parse(prior.fields);
  const product = offeredSchema.safeParse(fields.product).data;
  const originalFiles = product?.files.slice() ?? [];
  const extras = z.array(extraSpec).parse(fields.extraSpecs ?? []);
  const changes: z.infer<typeof change>[] = [];
  const touched = new Set<string>();
  const patch: Record<string, Prisma.InputJsonValue> = {};
  const fresh: NonNullable<typeof product>['files'] = [];
  function touch(id: string) {
    if (touched.has(id)) throw new UnprocessableEntityException();
    touched.add(id);
  }
  for (const row of edits) {
    const { field: key, value, file, removeId, specName, specIndex } = row;
    if (key === 'productFiles') {
      if (!product) throw new UnprocessableEntityException();
      const target = removeId ?? file?.replaceId;
      const old = originalFiles.find((f) => f.id === target);
      if (target && !old) throw new UnprocessableEntityException();
      if (old) touch('old:' + old.id);
      if (file) {
        if (originalFiles.some((f) => f.id === file.id)) throw new UnprocessableEntityException();
        touch('new:' + file.id);
        const next = { id: file.id, group: file.group, name: file.name };
        fresh.push(next);
        if (old) product.files = product.files.map((f) => (f.id === target ? next : f));
        else product.files.push(next);
      } else product.files = product.files.filter((f) => f.id !== target);
      changes.push({
        field: key,
        before: old?.name ?? '',
        after: file?.name ?? '',
        fileId: value,
        ...(file && old ? { replacedId: old.id } : {}),
      });
      continue;
    }
    if (key === 'productSpec') {
      if (!product) throw new UnprocessableEntityException();
      if (specIndex !== undefined) {
        touch('row:' + specIndex);
        const before = product.values[specIndex];
        if (before === undefined || before === value) throw new UnprocessableEntityException();
        product.values[specIndex] = value;
        changes.push({ field: key, label: '#' + (specIndex + 1), before, after: value });
      } else if (specName) {
        const norm = (v: string) => v.normalize('NFKC').toLowerCase();
        touch('spec:' + norm(specName));
        const existing = extras.find((s) => norm(s.name) === norm(specName));
        if (existing?.value === value) throw new UnprocessableEntityException();
        changes.push({ field: key, label: specName, before: existing?.value ?? '', after: value });
        if (existing) existing.value = value;
        else extras.push({ name: specName, value });
        if (extras.length > 50) throw new UnprocessableEntityException();
        patch.extraSpecs = extras;
      }
      continue;
    }
    touch(key);
    const numeric = ['leadTimeDays', 'quantity', 'moq'].includes(key);
    if (numeric && !/^[1-9]\d*$/.test(value)) throw new UnprocessableEntityException();
    const before = String(fields[key] ?? '');
    if (before === value) throw new UnprocessableEntityException();
    patch[key] = numeric ? Number(value) : value;
    changes.push({ field: key, before, after: value });
  }
  let offeredProduct = quote.offeredProduct ?? undefined;
  if (product && edits.some((r) => r.field === 'productFiles' || r.field === 'productSpec')) {
    if (!offeredProduct || typeof offeredProduct !== 'object' || Array.isArray(offeredProduct))
      staleWrite();
    patch.product = product;
    offeredProduct = { ...offeredProduct, ...product };
  }
  if (fresh.length && product) {
    if (
      await hasWarehouseEvidence(
        tx,
        fresh.map((f) => f.id),
      )
    )
      throw new UnprocessableEntityException();
    await checkProductFiles(tx, actorId, [
      {
        product: { ...product, files: fresh },
        quoteAttachmentFileIds: z.array(z.string()).parse(quote.quoteAttachmentFileIds ?? []),
      },
    ]);
  }
  if (touched.has('unitPriceCny') && Array.isArray(fields.tieredPrices)) {
    const qty = Number(patch.quantity ?? quote.quantity);
    patch.tieredPrices = z
      .array(tieredCnyPriceItemSchema)
      .parse(fields.tieredPrices)
      .map((t) =>
        t.minQty <= qty && (t.maxQty == null || qty <= t.maxQty)
          ? { ...t, unitPriceCny: String(patch.unitPriceCny) }
          : t,
      );
  }
  const parsed = cnSupplierOptionSubmissionSchema.safeParse({ ...fields, ...patch });
  if (!parsed.success) throw new UnprocessableEntityException(parsed.error.issues);
  const opt = parsed.data;
  if (touched.has('unitPriceCny') && quote.unitPriceCny.equals(opt.unitPriceCny))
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
      tieredPrices: patch.tieredPrices ?? quote.tieredPrices ?? undefined,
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
        change: changes[0],
        changes,
      },
    },
  });
  const revisionId = revision.id;
  await carryMaterialReviews(
    tx,
    requestId,
    optionId,
    prior.id,
    revisionId,
    originalFiles.map((f) => f.id),
    opt.product?.files.map((f) => f.id) ?? [],
  );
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
