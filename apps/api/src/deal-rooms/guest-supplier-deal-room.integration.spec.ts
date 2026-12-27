import { reviewedTerms } from '../sourcing-ops/sourcing-integration-fixture';
import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';
import { ensureSupplierWarehouse, lockSupplier } from '../suppliers/supplier-warehouse';

describeSourcingDb('H7 guest supplier session', () => {
  it.each([
    ['COMPLETED', 'manual'],
    ['COMPLETED', 'automatic'],
    ['CANCELLED', 'none'],
  ] as const)(
    'limits guest access when the deal is %s (link: %s)',
    async (status, mode) => {
      const f = await createSourcingFixture();
      try {
        const id = await f.quote('12');
        const quote = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
          where: { rfqId: id },
        });
        await f.api
          .post(f.vnPath(id) + '/proposals')
          .set(f.vn.auth)
          .send(
            await f.approve(id, {
              reviewed: true,
              options: [
                {
                  quoteId: quote.id,
                  priceCny: '15',
                  exchangeRate: '3500',
                  terms: reviewedTerms,
                  notes: '',
                  specs: [],
                },
              ],
            }),
          )
          .expect(201);
        const buyerPath = '/api/v1/sourcing-requests/' + id + '/proposals';
        const options = await f.api.get(buyerPath).set(f.buyer.auth).expect(200);
        const selected = await f.api
          .post(buyerPath + '/' + options.body[0].id + '/select')
          .set(f.buyer.auth)
          .send({ boardVersion: options.body[0].boardVersion })
          .expect(200);
        const { orderId, dealRoomId } = selected.body;
        const order = () => f.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
        const initial = (await order()).totalAmount;
        expect(initial.toString()).toBe('10500000');
        await f.api
          .get('/api/v1/deal-rooms/' + dealRoomId)
          .set(f.vn.auth)
          .expect(200);
        const profile = '/api/v1/staff/sourcing-warehouse/suppliers/' + quote.warehouseSupplierId;
        const history = profile + '/cooperation';
        const directory = '/api/v1/staff/sourcing-warehouse/suppliers?q=' + f.key;
        expect(
          (
            await f.api
              .get(directory + '&account=external')
              .set(f.vn.auth)
              .expect(200)
          ).body.total,
        ).toBe(1);
        expect((await f.api.get(profile).set(f.vn.auth).expect(200)).body.account).toBe('external');
        await f.api.get(history).set(f.buyer.auth).expect(403);
        const opened = await f.api.get(history).set(f.cn.auth).expect(200);
        expect(opened.body).toMatchObject({
          total: 1,
          active: 1,
          completed: 0,
          cancelled: 0,
          items: [{ status: 'NEGOTIATING', guestJoinedAt: null }],
        });
        expect(opened.body.items[0]).not.toHaveProperty('buyerId');
        const invitation = await f.api
          .post('/api/v1/deal-rooms/' + dealRoomId + '/guest-invite')
          .set(f.vn.auth)
          .send({ withPin: false })
          .expect(201);
        const claim = () =>
          f.api.post('/api/v1/guest/deals/claim').send({
            token: invitation.body.path.split('/').pop(),
            name: '测试代表',
          });
        const preview = () =>
          f.api
            .post('/api/v1/guest/deals/preview')
            .send({ token: invitation.body.path.split('/').pop() });
        expect((await preview().expect(201)).body.requiresPin).toBe(false);
        const session = await claim().expect(201);
        await claim().expect(403);
        const guest = { Authorization: 'Bearer ' + session.body.token };
        const room = '/api/v1/guest/deals/' + dealRoomId;
        expect((await f.api.get(room).set(guest).expect(200)).body.guestName).toBe(
          f.supplierName + ' · 测试代表',
        );
        await f.api.get('/api/v1/guest/deals/other-room').set(guest).expect(403);
        await f.api.get('/api/v1/sourcing-requests').set(guest).expect(403);
        await f.api
          .post(room + '/messages')
          .set(guest)
          .send({ body: '样品准备好了' })
          .expect(201);
        expect((await order()).totalAmount).toEqual(initial);
        await f.prisma.order.update({ where: { id: orderId }, data: { status } });
        expect((await preview().expect(403)).body.code).toBe('GUEST_CLOSED');
        const closed = await f.api.get(history).set(f.vn.auth).expect(200);
        expect(closed.body).toMatchObject({
          total: 1,
          active: 0,
          completed: status === 'COMPLETED' ? 1 : 0,
          cancelled: status === 'CANCELLED' ? 1 : 0,
          items: [{ status, guestJoinedAt: expect.any(String) }],
        });
        expect((await f.api.get(room).set(guest).expect(200)).body.readonly).toBe(true);
        if (status === 'COMPLETED') {
          const admin = await f.user('admin');
          const official = await f.user('supplier');
          const oldOrder = await f.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
          f.extraSupplierIds.push(oldOrder.supplierId);
          const code = 'CN' + f.key.toUpperCase();
          await f.prisma.warehouseSupplier.update({
            where: { id: quote.warehouseSupplierId },
            data: { unifiedSocialCreditCode: code },
          });
          await f.api
            .post(profile + '/contacts')
            .set(f.vn.auth)
            .send({ channel: 'WECHAT', summary: 'Follow up' })
            .expect(201);
          const company = await f.prisma.supplier.create({
            data: {
              name: f.supplierName,
              taxId: code,
              accounts: { create: { userId: official.id } },
            },
          });
          f.extraSupplierIds.push(company.id);
          const body = { companyId: company.id, creditCode: code };
          const link = (auth: typeof admin.auth, payload = body) =>
            f.api
              .post(profile + '/link-account')
              .set(auth)
              .send(payload);
          await link(f.vn.auth).expect(403);
          await link(admin.auth).expect(403);
          await f.prisma.userRole.create({ data: { userId: admin.id, role: 'admin_super' } });
          await f.prisma.user.update({
            where: { id: official.id },
            data: { emailVerifiedAt: null },
          });
          await link(admin.auth).expect(409);
          await f.prisma.user.update({
            where: { id: official.id },
            data: { emailVerifiedAt: new Date() },
          });
          await link(admin.auth, { ...body, creditCode: 'wrong' }).expect(409);
          expect(
            (await f.api.get(profile).set(admin.auth).expect(200)).body.candidate,
          ).toMatchObject(body);
          expect((await f.api.get(profile).set(f.vn.auth).expect(200)).body.candidate).toBeNull();
          if (mode === 'automatic') {
            const result = await f.prisma.$transaction(async (tx) => {
              await lockSupplier(tx, company.id);
              return ensureSupplierWarehouse(tx, company.id);
            });
            expect(result).toEqual({
              id: quote.warehouseSupplierId,
              previousId: oldOrder.supplierId,
              action: 'linked',
            });
            expect(
              await f.prisma.warehouseQuoteHistory.findUnique({ where: { id: quote.id } }),
            ).toEqual(quote);
          } else {
            const attempts = await Promise.all([link(admin.auth), link(admin.auth)]);
            expect(attempts.map((a) => a.status).sort()).toEqual([200, 409]);
          }
          expect((await f.api.get(profile).set(f.vn.auth).expect(200)).body).toMatchObject({
            account: 'linked',
            firstSourceChannel: '1688',
            quoteCount: 1,
            quotes: [{ id: quote.id }],
          });
          expect(
            (
              await f.api
                .get(directory + '&account=linked')
                .set(f.vn.auth)
                .expect(200)
            ).body.total,
          ).toBe(1);
          expect((await f.api.get(history).set(f.vn.auth).expect(200)).body.completed).toBe(1);
          const cnLookup = (account: string) =>
            f.api
              .get('/api/v1/staff/cn-sourcing/suppliers')
              .query({ id: quote.warehouseSupplierId, account })
              .set(f.cn.auth)
              .expect(200);
          expect((await cnLookup('external')).body.items).toEqual([]);
          expect((await cnLookup('linked')).body.items).toMatchObject([
            {
              id: quote.warehouseSupplierId,
              account: 'linked',
              canUseInternal: true,
              firstSourceChannel: '1688',
            },
          ]);
          expect(
            (
              await f.api
                .get(profile + '/contacts')
                .set(f.vn.auth)
                .expect(200)
            ).body.items[0].summary,
          ).toBe('Follow up');
          await f.api.get(profile).set(official.auth).expect(403);
          expect(await f.prisma.order.findUnique({ where: { id: orderId } })).toEqual(oldOrder);
          expect(await f.prisma.supplierStore.count({ where: { supplierId: company.id } })).toBe(0);
          expect(
            await f.prisma.dealRoomMember.count({
              where: { roomId: dealRoomId, userId: official.id },
            }),
          ).toBe(0);
        }
        await f.api
          .post(room + '/messages')
          .set(guest)
          .send({ body: '更新' })
          .expect(403);
        await f.api
          .post(room + '/offers')
          .set(guest)
          .send({ unitPrice: 20000, quantity: 200 })
          .expect(403);
        await f.prisma.dealRoomGuestInvite.update({
          where: { dealRoomId },
          data: { expiresAt: new Date(0) },
        });
        expect((await f.api.get(room).set(guest).expect(403)).body.code).toBe('GUEST_EXPIRED');
      } finally {
        await f.close();
      }
    },
    45_000,
  );
});
