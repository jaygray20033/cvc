import { randomUUID } from 'node:crypto';

import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('K3.4', () => {
  it('isolates revisions, file permissions and review of every pending option', async () => {
    const f = await createSourcingFixture();
    try {
      const { taskPath, id } = await f.prepareQuote(
        {
          normalizedSpecs: [
            {
              key: 'color',
              labelVi: 'Nhiệt độ màu',
              valueVi: '3500',
              labelZh: '色温',
              valueZh: '3500',
            },
          ],
        },
        { preferredReplyChannels: ['PHONE'] },
      );
      const taskId = taskPath.split('/').pop()!;
      const thread = '/api/v1/staff/sourcing-thread/' + taskId;
      const path = f.vnPath(id);
      const history = async (auth = f.cn.auth) =>
        (
          await f.api
            .get(thread + '/history')
            .set(auth)
            .expect(200)
        ).body.revisions;
      const version = () => f.version(path, f.vn.auth);
      const question = async (group: string) => {
        const replyToId = (
          await f.api
            .post(thread)
            .set(f.cn.auth)
            .send({ group, body: '请补充 ' + group, attachments: [], clientKey: randomUUID() })
            .expect(201)
        ).body.id;
        await f.api
          .post(thread)
          .set(f.vn.auth)
          .send({ replyToId, body: 'Xác nhận E27', attachments: [], clientKey: randomUUID() })
          .expect(201);
        return thread + '/' + replyToId + '/correction';
      };
      const other = await f.user('sales', 'VN_INTAKE');
      await f.api
        .get(thread + '/history')
        .set(other.auth)
        .expect(403);
      const [first] = await history();
      const specs = await question('specs');
      const read = async () => (await f.api.get(taskPath).set(f.cn.auth).expect(200)).body.task;
      expect(JSON.stringify((await read()).requirement)).not.toContain('E27');
      const rows = [
        { ...first.specifications[0], unit: 'K' },
        { key: 'base', labelVi: 'Đui', valueVi: 'E27' },
        { key: 'size', labelVi: 'Kích thước', valueVi: '60 × 110', unit: 'mm' },
      ];
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({ normalizedSpecs: rows, expectedVersion: await version() })
        .expect(200);
      expect(await history()).toEqual([first]);
      await f.api
        .post(specs)
        .set(f.vn.auth)
        .send({ expectedVersion: await version(), baseRevision: first.id })
        .expect(201);
      const [second, previous] = await history();
      const corrections = await f.prisma.notification.findMany({
        where: { event: 'sourcing.thread_cn', data: { path: '$.revisionId', equals: second.id } },
      });
      expect(corrections).toHaveLength(1);
      expect(corrections[0]).toMatchObject({
        userId: f.cn.id,
        data: { requestId: id, taskId, messageId: specs.split('/').at(-2) },
      });
      expect(JSON.stringify(corrections)).not.toContain('E27');
      expect(previous).toEqual(first);
      expect(second.specifications).toMatchObject(rows);
      expect(await history(f.vn.auth)).toEqual([second, first]);
      expect((await read()).reviewRevisionId).toBe(second.id);
      const files = await question('files');
      const image = await f.prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: f.vn.id,
          purpose: 'general',
          bucket: 'cvc-private',
          s3Key: 'k34/' + f.key,
          declaredMime: 'image/jpeg',
          status: 'READY',
          scanStatus: 'CLEAN',
          sizeBytes: 122,
        },
      });
      const log = {
        expectedVersion: await version(),
        summary: 'Thông tin nội bộ',
        channel: 'PHONE',
        fileIds: [image.id],
        addToSheet: true,
      };
      await f.api
        .post(path + '/contact-logs')
        .set(f.vn.auth)
        .send(log)
        .expect(409);
      const saved = (
        await f.api
          .post(path + '/contact-logs')
          .set(f.vn.auth)
          .send({ ...log, customerReply: true })
          .expect(201)
      ).body.intakeSheet;
      const file = saved.contactLogs[0].files[0];
      expect(file.addedAt).toBeTruthy();
      expect(saved.checklistState.hasReviewedFiles).toBe(false);
      const link = path + '/attachments/' + file.id;
      const sendFile = async (status: number) =>
        f.api
          .post(files)
          .set(f.vn.auth)
          .send({
            expectedVersion: await version(),
            baseRevision: second.id,
            attachmentId: file.id,
          })
          .expect(status);
      await sendFile(409);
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
      await sendFile(201);
      const all = await history();
      expect(all.slice(1)).toEqual([second, first]);
      expect(all[0].attachments).toEqual([file.id]);
      expect(JSON.stringify(all)).not.toMatch(/Thông tin nội bộ|0908127456|fileObjectId|s3Key/);
      const review = { revisionId: all[0].id, product: true, verification: true };
      const opt = {
        sourceChannel: '1688',
        ...f.company(),
        product: { ...f.product, values: rows.map((r) => r.valueVi) },
        legalNameZh: f.supplierName,
        contactPhone: '13801057719',
        contactWechat: 'wx-' + f.key,
        ...f.pricing,
        unitPriceCny: '12.00',
        quantity: 200,
      };
      const submit = async (extra: object, status: number) =>
        f.api
          .post(taskPath + '/submit-results')
          .set(f.cn.auth)
          .send({
            expectedVersion: await f.version(taskPath, f.cn.auth),
            sourcingChannelsUsed: ['1688'],
            options: [
              { ...opt, model: 'A', revisionReview: review },
              { ...opt, model: 'B', linkedOption: 0, unitPriceCny: '15.00', ...extra },
            ],
          })
          .expect(status);
      await submit({}, 409);
      await submit({ revisionReview: { ...review, revisionId: second.id } }, 409);
      await submit({ revisionReview: { ...review, verification: false } }, 400);
      await submit({ revisionReview: review }, 200);
      expect(await history()).toEqual(all);
      await f.api
        .post(link + '/approve-cn')
        .set(f.vn.auth)
        .send({ confirmed: true, fileObjectId: image.id, taskId, decision: 'REVOKED' })
        .expect(200);
      expect((await history())[0].attachments).toEqual([null]);
    } finally {
      await f.close();
    }
  }, 120000);
});
