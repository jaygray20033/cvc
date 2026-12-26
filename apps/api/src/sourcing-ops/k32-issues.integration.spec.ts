import { randomUUID } from 'node:crypto';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K3.2 Supplement requests', () => {
  it('isolates normal chat, creates independent numbered tasks only for CN and handles retries', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const path = '/api/v1/staff/sourcing-thread/' + taskPath.split('/').pop();
      const send = (payload: object) => f.api.post(path).set(f.cn.auth).send(payload);
      const text = { body: '请确认灯座 E27', clientKey: randomUUID(), attachments: [] };
      const req = { ...text, group: 'specs', clientKey: randomUUID() };
      const count = () => f.prisma.sourcingIssue.count({ where: { requestId: id } });
      await send(text).expect(201);
      await send({ ...text, group: 'product' }).expect(409);
      await send({ ...req, group: 'price' }).expect(400);
      await send({ ...req, body: '   ?!' }).expect(400);
      await f.api.post(path).set(f.vn.auth).send(req).expect(403);
      expect(await count()).toBe(0);
      const [one, two] = await Promise.all([send(req).expect(201), send(req).expect(201)]);
      expect(one.body.id).toBe(two.body.id);
      await send({ ...req, group: 'files' }).expect(409);
      await Promise.all(
        ['files', 'specs', 'notes', 'product'].map((group) =>
          send({ ...req, clientKey: randomUUID(), group, body: '请补充 ' + group }).expect(201),
        ),
      );
      expect(await count()).toBe(5);
      const rows = await f.prisma.sourcingIssue.findMany({
        where: { requestId: id },
        orderBy: { id: 'asc' },
      });
      expect(rows.map((r) => r.id)).toEqual(['REQ-01', 'REQ-02', 'REQ-03', 'REQ-04', 'REQ-05']);
      expect(rows.every((r) => !r.correctedInId && !r.replyId && !r.optionId)).toBe(true);
      const read = async () => (await f.api.get(path).set(f.vn.auth).expect(200)).body;
      const first = await read();
      expect(first.canRequest).toBe(false);
      expect(first.messages).toHaveLength(6);
      expect(first.messages[0].issue).toBeNull();
      expect(first.messages[1].issue).toEqual({
        code: 'REQ-01',
        group: 'specs',
        replied: false,
        corrected: false,
      });
      await f.api
        .post(path + '/' + one.body.id + '/seen')
        .set(f.vn.auth)
        .expect(201);
      await f.api
        .post(path)
        .set(f.vn.auth)
        .send({ ...text, clientKey: randomUUID(), body: 'Đã nhận thông tin' })
        .expect(201);
      expect((await read()).messages[1].issue).toEqual(first.messages[1].issue);
      expect(await count()).toBe(5);
      const another = await f.prepareQuote();
      const next = '/api/v1/staff/sourcing-thread/' + another.taskPath.split('/').pop();
      await f.api.post(next).set(f.cn.auth).send(req).expect(201);
      expect((await f.api.get(next).set(f.vn.auth).expect(200)).body.messages[0].issue.code).toBe(
        'REQ-01',
      );
      expect(await count()).toBe(5);
    } finally {
      await f.close();
    }
  }, 120000);
});
