import {
  createSourcingFixture,
  describeSourcingDb,
} from '../sourcing-ops/sourcing-integration-fixture';

describeSourcingDb('H7 guest supplier session', () => {
  it.each(['COMPLETED', 'CANCELLED'] as const)(
    'limits guest access when the deal is %s',
    async (status) => {
      const f = await createSourcingFixture();
      try {
        const id = await f.quote('12');
        const quote = await f.prisma.warehouseQuoteHistory.findFirstOrThrow({
          where: { rfqId: id },
        });
        await f.api
          .post(f.vnPath(id) + '/proposals')
          .set(f.vn.auth)
          .send({
            options: [
              { quoteId: quote.id, priceCny: '15', exchangeRate: '3500', notes: '', specs: [] },
            ],
          })
          .expect(201);
        const buyerPath = '/api/v1/sourcing-requests/' + id + '/proposals';
        const options = await f.api.get(buyerPath).set(f.buyer.auth).expect(200);
        const selected = await f.api
          .post(buyerPath + '/' + options.body[0].id + '/select')
          .set(f.buyer.auth)
          .expect(200);
        const { orderId, dealRoomId } = selected.body;
        const profile = '/api/v1/staff/sourcing-warehouse/suppliers/' + quote.warehouseSupplierId;
        const history = profile + '/cooperation';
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
        const session = await claim().expect(201);
        await claim().expect(403);
        const guest = { Authorization: 'Bearer ' + session.body.token };
        const room = '/api/v1/guest/deals/' + dealRoomId;
        await f.api.get(room).set(guest).expect(200);
        await f.api.get('/api/v1/guest/deals/other-room').set(guest).expect(403);
        await f.api.get('/api/v1/sourcing-requests').set(guest).expect(403);
        await f.api
          .post(room + '/messages')
          .set(guest)
          .send({ body: '样品准备好了' })
          .expect(201);
        await f.prisma.order.update({ where: { id: orderId }, data: { status } });
        const closed = await f.api.get(history).set(f.vn.auth).expect(200);
        expect(closed.body).toMatchObject({
          total: 1,
          active: 0,
          completed: status === 'COMPLETED' ? 1 : 0,
          cancelled: status === 'CANCELLED' ? 1 : 0,
          items: [{ status, guestJoinedAt: expect.any(String) }],
        });
        expect((await f.api.get(room).set(guest).expect(200)).body.readonly).toBe(true);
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
      } finally {
        await f.close();
      }
    },
    45_000,
  );
});
