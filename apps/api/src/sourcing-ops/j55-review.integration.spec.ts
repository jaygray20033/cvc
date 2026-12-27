import { reviewedTerms } from './sourcing-integration-fixture';
import { createSourcingFixture, describeSourcingDb } from './sourcing-integration-fixture';

describeSourcingDb('J5.5 reviewed options to Deal Room', () => {
  it('separates review, media, notifications and chat and handles concurrent retries', async () => {
    const f = await createSourcingFixture();
    const db = f.prisma;
    const files: string[] = [];
    const file = async (ownerId: string, pending = false) => {
      const doc = await db.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId,
          bucket: 'private',
          s3Key: 'j55-' + f.key + '-' + files.length,
          declaredMime: 'application/pdf',
          purpose: 'general',
          sizeBytes: 10,
          status: 'READY',
          scanStatus: pending ? 'PENDING' : 'CLEAN',
        },
      });
      files.push(doc.id);
      return doc.id;
    };
    try {
      const { id, taskPath } = await f.prepareQuote();
      const sibling = await f.user('sales', 'VN_INTAKE');
      const outsider = await f.user('buyer');
      const supplier = await f.registeredSupplier();
      const known = await db.warehouseSupplier.create({
        data: {
          supplierId: supplier.supplierId,
          ...f.company(),
          legalNameZh: f.supplierName,
          firstSourceChannel: '1688',
        },
      });
      const otherName = f.supplierName + '乙';
      f.supplierNames.push(otherName);
      const internal = await file(f.cn.id),
        evidence = await file(f.vn.id),
        privateCard = await file(f.buyer.id);
      const pending = await file(f.vn.id, true),
        catalogue = await file(f.vn.id);
      const channel = 'internal-channel-' + f.key,
        contact = 'wx-' + f.key;
      await f.api
        .post(taskPath + '/submit-results')
        .set(f.cn.auth)
        .send({
          expectedVersion: f.versions.get(taskPath),
          sourcingChannelsUsed: ['INTERNAL_DB', '1688'],
          options: [
            {
              sourceChannel: 'INTERNAL_DB',
              existingWarehouseSupplierId: known.id,
              sourceNote: channel,
              product: f.product,
              ...f.pricing,
              unitPriceCny: '11.9281',
              quantity: 200,
              province: '广东',
              establishedYear: 2014,
              contactWechat: contact,
              certificationsSummary: 'CE ' + contact,
              warrantyTerms: 'WeChat: private-id',
              quoteAttachmentFileIds: [internal],
            },
            {
              sourceChannel: '1688',
              ...f.company(1),
              legalNameZh: otherName,
              product: f.product,
              ...f.pricing,
              unitPriceCny: '12.7654',
              quantity: 200,
              province: '浙江',
              factoryScale: 'https://example.com/a https://example.com/b',
              leadTimeDays: 15,
            },
          ],
        })
        .expect(200);
      await db.warehouseSupplier.update({
        where: { id: known.id },
        data: { businessCardFileId: privateCard, businessLicenseFileId: evidence },
      });
      const candidates = f.vnPath(id) + '/proposal-candidates';
      const buyer = '/api/v1/sourcing-requests/' + id + '/proposals';
      const get = (path: string, auth = f.buyer.auth) => f.api.get(path).set(auth);
      expect((await get(buyer).expect(200)).body).toEqual([]);
      await get(candidates, sibling.auth).expect(403);
      const rows: { id: string; sourceChannel: string }[] = (
        await get(candidates, f.vn.auth).expect(200)
      ).body;
      expect(rows).toHaveLength(2);
      const options = ['INTERNAL_DB', '1688'].map((source, i) => ({
        quoteId: rows.find((q) => q.sourceChannel === source)!.id,
        priceCny: i ? '18' : '16',
        exchangeRate: '3500',
        terms: reviewedTerms,
        specs: [],
        notes: 'Giao hàng theo mẫu',
        mediaFileIds: i ? [] : [catalogue],
      }));
      const publish = (data: object, auth = f.vn.auth) =>
        f.api
          .post(f.vnPath(id) + '/proposals')
          .set(auth)
          .send(data);
      await publish({ options }).expect(400);
      await publish({ options, reviewed: true }, sibling.auth).expect(409);
      await db.warehouseAccess.create({
        data: { userId: f.vn.id, contacts: true, costs: false, exportExcel: false },
      });
      await get(candidates, f.vn.auth).expect(403);
      await publish({ options, reviewed: true }).expect(403);
      await db.warehouseAccess.update({ where: { userId: f.vn.id }, data: { costs: true } });
      await publish({ options, reviewed: true }).expect(422);
      const material = f.vnPath(id) + '/quotes/' + options[0].quoteId + '/materials/';
      await get(material + internal + '/download', f.vn.auth).expect(404);
      const path = material + catalogue;
      await f.api
        .post(path + '/review')
        .set(f.vn.auth)
        .send({ decision: 'PENDING', sequence: 0 })
        .expect(200);
      const proof = await f.inspect(path, 10);
      await f.api
        .post(path + '/review')
        .set(f.vn.auth)
        .send({
          decision: 'SHARED',
          sequence: 1,
          proof,
          checks: { contact: true, cost: true, source: true, identity: true, internal: true },
        })
        .expect(200);
      await f.approve(id, { options });
      for (const invalid of [
        { notes: contact },
        { notes: channel },
        { notes: f.supplierName },
        { mediaFileIds: [catalogue] },
        { mediaFileIds: [pending] },
        { mediaFileIds: [evidence] },
        { mediaFileIds: [internal] },
      ]) {
        await publish({
          reviewed: true,
          options: [options[0], { ...options[1], ...invalid }],
        }).expect(422);
      }
      expect(await db.sourcingOptionProposal.count({ where: { requestId: id } })).toBe(0);
      const notifications = { userId: f.buyer.id, event: 'sourcing.proposals_published' };
      expect(await db.notification.count({ where: notifications })).toBe(0);
      const readSla = async () =>
        (await get(f.vnPath(id), f.vn.auth).expect(200)).body.intakeSheet.sla;
      expect((await readSla()).completedAt).toBeNull();
      const proposed = await f.api
        .post(f.vnPath(id) + '/proposal-preview')
        .set(f.vn.auth)
        .send({ reviewed: true, options })
        .expect(200);
      expect(proposed.body.options[0].mediaFileIds).toEqual([catalogue]);
      expect(proposed.text).not.toContain(internal);
      await publish({
        reviewed: true,
        options,
        previewVersion: proposed.body.previewVersion,
      }).expect(201);
      const first = await readSla();
      expect(first.completedAt).toBeTruthy();
      await publish({ reviewed: true, options }).expect(409);
      expect(await readSla()).toMatchObject({
        completedAt: first.completedAt,
        remainingMs: first.remainingMs,
      });
      const notices = await db.notification.findMany({ where: notifications });
      expect(notices).toHaveLength(1);
      expect(notices[0].data).toMatchObject({ requestId: id, count: 2 });
      const safe = (text: string) => {
        for (const value of [
          channel,
          contact,
          'private-id',
          'example.com/a',
          'example.com/b',
          '11.9281',
          '12.7654',
          'sourceChannel',
          'quoteHistoryId',
          'warehouseSupplierId',
          'sourceNote',
          'unitPriceCny',
          'exchangeRateUsed',
          internal,
          evidence,
          privateCard,
          known.id,
        ])
          expect(text).not.toContain(value);
      };
      safe((await get('/api/v1/notifications').expect(200)).text);
      await get(buyer, outsider.auth).expect(404);
      const compared = await get(buyer).expect(200);
      safe(compared.text);
      expect(compared.text).not.toContain(f.supplierName);
      expect(compared.body).toMatchObject([
        {
          optionCode: '01',
          displayUnitPriceVnd: '56000',
          mediaFileIds: [catalogue],
          warrantyTerms: reviewedTerms.warrantyTerms,
          anonymizedSupplierSummary: {
            province: '广东',
            establishedYear: 2014,
            certificationsSummary: null,
          },
        },
        {
          optionCode: '02',
          displayUnitPriceVnd: '63000',
          leadTimeDays: 15,
          anonymizedSupplierSummary: { factoryScale: null },
        },
      ]);
      const [a, b] = compared.body as { id: string }[];
      const download = buyer + '/' + a.id + '/files/';
      await get(download + internal).expect(404);
      await get(download + catalogue, outsider.auth).expect(404);
      await get(buyer + '/' + b.id + '/files/' + catalogue).expect(404);
      const link = await get(download + catalogue).expect(200);
      expect(link.body.mime).toBe('application/pdf');
      expect(link.body.url).toBeTruthy();
      const select = (optionId: string, auth = f.buyer.auth) =>
        f.api
          .post(buyer + '/' + optionId + '/select')
          .set(auth)
          .send({ boardVersion: compared.body[0].boardVersion });
      await select(a.id, outsider.auth).expect(404);
      const versions = await db.sourcingRevision.findMany({
        where: { requestId: id, kind: 'PUBLICATION' },
      });
      expect(versions).toHaveLength(2);
      const rev = versions.find((x) => x.proposalId === a.id)!;
      const revoke = f.vnPath(id) + '/revisions/' + rev.id + '/files/' + catalogue + '/revoke';
      await f.api
        .post(revoke)
        .set(f.cn.auth)
        .send({ target: 'BUYER', confirmed: true })
        .expect(403);
      await f.api
        .post(revoke)
        .set(f.vn.auth)
        .send({ target: 'BUYER', confirmed: true })
        .expect(200);
      await get(link.body.url).expect(404);
      const reopened = await get(f.vnPath(id) + '/proposals', f.vn.auth).expect(200);
      expect(reopened.body[0].mediaFileIds).toEqual([]);
      await get(download + catalogue).expect(404);
      const blocked = versions.find((x) => x.proposalId === b.id)!;
      const question = await db.sourcingMessage.create({
        data: {
          requestId: id,
          recordedById: f.cn.id,
          occurredAt: new Date(),
          speaker: 'CN',
          body: 'IP65?',
        },
      });
      await db.sourcingIssue.create({
        data: {
          requestId: id,
          field: 'specs',
          optionId: blocked.optionId,
          questionId: question.id,
        },
      });
      await select(b.id).expect(409);
      const results = await Promise.all([select(a.id), select(a.id)]);
      expect(await db.sourcingLifecycle.findUnique({ where: { requestId: id } })).toMatchObject({
        selectedRevisionId: versions.find((x) => x.proposalId === a.id)?.id,
        selectedById: f.buyer.id,
      });
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(results[1].body).toEqual(results[0].body);
      await select(b.id).expect(404);
      expect(await db.order.count({ where: { sourcingRequestId: id } })).toBe(1);
      const crm = await f.api
        .get('/api/v1/admin/crm/sourcing-buyers/' + f.buyer.id)
        .set(f.vn.auth)
        .expect(200);
      expect(crm.body.items[0]).toMatchObject({
        offers: expect.arrayContaining([
          expect.objectContaining({ selected: true, status: 'SELECTED' }),
          expect.objectContaining({ selected: false, status: 'SUPERSEDED' }),
        ]),
        orders: [{ status: 'NEGOTIATING' }],
      });
      expect(JSON.stringify(crm.body)).not.toMatch(
        /warehouseSupplier|quoteHistory|exchangeRateUsed|contactPhone|internal-channel-/,
      );
      await f.api.get('/api/v1/admin/crm/sourcing-buyers').set(f.cn.auth).expect(403);
      expect(await db.dealRoom.count({ where: { sourcingRequestId: id } })).toBe(1);
      expect(
        await db.notification.count({
          where: { userId: supplier.userId, event: 'sourcing.room_invitation' },
        }),
      ).toBe(1);
      const room = '/api/v1/deal-rooms/' + results[0].body.dealRoomId;
      await f.api
        .post(room + '/messages')
        .set(f.buyer.auth)
        .send({ body: 'private', attachmentIds: [privateCard] })
        .expect(403);
      await f.api
        .post(room + '/messages')
        .set(f.buyer.auth)
        .send({ body: 'Xin chào' })
        .expect(201);
      const chat = await get(room + '/messages').expect(200);
      expect(chat.body.messages).toHaveLength(1);
      safe(chat.text);
      await get(room, f.vn.auth).expect(200);
      const order = await db.order.findUniqueOrThrow({ where: { id: results[0].body.orderId } });
      expect(order.totalAmount.toString()).toBe('11200000');
      safe((await get(room).expect(200)).text);
      safe((await get('/api/v1/notifications').expect(200)).text);
    } finally {
      // Keep evidence referenced by immutable file reviews in the isolated fixture.
      await f.close();
    }
  }, 120000);
});
