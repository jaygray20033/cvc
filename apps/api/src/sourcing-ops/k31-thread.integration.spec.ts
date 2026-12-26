import { randomUUID } from 'node:crypto';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';
describeSourcingDb('K3.1 VN and CN thread', () => {
  it('deduplicates concurrent sends, isolates actors, translates only selected text and enforces reassignment', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const taskId = taskPath.split('/').pop()!;
      const path = '/api/v1/staff/sourcing-thread/' + taskId;
      await f.api.get(path).set(f.buyer.auth).expect(403);
      const body = { body: 'Đèn màu trắng', clientKey: randomUUID(), attachments: [] };
      const send = () => f.api.post(path).set(f.vn.auth).send(body).expect(201);
      const [a, b] = await Promise.all([send(), send()]);
      expect(a.body.id).toBe(b.body.id);
      expect(
        await f.prisma.notification.count({
          where: { event: 'sourcing.thread_cn', data: { path: '$.messageId', equals: a.body.id } },
        }),
      ).toBe(1);
      await f.api
        .post(path)
        .set(f.vn.auth)
        .send({ ...body, body: 'Khác' })
        .expect(409);
      await f.api
        .post(path)
        .set(f.vn.auth)
        .send({ ...body, speaker: 'CN' })
        .expect(400);
      await f.api
        .post(path)
        .set(f.vn.auth)
        .send({ ...body, body: 'Zalo 0912345678' })
        .expect(422);
      const read = async () => (await f.api.get(path).set(f.cn.auth).expect(200)).body;
      expect((await read()).messages).toEqual([
        expect.objectContaining({ speaker: 'VN', body: body.body, seenAt: null }),
      ]);
      const url = path + '/' + a.body.id;
      await f.api
        .post(url + '/seen')
        .set(f.cn.auth)
        .expect(201);
      expect((await read()).messages[0].seenAt).toBeTruthy();
      expect(
        (
          await f.api
            .post(url + '/translate')
            .set(f.cn.auth)
            .expect(201)
        ).body.translation,
      ).toBe('[zh] ' + body.body);
      const reply = await f.api
        .post(path)
        .set(f.cn.auth)
        .send({ ...body, body: '白色', clientKey: randomUUID() })
        .expect(201);
      expect(
        (
          await f.api
            .post(path + '/' + reply.body.id + '/translate')
            .set(f.vn.auth)
            .expect(201)
        ).body.translation,
      ).toBe('[vi] 白色');
      expect(
        JSON.stringify(
          (
            await f.api
              .get('/api/v1/sourcing-requests/' + id)
              .set(f.buyer.auth)
              .expect(200)
          ).body,
        ),
      ).not.toContain(body.body);
      await f.prisma.cnSourcingTask.update({
        where: { id: taskId },
        data: { acceptedByCnUserId: null },
      });
      await f.api.get(path).set(f.cn.auth).expect(403);
      await f.api
        .post(url + '/translate')
        .set(f.cn.auth)
        .expect(403);
    } finally {
      await f.close();
    }
  }, 120000);
});
