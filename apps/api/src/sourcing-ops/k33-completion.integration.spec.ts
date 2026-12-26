import { randomUUID } from 'node:crypto';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K3.3', () => {
  it('releases CN submission only after both steps and quotes against the corrected product', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote();
      const thread = '/api/v1/staff/sourcing-thread/' + taskPath.split('/').pop();
      const path = f.vnPath(id);
      const replyToId = (
        await f.api
          .post(thread)
          .set(f.cn.auth)
          .send({ clientKey: randomUUID(), group: 'product', body: '请补充型号', attachments: [] })
          .expect(201)
      ).body.id;
      const submit = async (status: number) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: await f.version(taskPath, f.cn.auth),
            sourcingChannelsUsed: ['1688'],
            options: [
              {
                sourceChannel: '1688',
                revisionReview: {
                  revisionId: (await f.api.get(thread).set(f.cn.auth).expect(200)).body
                    .baseRevision,
                  product: true,
                  verification: true,
                },
                ...f.company(),
                legalNameZh: f.supplierName,
                contactPhone: '13801057719',
                contactWechat: 'wx-' + f.key,
                product: f.product,
                ...f.pricing,
                unitPriceCny: '12.00',
                quantity: 200,
              },
            ],
          })
          .expect(status);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          expectedVersion: await f.version(path, f.vn.auth),
          normalizedProductNameVi: f.sheet.normalizedProductNameVi + ' E27',
          normalizedProductNameZh: f.sheet.normalizedProductNameZh + ' E27',
        })
        .expect(200);
      const baseRevision = (await f.api.get(thread).set(f.vn.auth).expect(200)).body.baseRevision;
      await f.api
        .post(thread + '/' + replyToId + '/correction')
        .set(f.vn.auth)
        .send({ baseRevision, expectedVersion: await f.version(path, f.vn.auth) })
        .expect(201);
      await submit(409);
      await f.api
        .post(thread)
        .set(f.vn.auth)
        .send({ clientKey: randomUUID(), replyToId, body: 'Loại E27', attachments: [] })
        .expect(201);
      await submit(200);
      const latest = await f.prisma.sourcingRevision.findFirstOrThrow({
        where: { requestId: id, kind: 'VN_DISPATCH' },
        orderBy: { version: 'desc' },
      });
      expect(latest.version).toBe(2);
      expect(
        await f.prisma.sourcingRevision.count({
          where: { requestId: id, kind: 'CN_HANDOFF', sourceId: latest.id },
        }),
      ).toBe(1);
    } finally {
      await f.close();
    }
  }, 120000);

  it('counts each linked step once in either order and isolates drafts, groups and reviewed files', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote({}, { preferredReplyChannels: ['PHONE'] });
      const taskId = taskPath.split('/').pop()!;
      const thread = '/api/v1/staff/sourcing-thread/' + taskId;
      const path = f.vnPath(id);
      const list = async () => (await f.api.get(thread).set(f.vn.auth).expect(200)).body;
      const payload = async () => ({
        expectedVersion: await f.version(path, f.vn.auth),
        baseRevision: (await list()).baseRevision,
      });
      const ask = async (group: string) =>
        (
          await f.api
            .post(thread)
            .set(f.cn.auth)
            .send({ group, body: '请补充 ' + group, attachments: [], clientKey: randomUUID() })
            .expect(201)
        ).body.id as string;
      const a = await ask('specs'),
        b = await ask('notes'),
        c = await ask('specs'),
        files = await ask('files');
      const reply = (replyToId: string) => ({
        body: 'Đã kiểm tra với khách',
        clientKey: randomUUID(),
        attachments: [],
        replyToId,
      });
      const send = (key: string, data: object) =>
        f.api
          .post(thread + '/' + key + '/correction')
          .set(f.vn.auth)
          .send(data);
      const status = async (key: string) =>
        (await list()).messages.find((m: { id: string }) => m.id === key).issue;
      const msg = reply(a);
      await f.api.post(thread).set(f.cn.auth).send(msg).expect(403);
      await f.api
        .post(thread)
        .set(f.vn.auth)
        .send({ ...msg, body: '?!' })
        .expect(400);
      for (let i = 0; i < 2; i++) await f.api.post(thread).set(f.vn.auth).send(msg).expect(201);
      expect(await status(a)).toMatchObject({ replied: true, corrected: false });
      const old = await payload();
      await send(a, old).expect(409);
      const cn = async () =>
        (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task.requirement;
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          expectedVersion: old.expectedVersion,
          normalizedSpecs: [
            ...f.sheet.normalizedSpecs,
            { key: 'base', labelVi: 'Đui', valueVi: 'E27' },
          ],
          internalNotesForCn: 'Hộp xanh',
        })
        .expect(200);
      expect(JSON.stringify(await cn())).not.toContain('E27');
      await send(a, old).expect(409);
      const data = await payload();
      await Promise.all([send(a, data).expect(201), send(a, data).expect(201)]);
      expect(await status(a)).toMatchObject({ replied: true, corrected: true });
      expect(await status(c)).toMatchObject({ replied: false, corrected: false });
      expect(JSON.stringify(await cn())).toContain('E27');
      expect(JSON.stringify(await cn())).not.toContain('Hộp xanh');
      await send(c, await payload()).expect(409);
      await send(b, data).expect(409);
      await send(b, await payload()).expect(201);
      expect(await status(b)).toMatchObject({ replied: false, corrected: true });
      await f.api.post(thread).set(f.vn.auth).send(reply(b)).expect(201);
      expect(await status(b)).toMatchObject({ replied: true, corrected: true });
      const image = await f.prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: f.vn.id,
          purpose: 'general',
          bucket: 'cvc-private',
          s3Key: 'k33/' + f.key,
          declaredMime: 'image/jpeg',
          status: 'READY',
          scanStatus: 'CLEAN',
          sizeBytes: 122,
        },
      });
      const log = (
        await f.api
          .post(path + '/contact-logs')
          .set(f.vn.auth)
          .send({
            expectedVersion: await f.version(path, f.vn.auth),
            summary: 'Ảnh mới',
            channel: 'PHONE',
            fileIds: [image.id],
            customerReply: true,
          })
          .expect(201)
      ).body.intakeSheet;
      const entry = log.contactLogs[0],
        attachmentId = entry.files[0].id;
      await f.api
        .post(path + '/contact-logs/' + entry.id + '/files/' + attachmentId + '/add')
        .set(f.vn.auth)
        .send({ expectedVersion: log.version })
        .expect(201);
      const link = path + '/attachments/' + attachmentId;
      await send(files, { ...(await payload()), attachmentId }).expect(409);
      await f.api
        .post(link + '/approve-cn')
        .set(f.vn.auth)
        .send({
          confirmed: true,
          fileObjectId: image.id,
          taskId,
          proof: await f.inspect(link, 122, taskId),
        })
        .expect(200);
      await f.api
        .post(thread)
        .set(f.vn.auth)
        .send({ body: 'Ảnh', clientKey: randomUUID(), attachments: [attachmentId] })
        .expect(201);
      expect(await status(files)).toMatchObject({ replied: false, corrected: false });
      await send(files, { ...(await payload()), attachmentId }).expect(201);
      expect(await status(files)).toMatchObject({ replied: false, corrected: true });
      await send(await ask('files'), { ...(await payload()), attachmentId }).expect(409);
      expect(
        await f.prisma.sourcingRevision.count({ where: { requestId: id, kind: 'VN_DISPATCH' } }),
      ).toBe(4);
    } finally {
      await f.close();
    }
  }, 120000);
});
