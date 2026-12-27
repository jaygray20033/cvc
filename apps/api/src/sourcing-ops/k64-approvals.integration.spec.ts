import {
  createSourcingFixture,
  describeSourcingDb,
  reviewedTerms,
} from './sourcing-integration-fixture';
import { approvalSchema } from './vn-intake.dto';

const option = (quoteId: string) => ({
  quoteId,
  priceCny: '15',
  exchangeRate: '3500',
  terms: reviewedTerms,
  notes: '',
  specs: [],
});
const checks = { company: true, product: true, pricing: true, security: true };
it('requires each of the four individual confirmations', () => {
  for (const key of Object.keys(checks))
    expect(
      approvalSchema.safeParse({
        token: 'a'.repeat(64),
        option: option('q'),
        checks: { ...checks, [key]: false },
      }).success,
    ).toBe(false);
});
describeSourcingDb('K6.4 supplier approvals', () => {
  it('blocks the entire request for a common issue', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.quote('12');
      const path = f.vnPath(id);
      const question = await f.prisma.sourcingMessage.create({
        data: {
          requestId: id,
          recordedById: f.cn.id,
          occurredAt: new Date(),
          speaker: 'CN',
          body: 'IP65?',
        },
      });
      await f.prisma.sourcingIssue.create({
        data: { requestId: id, questionId: question.id, field: 'specs' },
      });
      const [row] = (
        await f.api
          .get(path + '/proposal-candidates')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      expect(row.approval.blocked).toBe('common');
      await f.api
        .post(path + '/proposal-approvals')
        .set(f.vn.auth)
        .send({ token: row.approval.token, option: option(row.id), checks })
        .expect(409);
    } finally {
      await f.close();
    }
  });
  it('isolates suppliers, locks pending documents and issues and never notifies the buyer on approval', async () => {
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
        approval: { token: string; approved: unknown; blocked: string | null };
        handoffRevision: { id: string; taskId: string };
      };
      const read = async (): Promise<Row[]> =>
        (
          await f.api
            .get(path + '/proposal-candidates')
            .set(f.vn.auth)
            .expect(200)
        ).body;
      const [a, b] = await read();
      const current = async (row: Row) => (await read()).find((r) => r.id === row.id)!;
      const approve = (row: Row, user = f.vn) =>
        f.api
          .post(path + '/proposal-approvals')
          .set(user.auth)
          .send({ token: row.approval.token, option: option(row.id), checks });
      const publish = (priceCny = '15') =>
        f.api
          .post(path + '/proposals')
          .set(f.vn.auth)
          .send({ reviewed: true, options: [{ ...option(b.id), priceCny }] });
      expect(a.approval.blocked).toBe('files');
      await approve(a).expect(409);
      const mark = (row: Row, sequence = 0, decision = 'INTERNAL') =>
        f.api
          .post(path + '/quotes/' + row.id + '/materials/' + f.product.files[0].id + '/review')
          .set(f.vn.auth)
          .send({ decision, sequence })
          .expect(200);
      await mark(a);
      await mark(b);
      await approve(a).expect(409);
      await publish().expect(409);
      await f.api
        .post('/api/v1/staff/sourcing-thread/' + a.handoffRevision.taskId + '/handoff')
        .set(f.vn.auth)
        .send({
          action: 'request',
          field: 'warrantyTerms',
          reason: 'Xác nhận bảo hành',
          revisionId: a.handoffRevision.id,
        })
        .expect(201);
      const pending = await current(a);
      expect(pending.approval.blocked).toBe('issue');
      await approve(pending).expect(409);
      const ready = await current(b);
      await approve(ready, await f.user('sales', 'VN_INTAKE')).expect(403);
      const results = await Promise.all([approve(ready), approve(ready)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const reviewed = await current(b);
      expect(reviewed.approval.approved).toEqual(option(b.id));
      const stored = await f.prisma.sourcingRevision.findFirstOrThrow({
        where: { requestId: id, kind: 'SALES_DRAFT' },
        include: { checks: true },
      });
      expect(stored.checks).toHaveLength(4);
      expect(stored.sourceId).toBe(b.handoffRevision.id);
      expect(
        await f.prisma.notification.count({
          where: { userId: f.buyer.id, event: 'sourcing.proposals_published' },
        }),
      ).toBe(0);
      expect(
        (
          await f.api
            .get('/api/v1/sourcing-requests/' + id + '/proposals')
            .set(f.buyer.auth)
            .expect(200)
        ).body,
      ).toEqual([]);
      await publish('16').expect(409);
      await mark(b, 1, 'PENDING');
      expect((await current(b)).approval.approved).toBeNull();
      await publish().expect(409);
      await mark(b, 2);
      await publish().expect(409);
      await approve(await current(b)).expect(201);
      const data = { reviewed: true, options: [option(b.id)] };
      const preview = await f.api
        .post(path + '/proposal-preview')
        .set(f.vn.auth)
        .send(data)
        .expect(200);
      await f.api
        .post(path + '/proposals')
        .set(f.vn.auth)
        .send({ ...data, previewVersion: preview.body.previewVersion })
        .expect(201);
    } finally {
      await f.close();
    }
  });
});
