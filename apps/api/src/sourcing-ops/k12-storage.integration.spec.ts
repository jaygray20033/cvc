import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient } from '@prisma/client';

const suite = process.env.RUN_K12_DB === '1' ? describe : describe.skip;
type Tx = Prisma.TransactionClient;

suite('K1.2 scoped sourcing storage', () => {
  const db = new PrismaClient();
  beforeAll(() => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    expect(process.env.NODE_ENV).toBe('development');
    expect(url.hostname + url.pathname).toMatch(
      /^(mysql\/cvc_j22|cvc-k12-fresh\/cvc_k12|k91-db\/k91)$/,
    );
  });
  afterAll(async () => db.$disconnect());

  async function fixture(tx: Tx) {
    const key = randomUUID().slice(0, 16);
    const user = await tx.user.create({
      data: { status: 'DISABLED', email: 'k12-' + key + '@example.invalid' },
    });
    const request = await tx.sourcingRequest.create({
      data: {
        buyerId: user.id,
        title: 'K12 ' + key,
        requestNo: 'K12-' + key,
        lifecycle: { create: {} },
      },
    });
    const requestId = request.id;
    const sheet = await tx.sourcingIntakeSheet.create({
      data: { requestId, slaDueAt: new Date(Date.now() + 172800000) },
    });
    const task = await tx.cnSourcingTask.create({
      data: { requestId, intakeSheetId: sheet.id, teamCode: 'CN01' },
    });
    const original = await tx.sourcingRevision.create({
      data: {
        requestId,
        kind: 'ORIGINAL',
        streamKey: 'REQUEST',
        version: 1,
        authorId: user.id,
        fields: { name: 'LED' },
      },
    });
    return { requestId, actorId: user.id, taskId: task.id, original };
  }

  // All inserts and negative probes use disposable rows and always roll back.
  async function run(check: (tx: Tx, f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
    const rollback = new Error('end of K1.2 fixture');
    try {
      await db.$transaction(
        async (tx) => {
          await check(tx, await fixture(tx));
          throw rollback;
        },
        { timeout: 30000 },
      );
    } catch (error) {
      if (error !== rollback) throw error;
    }
  }

  it('links the dispatched sheet, task, supplier, product, quote and buyer batch', async () => {
    await run(async (tx, { requestId, actorId, taskId, original }) => {
      const supplier = await tx.warehouseSupplier.create({
        data: { legalNameZh: 'QA ' + requestId },
      });
      const product = await tx.warehouseProductSpec.create({
        data: { nameVi: 'Đèn', canonicalSpecs: { power: '10W' } },
      });
      const quote = await tx.warehouseQuoteHistory.create({
        data: {
          warehouseSupplierId: supplier.id,
          warehouseProductId: product.id,
          rfqId: requestId,
          cnTaskId: taskId,
          quantity: 10000,
          unitPriceCny: '4.50',
        },
      });
      const proposal = await tx.sourcingOptionProposal.create({
        data: {
          requestId,
          quoteHistoryId: quote.id,
          warehouseSupplierId: supplier.id,
          optionCode: '01',
          optionLabel: 'QA',
          displayUnitPriceCny: '5',
          exchangeRateUsed: '3980',
          displayUnitPriceVnd: '19900',
          anonymizedSupplierSummary: {},
        },
      });
      const option = await tx.sourcingFlowOption.create({
        data: { requestId, taskId, modelCode: 'LED-10' },
      });
      const base = { requestId, authorId: actorId, version: 1, fields: { power: '10 W' } };
      const dispatch = await tx.sourcingRevision.create({
        data: { ...base, kind: 'VN_DISPATCH', taskId, streamKey: 'REQUEST', sourceId: original.id },
      });
      const scope = { ...base, optionId: option.id, streamKey: option.id, quoteId: quote.id };
      const handoff = await tx.sourcingRevision.create({
        data: { ...scope, kind: 'CN_HANDOFF', sourceId: dispatch.id, taskId },
      });
      const sent = await tx.sourcingRevision.create({
        data: {
          ...scope,
          kind: 'PUBLICATION',
          sourceId: handoff.id,
          approvedAt: new Date(),
          approvedById: actorId,
          proposalId: proposal.id,
          priceCny: '5',
          exchangeRateVnd: '3980',
          unitPriceVnd: '19900',
        },
      });
      await tx.sourcingRevisionCheck.create({
        data: { requestId, actorId, revisionId: sent.id, item: 'TERMS', confirmed: true },
      });
      const batch = await tx.sourcingBatch.create({
        data: {
          requestId,
          target: 'BUYER',
          createdById: actorId,
          revision: 8,
          boardVersion: 1,
          confirmedById: actorId,
          confirmedAt: new Date(),
        },
      });
      const member = { requestId, batchId: batch.id, revisionId: sent.id, position: 1 };
      const row = await tx.sourcingBatchMember.create({
        data: member,
        include: {
          revision: {
            include: {
              quote: { include: { warehouseSupplier: true, warehouseProduct: true, cnTask: true } },
              checks: true,
              proposal: true,
              source: true,
            },
          },
        },
      });
      expect(row.revision.quote?.warehouseProduct.id).toBe(product.id);
      expect(row.revision.quote?.warehouseSupplier.id).toBe(supplier.id);
      expect(row.revision.quote?.cnTask?.id).toBe(taskId);
      expect(row.revision.proposal?.quoteHistoryId).toBe(quote.id);
      expect(row.revision.source?.id).toBe(handoff.id);
      expect(row.revision.checks[0].confirmed).toBe(true);
      expect(row.revision.unitPriceVnd?.toFixed(2)).toBe('19900.00');
      await expect(tx.sourcingBatchMember.create({ data: member })).rejects.toMatchObject({
        code: 'P2002',
      });
    });
  });

  it('preserves speaker, recorder, message file provenance and independent review histories', async () => {
    await run(async (tx, { requestId, actorId, original }) => {
      const msg = await tx.sourcingMessage.create({
        data: {
          requestId,
          speaker: 'BUYER',
          recordedById: actorId,
          channel: 'EMAIL',
          body: 'LED',
          occurredAt: new Date(),
        },
      });
      const file = await tx.fileObject.create({
        data: {
          ownerId: actorId,
          ownerType: 'user',
          bucket: 'private',
          s3Key: 'qa/' + requestId,
          declaredMime: 'image/png',
          sizeBytes: 300,
        },
      });
      await tx.sourcingMessageFile.create({
        data: { requestId, messageId: msg.id, fileId: file.id },
      });
      const link = { requestId, revisionId: original.id, fileId: file.id };
      const attachment = await tx.sourcingRevisionFile.create({
        data: { ...link, purpose: 'MEDIA', sourceMessageId: msg.id },
        include: { grants: true, source: { include: { message: true } } },
      });
      expect(attachment.grants).toHaveLength(0);
      expect(attachment.source?.message).toMatchObject({
        speaker: 'BUYER',
        recordedById: actorId,
        internal: true,
      });
      await tx.sourcingFileReview.createMany({
        data: [
          { ...link, actorId, target: 'CN', sequence: 1, decision: 'SHARED' },
          { ...link, actorId, target: 'CN', sequence: 2, decision: 'REVOKED' },
          { ...link, actorId, target: 'BUYER', sequence: 1, decision: 'INTERNAL' },
        ],
      });
      const decisions = await tx.sourcingFileReview.findMany({
        where: { ...link, target: 'CN' },
        orderBy: { sequence: 'asc' },
      });
      expect(decisions.map((d) => d.decision)).toEqual(['SHARED', 'REVOKED']);
      await expect(
        tx.sourcingRevisionFile.create({ data: { ...link, purpose: 'MEDIA' } }),
      ).rejects.toMatchObject({ code: 'P2002' });
    });
  });

  it('keeps reply and corrected revision separate and rejects cross-RFQ links', async () => {
    await run(async (tx, { requestId, actorId, original }) => {
      const other = await fixture(tx);
      const common = { requestId, recordedById: actorId, occurredAt: new Date() };
      const question = await tx.sourcingMessage.create({
        data: { ...common, speaker: 'CN', body: 'Which socket?' },
      });
      const answer = await tx.sourcingMessage.create({
        data: { ...common, speaker: 'VN', body: 'E27', replyToId: question.id },
      });
      const issue = await tx.sourcingIssue.create({
        data: { requestId, field: 'socket', questionId: question.id, replyId: answer.id },
      });
      expect(issue.correctedInId).toBeNull();
      const where = { requestId_id: { requestId, id: issue.id } };
      await expect(
        tx.sourcingIssue.update({ where, data: { correctedInId: other.original.id } }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        tx.sourcingFlowOption.create({ data: { requestId, taskId: other.taskId } }),
      ).rejects.toMatchObject({ code: 'P2003' });
      const sent = await tx.sourcingRevision.create({
        data: {
          requestId,
          authorId: actorId,
          kind: 'VN_DISPATCH',
          streamKey: 'REQUEST',
          sourceId: original.id,
          version: 1,
          fields: { socket: 'E27' },
        },
      });
      const done = await tx.sourcingIssue.update({ where, data: { correctedInId: sent.id } });
      expect(done).toMatchObject({ replyId: answer.id, correctedInId: sent.id });
    });
  });

  it('keeps version history immutable and disallows skipped or duplicate versions', async () => {
    await run(async (tx, { requestId, actorId, original }) => {
      const base = {
        requestId,
        authorId: actorId,
        kind: 'VN_DRAFT' as const,
        streamKey: 'REQUEST',
        sourceId: original.id,
      };
      const one = await tx.sourcingRevision.create({
        data: { ...base, version: 1, fields: { power: '5W' } },
      });
      const two = await tx.sourcingRevision.create({
        data: { ...base, version: 2, previousVersion: 1, fields: { power: '10W' } },
        include: { previous: true, checks: true },
      });
      expect(two.previous?.fields).toEqual({ power: '5W' });
      expect(two.checks).toHaveLength(0);
      await expect(
        tx.sourcingRevision.create({
          data: { ...base, version: 2, previousVersion: 1, fields: {} },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
      await expect(
        tx.sourcingRevision.create({
          data: { ...base, version: 4, previousVersion: 2, fields: {} },
        }),
      ).rejects.toThrow(/k12_chain/);
      await expect(
        tx.$executeRaw`UPDATE sourcing_revisions SET reason='changed' WHERE requestId=${requestId} AND id=${one.id}`,
      ).rejects.toThrow(/immutable/);
      await expect(
        tx.$executeRaw`DELETE FROM sourcing_revisions WHERE requestId=${requestId} AND id=${two.id}`,
      ).rejects.toThrow(/immutable/);
    });
  });
});
