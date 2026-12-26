import { Readable } from 'node:stream';

import { S3Service } from '../common/storage/s3.service';
import { RedisService } from '../redis/redis.service';
import {
  createSourcingFixture,
  describeSourcingDb,
  fullChecklist,
} from './sourcing-integration-fixture';

describeSourcingDb('H7 VN/CN intake handoff', () => {
  it('J7.11 preserves LED specs, translates safe content and shares only individually reviewed files, including after dispatch', async () => {
    const f = await createSourcingFixture();
    try {
      const files = await Promise.all(
        [1, 2].map((n) =>
          f.prisma.fileObject.create({
            data: {
              ownerType: 'user',
              ownerId: f.buyer.id,
              purpose: 'general',
              bucket: 'cvc-private',
              s3Key: 'j711/' + f.key + '/' + n,
              thumbnailKey: 'thumb/' + n,
              declaredMime: 'image/jpeg',
              status: 'READY',
              scanStatus: 'CLEAN',
              sizeBytes: 123,
            },
          }),
        ),
      );
      const id = await f.createRequest(f.category.id, {
        productName: 'Đèn bulb kín nước',
        categoryBreadcrumbSnapshot: 'Đèn thành phẩm › Đèn LED',
        structuredSpecs: [
          { key: 'power', label: 'Công suất', value: '5W', unit: 'W' },
          { key: 'shell', label: 'Chất liệu vỏ', value: 'nhựa bọc nhôm' },
        ],
        mediaFileIds: files.map((file) => file.id),
        additionalRequirements: 'được in logo của cửa hàng lên',
      });
      const path = f.vnPath(id);
      const detail = (
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      expect(detail.customerOriginal.structuredSpecs).toHaveLength(2);
      const [one, two] = detail.customerOriginal.attachments;
      const specs = detail.intakeSheet.normalizedSpecs;
      expect(specs).toHaveLength(2);
      const preview = { normalizedProductNameVi: 'Đèn bulb kín nước', normalizedSpecs: specs };
      const suggestion = (
        await f.api
          .post(path + '/translate')
          .set(f.vn.auth)
          .send(preview)
          .expect(200)
      ).body;
      expect(suggestion.normalizedProductNameZh).toBe('防水球泡灯');
      expect(suggestion.normalizedSpecs[1].valueZh).toBe('塑包铝');
      expect(suggestion.internalNotesForCn).toContain('可印店铺标志');
      await f.api
        .post(path + '/translate')
        .set(f.cn.auth)
        .send(preview)
        .expect(403);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          ...f.sheet,
          expectedVersion: await f.version(path, f.vn.auth),
          checklistState: fullChecklist,
        })
        .expect(409);
      for (const row of [one, two])
        await f.api
          .post(path + '/attachments/' + row.id + '/approve-cn')
          .set(f.vn.auth)
          .send({
            confirmed: true,
            decision: 'INTERNAL',
            fileObjectId: row.fileObjectId,
            taskId: null,
          })
          .expect(200);
      const post = path + '/attachments/' + one.id;
      await f.api
        .get(post + '/download')
        .set(f.vn.auth)
        .expect(200);
      await f.api
        .get(post + '/download')
        .set(f.cn.auth)
        .expect(403);
      await f.api
        .post(post + '/approve-cn')
        .set(f.vn.auth)
        .send({ confirmed: true, fileObjectId: two.fileObjectId })
        .expect(403);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          expectedVersion: await f.version(path, f.vn.auth),
          ...f.sheet,
          ...preview,
          normalizedProductNameZh: null,
          checklistState: fullChecklist,
        })
        .expect(200);
      const dispatched = await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: await f.version(path, f.vn.auth) })
        .expect(200);
      const cn = f.cnPath(dispatched.body.dispatchedTask.id);
      await f.api
        .post(cn + '/accept')
        .set(f.cn.auth)
        .expect(200);
      const blocked = (await f.api.get(cn).set(f.cn.auth).expect(200)).body.task.requirement;
      expect(blocked.productNameZh).toBe('防水球泡灯');
      expect(blocked.specifications[0]).toMatchObject({ labelZh: '功率', valueVi: '5W' });
      expect(blocked.attachments).toHaveLength(0);
      const download = cn + '/attachments/' + one.id + '/download';
      await f.api.get(download).set(f.cn.auth).expect(403);
      const denied = async (proof?: string) =>
        f.api
          .post(post + '/approve-cn')
          .set(f.vn.auth)
          .send({ confirmed: true, fileObjectId: one.fileObjectId, proof })
          .expect(403);
      await denied();
      await denied(await f.inspect(post, 123));
      await denied(await f.inspect(post, 100, dispatched.body.dispatchedTask.id));
      const proof = await f.inspect(post, 123, dispatched.body.dispatchedTask.id);
      await f.api
        .post(post + '/approve-cn')
        .set(f.vn.auth)
        .send({ confirmed: true, fileObjectId: one.fileObjectId, proof })
        .expect(200);
      const accepted = (await f.api.get(cn).set(f.cn.auth).expect(200)).body.task.requirement;
      expect(accepted.attachments).toHaveLength(1);
      expect(accepted.awaitingReview).toBe(0);
      const read = jest
        .spyOn(f.app.get(S3Service), 'getObjectStream')
        .mockImplementation(async () => Readable.from([Buffer.from('preview')]));
      const issue = async (suffix = '') =>
        (
          await f.api
            .get(download + suffix)
            .set(f.cn.auth)
            .expect(200)
        ).body.url as string;
      const open = (url: string) => f.api.get(url).set(f.cn.auth);
      const original = await issue(),
        thumb = await issue('?variant=thumbnail');
      await open(original)
        .expect(200)
        .expect('cache-control', /no-store/);
      await open(thumb)
        .expect(200)
        .expect('content-type', /image\/webp/);
      expect(read).toHaveBeenCalledWith('cvc-private', expect.stringMatching(/^thumb/));
      await f.api.get(original).set(f.vn.auth).expect(403);
      const cache = f.app.get(RedisService),
        key = 'rfq-file:' + thumb.split('/').pop();
      expect(await cache.ttl(key)).toBeLessThanOrEqual(300);
      await cache.setWithTtl(key, (await cache.get(key))!, 1);
      await new Promise((r) => setTimeout(r, 20));
      await open(thumb).expect(404);
      const review = async (decision: string) =>
        f.api
          .post(post + '/approve-cn')
          .set(f.vn.auth)
          .send({
            confirmed: true,
            fileObjectId: one.fileObjectId,
            decision,
            proof:
              decision === 'SHARED'
                ? await f.inspect(post, 123, dispatched.body.dispatchedTask.id)
                : undefined,
            taskId: dispatched.body.dispatchedTask.id,
          })
          .expect(200);
      const second = await issue('?variant=thumbnail');
      await review('REVOKED');
      await denied(proof);
      await open(original).expect(403);
      await open(second).expect(403);
      await open(download).expect(403);
      expect((await review('SHARED')).body.sequence).toBe(4);
      await open(original).expect(403);
      const renewed = await issue();
      await open(renewed).expect(200);
      const old = files.find((x) => x.id === one.fileObjectId)!;
      const replacement = await f.prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: f.buyer.id,
          purpose: 'general',
          bucket: old.bucket,
          s3Key: 'replacement/' + old.s3Key,
          declaredMime: old.declaredMime,
          status: 'READY',
          scanStatus: 'CLEAN',
          sizeBytes: 125,
        },
      });
      await f.prisma.sourcingRequestAttachment.update({
        where: { id: one.id },
        data: { fileObjectId: replacement.id },
      });
      await open(renewed).expect(404);
      await open(download).expect(403);
      read.mockRestore();
      await f.api
        .get(download)
        .set((await f.user('sales', 'CN_SOURCING')).auth)
        .expect(403);
      await f.api
        .get(cn + '/attachments/' + two.id + '/download')
        .set(f.cn.auth)
        .expect(403);
    } finally {
      await f.close();
    }
  }, 45000);
  it('K1.4 scopes preapproval to the first dispatch and requires explicit review for a legacy task', async () => {
    const f = await createSourcingFixture();
    try {
      const file = await f.prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId: f.buyer.id,
          purpose: 'general',
          bucket: 'cvc-private',
          s3Key: 'k14/' + f.key,
          declaredMime: 'image/jpeg',
          status: 'READY',
          scanStatus: 'CLEAN',
          sizeBytes: 125,
        },
      });
      const id = await f.createRequest(f.category.id, { mediaFileIds: [file.id] });
      const path = f.vnPath(id);
      const detail = (
        await f.api
          .post(path + '/claim')
          .set(f.vn.auth)
          .expect(200)
      ).body;
      const [link] = detail.customerOriginal.attachments;
      const owner =
        '/api/v1/sourcing-requests/' + id + '/attachments/' + link.id + '/files/' + file.id;
      await f.api.get(owner).set(f.buyer.auth).expect(200);
      await f.api
        .get(owner)
        .set((await f.user('buyer')).auth)
        .expect(404);
      const approve = (taskId?: string | null, proof?: string) =>
        f.api
          .post(path + '/attachments/' + link.id + '/approve-cn')
          .set(f.vn.auth)
          .send({ confirmed: true, fileObjectId: file.id, taskId, proof });
      const admin = await f.user('admin');
      await f.prisma.userRole.create({ data: { userId: admin.id, role: 'admin_ops' } });
      const reviewPath = path + '/attachments/' + link.id + '/approve-cn';
      const payload = { confirmed: true, fileObjectId: file.id, taskId: null };
      await f.api.post(reviewPath).set(admin.auth).send(payload).expect(403);
      await f.api
        .post(reviewPath)
        .set((await f.user('sales', 'VN_INTAKE')).auth)
        .send(payload)
        .expect(403);
      await f.api
        .post(reviewPath)
        .set((await f.user('sales', 'VN_INTAKE_LEAD')).auth)
        .send({ ...payload, decision: 'INTERNAL' })
        .expect(200);
      expect(
        (await f.api.get(path).set(f.vn.auth).expect(200)).body.customerOriginal.attachments[0]
          .internalOnly,
      ).toBe(true);
      await approve(null, await f.inspect(reviewPath.replace('/approve-cn', ''), 125)).expect(200);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({
          expectedVersion: await f.version(path, f.vn.auth),
          ...f.sheet,
          checklistState: fullChecklist,
        })
        .expect(200);
      const verified = await f.version(path, f.vn.auth);
      await f.api
        .post(reviewPath)
        .set(f.vn.auth)
        .send({ ...payload, decision: 'INTERNAL' })
        .expect(200);
      await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: verified })
        .expect(409);
      const reset = (await f.api.get(path).set(f.vn.auth)).body.intakeSheet;
      expect(reset.checklistState).toMatchObject({
        hasReviewedFiles: false,
        hasProtectedCustomerData: false,
      });
      await f.api
        .post(path + '/dispatch-cn')
        .set(f.vn.auth)
        .send({ expectedVersion: reset.version })
        .expect(422);
      await approve(null, await f.inspect(reviewPath.replace('/approve-cn', ''), 125)).expect(200);
      await f.api
        .patch(path)
        .set(f.vn.auth)
        .send({ expectedVersion: await f.version(path, f.vn.auth), checklistState: fullChecklist })
        .expect(200);
      const first = (
        await f.api
          .post(path + '/dispatch-cn')
          .set(f.vn.auth)
          .send({ expectedVersion: await f.version(path, f.vn.auth) })
          .expect(200)
      ).body.dispatchedTask;
      await f.api
        .post(f.cnPath(first.id) + '/accept')
        .set(f.cn.auth)
        .expect(200);
      const read = (taskId: string) =>
        f.api.get(f.cnPath(taskId) + '/attachments/' + link.id + '/download').set(f.cn.auth);
      await read(first.id).expect(200);
      const legacy = await f.prisma.cnSourcingTask.create({
        data: {
          intakeSheetId: detail.intakeSheet.id,
          requestId: id,
          teamCode: 'CN01',
          acceptedByCnUserId: f.cn.id,
          taskKind: 'REQUOTE_FAST_TRACK',
        },
      });
      await read(legacy.id).expect(403);
      await approve().expect(409);
      await approve(
        legacy.id,
        await f.inspect(reviewPath.replace('/approve-cn', ''), 125, legacy.id),
      ).expect(200);
      await read(legacy.id).expect(200);
      const history = (
        await f.api
          .get(path + '/file-reviews')
          .set(f.vn.auth)
          .expect(200)
      ).body as { revisionId: string; attachment: { revision: { taskId: string } } }[];
      const version = history.find((x) => x.attachment.revision.taskId === first.id)!;
      await f.api
        .post(path + '/revisions/' + version.revisionId + '/files/' + file.id + '/revoke')
        .set(f.vn.auth)
        .send({ target: 'CN', confirmed: true })
        .expect(200);
      await read(first.id).expect(403);
      const sent = (await f.api.get(path).set(f.vn.auth)).body.dispatchedHandoff;
      expect(sent.category.nameVi).toBe(f.category.name);
      expect(sent.attachments.map((a: { id: string }) => a.id)).toEqual([link.id]);
      await read(legacy.id).expect(200);
    } finally {
      await f.close();
    }
  }, 45000);
  it('K2.6 accepts indicative MOQ without files only with sufficient specs, and saves drafts without dispatch', async () => {
    const f = await createSourcingFixture();
    try {
      const id = await f.createRequest(f.category.id, {
        quantity: undefined,
        quantityUndetermined: true,
        referenceLinks: [
          'https://example.org/led',
          'https://example.org/?mail=' + encodeURIComponent(f.privateContact.contactEmail),
          'https://example.org/' + f.privateContact.contactZalo,
        ],
      });
      const path = f.vnPath(id);
      await f.api
        .post(path + '/claim')
        .set(f.vn.auth)
        .expect(200);
      const patch = async (fields: Record<string, unknown>) =>
        f.api
          .patch(path)
          .set(f.vn.auth)
          .send({ expectedVersion: await f.version(path, f.vn.auth), ...fields })
          .expect(200);
      const send = async () =>
        f.api
          .post(path + '/dispatch-cn')
          .set(f.vn.auth)
          .send({ expectedVersion: await f.version(path, f.vn.auth) });
      await patch({
        ...f.sheet,
        normalizedQuantity: null,
        normalizedSpecs: [],
        checklistState: fullChecklist,
      });
      expect((await send()).status).toBe(422);
      await patch({ normalizedSpecs: f.sheet.normalizedSpecs });
      await patch({ checklistState: fullChecklist });
      expect(await f.prisma.cnSourcingTask.count({ where: { requestId: id } })).toBe(0);
      const sent = await send();
      expect(sent.status).toBe(200);
      expect(sent.body.bilingualHandoffSheet).toMatchObject({
        quantityUndetermined: true,
        quantity: null,
        attachments: [],
        customerPiiStripped: true,
      });
      expect(sent.body.detail.dispatchedHandoff).toEqual(sent.body.bilingualHandoffSheet);
      expect(sent.body.detail.customerOriginal.referenceLinks).toHaveLength(3);
      expect(sent.body.bilingualHandoffSheet.referenceLinks).toEqual(['https://example.org/led']);
      const cn = f.cnPath(sent.body.dispatchedTask.id);
      await f.api
        .post(cn + '/accept')
        .set(f.cn.auth)
        .expect(200);
      const ticket = (await f.api.get(cn).set(f.cn.auth).expect(200)).body.task;
      expect(ticket.requirement.referenceLinks).toEqual(['https://example.org/led']);
    } finally {
      await f.close();
    }
  }, 90000);
  it('claims once, requires each checklist item and sends a PII-free handoff to CN01', async () => {
    const f = await createSourcingFixture();
    try {
      const other = await f.user('sales', 'VN_INTAKE');
      const id = await f.createRequest();
      const path = f.vnPath(id);
      const staff = [f.vn, other];
      const claims = await Promise.all(
        staff.map((actor) => f.api.post(path + '/claim').set(actor.auth)),
      );
      expect(claims.map(({ status }) => status).sort()).toEqual([200, 409]);
      const winner = staff[claims.findIndex(({ status }) => status === 200)];
      for (const item of Object.keys(fullChecklist)) {
        await f.api
          .patch(path)
          .set(winner.auth)
          .send({
            expectedVersion: await f.version(path, winner.auth),
            ...f.sheet,
            checklistState: { ...fullChecklist, [item]: false },
          })
          .expect(200);
        const rejection = await f.api
          .post(path + '/dispatch-cn')
          .set(winner.auth)
          .send({ expectedVersion: await f.version(path, winner.auth) })
          .expect(422);
        expect(rejection.body.code).toBe('INTAKE_CHECKLIST_INCOMPLETE');
      }
      expect(await f.prisma.cnSourcingTask.count({ where: { requestId: id } })).toBe(0);
      await f.api
        .patch(path)
        .set(winner.auth)
        .send({
          expectedVersion: await f.version(path, winner.auth),
          ...f.sheet,
          checklistState: fullChecklist,
        })
        .expect(200);
      const handoff = await f.api
        .post(path + '/dispatch-cn')
        .set(winner.auth)
        .send({ expectedVersion: await f.version(path, winner.auth) })
        .expect(200);
      expect(handoff.body.dispatchedTask.teamCode).toBe('CN01');
      await f.api.get(path).set(f.cn.auth).expect(403);
      const detail = await f.api
        .get(f.cnPath(handoff.body.dispatchedTask.id))
        .set(f.cn.auth)
        .expect(200);
      const response = JSON.stringify(detail.body);
      expect(response).toContain(f.sheet.normalizedProductNameZh);
      for (const [field, value] of Object.entries(f.privateContact)) {
        expect(response).not.toContain(field);
        expect(response).not.toContain(value);
      }
    } finally {
      await f.close();
    }
  }, 45_000);
});
