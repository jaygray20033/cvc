import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K5.11 handoff revisions', () => {
  it('links a warranty reply, retains prices and publications, and serializes proactive revisions', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const option = (n: number) => ({
        ...f.company(n),
        legalNameZh: f.supplierName + n,
        product: f.product,
        ...f.pricing,
        warrantyTerms: '12 tháng',
        quantity: 200,
        unitPriceCny: '4.50',
        sourceChannel: '1688',
      });
      await f.api
        .post(taskPath + '/submit-results')
        .set(f.cn.auth)
        .send({
          expectedVersion: f.versions.get(taskPath),
          sourcingChannelsUsed: ['1688'],
          options: [option(0), option(1)],
        })
        .expect(200);
      const cn = async () =>
        (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task.submittedQuotes;
      const vn = async () =>
        (
          await f.api
            .get(f.vnPath(id) + '/proposal-candidates')
            .set(f.vn.auth)
            .expect(200)
        ).body;
      const [a, b] = await vn();
      const url = '/api/v1/staff/sourcing-thread/' + a.handoffRevision.taskId + '/handoff';
      const ask = {
        action: 'request',
        field: 'warrantyTerms',
        reason: 'Xác nhận lại thời hạn bảo hành',
        revisionId: a.handoffRevision.id,
      };
      const post = (body: object, who = f.cn) => f.api.post(url).set(who.auth).send(body);
      await post(ask).expect(403);
      await post(ask, f.vn).expect(201);
      const notice = await f.prisma.notification.findFirstOrThrow({
        where: { userId: f.cn.id, event: 'sourcing.thread_cn' },
      });
      expect(notice.data).toMatchObject({
        optionId: a.handoffRevision.optionId,
        taskId: a.handoffRevision.taskId,
      });
      await post(ask, f.vn).expect(409);
      const read = await cn();
      const pending = read.find((q: { id: string }) => q.id === a.id).handoffRevision.pending;
      expect(pending).toMatchObject({ field: ask.field, reason: ask.reason });
      expect(read.find((q: { id: string }) => q.id === b.id).handoffRevision.pending).toBeNull();
      const publish = (quoteId: string) =>
        f.api
          .post(f.vnPath(id) + '/proposals')
          .set(f.vn.auth)
          .send({
            reviewed: true,
            options: [
              {
                quoteId,
                priceCny: '15',
                exchangeRate: '3500',
                terms: reviewedTerms,
                notes: '',
                specs: [],
              },
            ],
          });
      await publish(a.id).expect(409);
      const fix = {
        ...ask,
        action: 'confirm',
        reason: 'Nhà máy xác nhận thời hạn mới',
        value: '30 tháng',
        issueId: pending.id,
        confirmed: true,
        checked: ['terms'],
      };
      await post(fix, await f.user('sales', 'CN_SOURCING')).expect(403);
      await post({ ...fix, field: 'deliveryPlace' }).expect(409);
      await post({ ...fix, revisionId: b.handoffRevision.id }).expect(409);
      await post({ ...fix, checked: ['price'] }).expect(422);
      await post({ ...fix, value: '12 tháng' }).expect(422);
      await post({ ...fix, reason: '' }).expect(400);
      await post({ ...fix, confirmed: false }).expect(400);
      const race = await Promise.all([post(fix), post(fix)]);
      expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
      const revised = await vn();
      expect(revised).toHaveLength(2);
      expect(revised).toContainEqual(b);
      const latest = revised.find((q: { id: string }) => q.id !== b.id);
      expect(latest.warrantyTerms).toBe('30 tháng');
      expect(latest.handoffRevision).toMatchObject({
        version: 2,
        pending: null,
        history: [
          { before: '12 tháng', after: '30 tháng', question: ask.reason, reason: fix.reason },
        ],
      });
      await publish(a.id).expect(422);
      const confirmed = await f.approve(id, {
        options: [
          {
            quoteId: latest.id,
            priceCny: '15',
            exchangeRate: '3500',
            terms: reviewedTerms,
            notes: '',
            specs: [],
          },
        ],
      });
      await f.api
        .post(f.vnPath(id) + '/proposals')
        .set(f.vn.auth)
        .send({ ...confirmed, reviewed: true })
        .expect(201);
      const buyer = async () =>
        (
          await f.api
            .get('/api/v1/sourcing-requests/' + id + '/proposals')
            .set(f.buyer.auth)
            .expect(200)
        ).body;
      const visible = await buyer();
      expect(JSON.stringify(visible)).not.toContain(fix.reason);
      const own = {
        action: 'confirm',
        revisionId: latest.handoffRevision.id,
        field: 'unitPriceCny',
        value: '5.25',
        checked: ['price'],
        reason: 'Báo giá mới',
        confirmed: true,
      };
      await post({ ...own, value: '-1' }).expect(422);
      await post(own).expect(201);
      await post(own).expect(409);
      expect(await buyer()).toEqual(visible);
      const quotes = await f.prisma.warehouseQuoteHistory.findMany({
        where: { rfqId: id },
        orderBy: { quotedAt: 'asc' },
      });
      expect(quotes.map((q) => q.unitPriceCny.toString())).toEqual(['4.5', '4.5', '4.5', '5.25']);
      expect(quotes[0].warrantyTerms).toBe('12 tháng');
      expect(await f.prisma.sourcingFlowOption.count({ where: { requestId: id } })).toBe(2);
      const issue = await f.prisma.sourcingIssue.findFirstOrThrow({
        where: { requestId: id },
        include: { reply: true, correctedIn: { include: { checks: true } } },
      });
      expect(issue.reply?.replyToId).toBe(issue.questionId);
      expect(issue.correctedIn?.checks[0]).toMatchObject({
        actorId: f.cn.id,
        item: 'terms',
        confirmed: true,
      });
      expect(
        await f.prisma.notification.count({
          where: { userId: f.vn.id, event: 'sourcing.thread_vn' },
        }),
      ).toBe(2);
    } finally {
      await f.close();
    }
  });
});
