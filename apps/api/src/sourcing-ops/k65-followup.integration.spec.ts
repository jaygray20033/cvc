import { revisionAction } from './cn-revision';
import {
  createSourcingFixture,
  describeSourcingDb,
  reviewedTerms,
} from './sourcing-integration-fixture';

const request = {
  action: 'request',
  field: 'productFiles',
  reason: 'Bổ sung ảnh sản phẩm',
  revisionId: 'r',
};
it('requires a named field and a nonblank reason for this handoff', () => {
  for (const patch of [
    { reason: '  ' },
    { field: '' },
    { revisionId: '' },
    { field: 'quoteAttachmentFileIds' },
  ])
    expect(revisionAction.safeParse({ ...request, ...patch }).success).toBe(false);
});
describeSourcingDb('K6.5 follow-up', () => {
  it('links two rounds to the exact option and makes VN review the new file before approval', async () => {
    const f = await createSourcingFixture();
    try {
      const { id, taskPath } = await f.prepareQuote();
      await f.api
        .post(taskPath + '/submit-results')
        .set(f.cn.auth)
        .send({
          expectedVersion: f.versions.get(taskPath),
          sourcingChannelsUsed: ['1688'],
          options: [0, 1].map((n) => ({
            ...f.company(n),
            legalNameZh: f.supplierName + n,
            product: f.product,
            ...f.pricing,
            quantity: 200,
            unitPriceCny: '4.50',
            sourceChannel: '1688',
          })),
        })
        .expect(200);
      const path = f.vnPath(id);
      type Row = {
        id: string;
        handoffRevision: {
          id: string;
          optionId: string;
          taskId: string;
          pending: { id: string; reason: string };
          version: number;
        };
        approval: { blocked: string | null; approved: unknown; token: string };
        reviewFiles: { id: string; decision: string }[];
      };
      const read = async (): Promise<Row[]> =>
        (
          await f.api
            .get(path + '/proposal-candidates')
            .set(f.vn.auth)
            .expect(200)
        ).body;
      const [a, b] = await read();
      const item = (quoteId: string) => ({
        quoteId,
        priceCny: '15',
        exchangeRate: '3500',
        terms: reviewedTerms,
        notes: '',
        specs: [],
      });
      await f.approve(id, { options: [item(a.id), item(b.id)] });
      const [first, other] = await read();
      const current = async () => {
        const rows = await read();
        expect(rows).toContainEqual(other);
        return rows.find((r) => r.handoffRevision.optionId === first.handoffRevision.optionId)!;
      };
      const url = '/api/v1/staff/sourcing-thread/' + first.handoffRevision.taskId + '/handoff';
      const post = (data: object, user = f.vn) => f.api.post(url).set(user.auth).send(data);
      const ask = { ...request, revisionId: first.handoffRevision.id };
      await post(ask, await f.user('sales', 'VN_INTAKE')).expect(403);
      await post({ ...ask, reason: ' ' }).expect(400);
      await post(ask).expect(201);
      const waiting = await current();
      expect(waiting.approval).toMatchObject({ blocked: 'issue', approved: null });
      expect(waiting.handoffRevision.pending).toMatchObject({
        reason: ask.reason,
        field: 'productFiles',
      });
      const original = f.product.files[0].id;
      const file = { ...(await f.photo()), name: 'new-photo.png', replaceId: original };
      const reply = {
        action: 'confirm',
        revisionId: first.handoffRevision.id,
        field: 'productFiles',
        issueId: waiting.handoffRevision.pending.id,
        value: file.id,
        file,
        checked: ['specs'],
        confirmed: true,
        reason: 'Ảnh mới từ nhà máy',
      };
      const foreign = await f.photo(f.vn.id);
      await post({ ...reply, file: foreign, value: foreign.id }, f.cn).expect(422);
      await post({ ...reply, file: { ...file, replaceId: foreign.id } }, f.cn).expect(422);
      await post({ ...reply, checked: ['terms'] }, f.cn).expect(422);
      await post(reply, f.cn).expect(201);
      await post(reply, f.cn).expect(409);
      const changed = await current();
      expect(changed.approval).toMatchObject({ blocked: 'files', approved: null });
      expect(changed.reviewFiles).toEqual([
        expect.objectContaining({ id: file.id, decision: 'PENDING' }),
      ]);
      expect(changed.handoffRevision).toMatchObject({
        version: 2,
        pending: null,
        history: [
          {
            field: 'productFiles',
            before: 'lamp.png',
            after: file.name,
            question: ask.reason,
            reason: reply.reason,
            fileId: file.id,
          },
        ],
      });
      await f.api
        .get(path + '/quotes/' + changed.id + '/materials/' + original + '/download')
        .set(f.vn.auth)
        .expect(404);
      await f.api
        .get(path + '/quotes/' + changed.id + '/materials/' + file.id + '/download')
        .set(f.vn.auth)
        .expect(200);
      const again = {
        ...ask,
        revisionId: changed.handoffRevision.id,
        field: 'warrantyTerms',
        reason: 'Xác minh thời hạn bảo hành',
      };
      await post(again).expect(201);
      const pending = (await current()).handoffRevision.pending;
      const second = {
        ...again,
        action: 'confirm',
        issueId: pending.id,
        reason: 'Đã xác minh',
        checked: ['terms'],
        value: '30 tháng',
        confirmed: true,
      };
      await post({ ...second, issueId: reply.issueId }, f.cn).expect(409);
      await post(second, f.cn).expect(201);
      const final = await current();
      expect(final.handoffRevision).toMatchObject({
        version: 3,
        pending: null,
        history: [
          { question: again.reason, reason: second.reason },
          { question: ask.reason, reason: reply.reason },
        ],
      });
      expect(final.approval.blocked).toBe('files');
      await f.approve(id, { options: [item(final.id)] });
      expect((await current()).approval.approved).toEqual(item(final.id));
      expect(
        (
          await f.api
            .get('/api/v1/sourcing-requests/' + id + '/proposals')
            .set(f.buyer.auth)
            .expect(200)
        ).body,
      ).toEqual([]);
      const issues = await f.prisma.sourcingIssue.findMany({
        where: { requestId: id },
        include: { reply: true },
      });
      expect(issues).toHaveLength(2);
      for (const issue of issues) {
        expect(issue.reply?.replyToId).toBe(issue.questionId);
        expect(issue.correctedInId).toBeTruthy();
      }
    } finally {
      await f.close();
    }
  });
});
