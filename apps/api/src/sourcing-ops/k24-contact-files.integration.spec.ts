import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('K2.4 contact files', () => {
  it('isolates journal files, links customer media once and shares only reviewed copies', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.createRequest(f.category.id, { preferredReplyChannels: ['PHONE'] });
      const path = f.vnPath(id);
      const initial = (
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      const file = (ownerId: string, declaredMime: string) =>
        f.prisma.fileObject.create({
          data: {
            ownerType: 'user',
            ownerId,
            purpose: 'general',
            bucket: 'cvc-private',
            s3Key: 'k24/' + f.key + '/' + ownerId + '/' + declaredMime,
            declaredMime,
            status: 'READY',
            scanStatus: 'CLEAN',
            sizeBytes: 122,
          },
        });
      const [image, video, pdf, foreign, wrong] = await Promise.all([
        file(f.vn.id, 'image/jpeg'),
        file(f.vn.id, 'video/mp4'),
        file(f.vn.id, 'application/pdf'),
        file(f.buyer.id, 'image/jpeg'),
        file(f.vn.id, 'application/zip'),
      ]);
      const log = async (fileIds: string[], data: object = {}) =>
        f.api
          .post(path + '/contact-logs')
          .set(f.vn.auth)
          .send({
            expectedVersion: await f.version(path, f.vn.auth),
            summary: 'IP66?',
            channel: 'PHONE',
            fileIds,
            ...data,
          });
      for (const bad of [foreign, wrong]) expect((await log([bad.id])).status).toBe(403);
      expect((await log([image.id, image.id])).status).toBe(400);
      const own = await log([video.id]);
      expect(own.status).toBe(201);
      const note = own.body.intakeSheet.contactLogs[0];
      const base = (logId: string, fileId: string) =>
        path + '/contact-logs/' + logId + '/files/' + fileId;
      const put = async (url: string, expectedVersion: string) =>
        f.api
          .post(url + '/add')
          .set(f.vn.auth)
          .send({ expectedVersion });
      expect(
        (await put(base(note.id, note.files[0].id), own.body.intakeSheet.version)).status,
      ).toBe(404);
      const reply = await log([image.id, pdf.id], { customerReply: true });
      expect(reply.status).toBe(201);
      expect(reply.body.intakeSheet.normalizedSpecs).toEqual(initial.intakeSheet.normalizedSpecs);
      const entry = reply.body.intakeSheet.contactLogs[0];
      expect(entry.speaker).toBe('CUSTOMER');
      const row = entry.files.find((item: { mime: string }) => item.mime === 'image/jpeg');
      const url = base(entry.id, row.id);
      await f.api
        .get(url + '/download')
        .set(f.vn.auth)
        .expect(200);
      await f.api
        .get(url + '/download')
        .set(f.cn.auth)
        .expect(403);
      await f.api
        .get(base(note.id, row.id) + '/download')
        .set(f.vn.auth)
        .expect(404);
      await f.api
        .get('/api/v1/files/' + image.id + '/download')
        .set(f.vn.auth)
        .expect(403);
      const other = await f.user('sales', 'VN_INTAKE');
      await f.api
        .get(url + '/download')
        .set(other.auth)
        .expect(403);
      const link = path + '/attachments/' + row.id;
      await f.api
        .get(link + '/download')
        .set(f.vn.auth)
        .expect(404);
      const results = await Promise.all([1, 2].map(() => put(url, reply.body.intakeSheet.version)));
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect(results[0].body.customerOriginal.attachments).toEqual([]);
      expect(
        await f.prisma.sourcingContactFile.count({
          where: { logId: entry.id, addedAt: { not: null } },
        }),
      ).toBe(1);
      await f.api
        .get(link + '/download')
        .set(f.vn.auth)
        .expect(200);
      await f.api
        .get('/api/v1/sourcing-requests/' + id + '/attachments/' + row.id + '/files/' + image.id)
        .set(f.buyer.auth)
        .expect(404);
      await f.api
        .post(link + '/approve-cn')
        .set(f.vn.auth)
        .send({ confirmed: true, decision: 'INTERNAL', fileObjectId: image.id, taskId: null })
        .expect(200);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          ...f.sheet,
          expectedVersion: await f.version(path, f.vn.auth),
          checklistState: fullChecklist,
        })
        .expect(200);
      const sent = await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: await f.version(path, f.vn.auth) })
        .expect(200);
      const taskId = sent.body.dispatchedTask.id;
      const cn = f.cnPath(taskId);
      await f.api
        .post(cn + '/accept')
        .set(f.cn.auth)
        .expect(200);
      const read = async () =>
        JSON.stringify((await f.api.get(cn).set(f.cn.auth).expect(200)).body);
      expect(await read()).not.toContain(image.id);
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
      const thread = '/api/v1/staff/sourcing-thread/' + taskId;
      const payload = {
        body: 'Mẫu đèn này',
        clientKey: 'e017958b-caad-47bc-b143-fdc707976212',
        attachments: [row.id],
      };
      await f.api
        .post(thread)
        .set(f.vn.auth)
        .send({ ...payload, attachments: [pdf.id] })
        .expect(403);
      await f.api.post(thread).set(f.vn.auth).send(payload).expect(201);
      const chat = (await f.api.get(thread).set(f.cn.auth).expect(200)).body;
      expect(chat.messages[0].attachments).toEqual([row.id]);
      expect(JSON.stringify(chat)).not.toContain(pdf.id);
      const visible = await read();
      expect(visible).toContain(image.id);
      expect(visible).not.toContain(pdf.id);
      expect(visible).not.toContain(entry.id);
      await f.api
        .get(cn + '/attachments/' + row.id + '/download')
        .set(f.cn.auth)
        .expect(200);
    } finally {
      await f.close();
    }
  }, 120000);
});
