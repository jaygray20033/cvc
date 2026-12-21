import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RedisService } from '../redis/redis.service';
import { DealSupportService } from './deal-support.service';
import { DealRoomMessagesService } from './messages.service';

// Integration tests for P4.13 (Deal Room chat): cursor pagination, attachment
// permissions, XSS neutralisation, read receipts, send rate limiting and the
// message.new realtime push between two accounts. RUN_DB_TESTS=1 required.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4h-test-';
const SUPPLIER_PREFIX = 'P4H Supplier ';
const ORDER_PREFIX = 'P4H-';
const FILE_PREFIX = 'p4h/';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let realtime: RealtimeService;
let redis: RedisService;
let messages: DealRoomMessagesService;
let baseUrl = '';

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let buyer: TestUser;
let supplierUser: TestUser;
let sales: TestUser;
let outsider: TestUser;
let supplierId: string;

const roomIds: string[] = [];
const sockets: Socket[] = [];

function makeEmail(): string {
  return `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
}

async function createUser(roles: string[]): Promise<TestUser> {
  const email = makeEmail();
  const user = await prisma.user.create({
    data: { email, passwordHash: 'x', emailVerifiedAt: new Date(), status: 'ACTIVE' },
  });
  await prisma.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, role })) });
  const sessionId = randomUUID();
  await prisma.session.create({
    data: {
      id: sessionId,
      userId: user.id,
      familyId: randomUUID(),
      refreshHash: tokens.hashToken(randomUUID()),
      activeRole: roles[0],
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });
  return {
    id: user.id,
    email,
    accessToken: tokens.accessToken({ sub: user.id, email, sid: sessionId, role: roles[0] }),
  };
}

async function cleanup(): Promise<void> {
  const rooms = await prisma.dealRoom.findMany({
    where: { order: { orderNo: { startsWith: ORDER_PREFIX } } },
    select: { id: true },
  });
  for (const room of rooms) await redis.del(`realtime:dealroom:${room.id}:members`);
  await redis.deleteByPattern('chat:send:*');

  await prisma.dealRoom.deleteMany({ where: { id: { in: rooms.map((room) => room.id) } } });
  await prisma.order.deleteMany({ where: { orderNo: { startsWith: ORDER_PREFIX } } });
  await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
  const suppliers = await prisma.supplier.findMany({
    where: { name: { startsWith: SUPPLIER_PREFIX } },
    select: { id: true },
  });
  await prisma.supplier.deleteMany({ where: { id: { in: suppliers.map((row) => row.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
}

async function createRoom(label: string): Promise<string> {
  const order = await prisma.order.create({
    data: {
      orderNo: `${ORDER_PREFIX}${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
      buyerId: buyer.id,
      supplierId,
      status: 'NEGOTIATING',
      stageIndex: 0,
      totalAmount: 1_000_000,
      currency: 'VND',
    },
  });
  const room = await prisma.dealRoom.create({
    data: {
      orderId: order.id,
      title: `P4H ${label}`,
      members: {
        create: [
          { userId: buyer.id, role: 'buyer' },
          { userId: supplierUser.id, role: 'supplier' },
          { userId: sales.id, role: 'sales' },
        ],
      },
    },
  });
  roomIds.push(room.id);
  for (const member of [buyer, supplierUser, sales]) {
    await realtime.grantDealRoomAccess(room.id, member.id);
  }
  return room.id;
}

async function createFile(
  owner: TestUser,
  suffix: string,
  overrides: { status?: 'UPLOADING' | 'READY' | 'REJECTED'; scanStatus?: 'CLEAN' | 'PENDING' } = {},
): Promise<string> {
  const file = await prisma.fileObject.create({
    data: {
      ownerType: 'user',
      ownerId: owner.id,
      bucket: 'cvc-private',
      s3Key: `${FILE_PREFIX}${suffix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      declaredMime: 'image/png',
      sizeBytes: 2048,
      status: overrides.status ?? 'READY',
      scanStatus: overrides.scanStatus ?? 'CLEAN',
    },
  });
  return file.id;
}

function connect(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(baseUrl, {
      path: '/ws',
      transports: ['websocket'],
      auth: { token },
      reconnection: false,
      timeout: 3000,
    });
    sockets.push(socket);
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

function joinRoom(socket: Socket, room: string): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => {
    socket
      .timeout(3000)
      .emit('room:join', { room }, (err: unknown, ack: { ok: boolean; reason?: string }) => {
        if (err) resolve({ ok: false, reason: 'timeout' });
        else resolve(ack);
      });
  });
}

function onceEvent<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, (payload: T) => resolve(payload)));
}

describeDb('Deal Room chat (P4.13)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    await app.listen(0);
    baseUrl = await app.getUrl();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    realtime = app.get(RealtimeService);
    redis = app.get(RedisService);
    messages = app.get(DealRoomMessagesService);
    await cleanup();

    buyer = await createUser(['buyer']);
    supplierUser = await createUser(['supplier']);
    sales = await createUser(['sales']);
    outsider = await createUser(['buyer']);

    const supplier = await prisma.supplier.create({
      data: { name: `${SUPPLIER_PREFIX}${Date.now()}`, status: 'ACTIVE' },
    });
    supplierId = supplier.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true },
    });
  }, 90_000);

  afterAll(async () => {
    for (const socket of sockets) socket.close();
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  it('J4.1 counts only personal unread messages, independently of the notification bell', async () => {
    const id = await createRoom('header');
    const room = await prisma.dealRoom.findUniqueOrThrow({ where: { id } });
    const admin = await createUser(['admin', 'admin_support']);
    const summary = (who: TestUser) => api().get('/api/v1/support/unread-summary').set(auth(who));
    const base = '/api/v1/deal-rooms/' + id;
    const ticket = await api()
      .post('/api/v1/support/tickets')
      .set(auth(buyer))
      .send({
        subject: 'Kiểm tra đơn hàng',
        category: 'ORDER',
        priority: 'NORMAL',
        message: 'Xin kiểm tra tình trạng đơn hàng này.',
      })
      .expect(201);
    const ticketId = ticket.body.id;
    const reply = (internal: boolean) =>
      api()
        .post('/api/v1/admin/support/tickets/' + ticketId + '/messages')
        .set(auth(admin))
        .send({ body: 'CVC đã tiếp nhận.', internal })
        .expect(201);
    const read = (who: TestUser, ids: string[]) =>
      api()
        .post('/api/v1/support/tickets/' + ticketId + '/read')
        .set(auth(who))
        .send({ messageIds: ids });
    await reply(true);
    await api()
      .post(base + '/messages')
      .set(auth(buyer))
      .send({ body: 'My message' })
      .expect(201);
    await messages.postSystemMessage(id, 'System event');
    await summary(sales).expect(403);
    await summary(buyer).expect(200, {
      unreadCount: 0,
      dealCount: 0,
      supportCount: 0,
      ticketId: null,
      orderId: null,
    });
    const sent = await api()
      .post(base + '/messages')
      .set(auth(supplierUser))
      .send({ body: '有货' })
      .expect(201);
    expect((await summary(buyer).expect(200)).body).toMatchObject({
      unreadCount: 1,
      dealCount: 1,
      orderId: room.orderId,
    });
    const staff = await reply(false);
    const staffId = staff.body.messages.find(
      (m: { fromStaff: boolean; internal: boolean }) => m.fromStaff && !m.internal,
    ).id;
    const both = { unreadCount: 2, dealCount: 1, supportCount: 1, ticketId, orderId: room.orderId };
    await summary(buyer).expect(200, both);
    await summary(outsider).expect(200, {
      unreadCount: 0,
      dealCount: 0,
      supportCount: 0,
      ticketId: null,
      orderId: null,
    });
    await read(outsider, [staffId]).expect(404);
    await read(buyer, []).expect(400);
    await api().post('/api/v1/notifications/read-all').set(auth(buyer)).expect(200);
    await api()
      .get('/api/v1/support/tickets/' + ticketId)
      .set(auth(buyer))
      .expect(200);
    await summary(buyer).expect(200, both);
    await api()
      .post(base + '/read')
      .set(auth(buyer))
      .send({ messageId: sent.body.id })
      .expect(200);
    await summary(buyer).expect(200, {
      unreadCount: 1,
      dealCount: 0,
      supportCount: 1,
      ticketId,
      orderId: null,
    });
    await read(buyer, [staffId, staffId]).expect(200, { marked: 1 });
    await read(buyer, [staffId]).expect(200, { marked: 0 });
    expect((await summary(buyer).expect(200)).body.unreadCount).toBe(0);
  });

  it('J4.3 counts supplier and assigned Sales messages independently of bell reads', async () => {
    const first = await createRoom('count-supplier');
    const second = await createRoom('count-sales');
    await prisma.dealRoom.update({ where: { id: second }, data: { supportOwnerId: sales.id } });
    const route = (room: string) => '/api/v1/deal-rooms/' + room;
    const count = async (expected: number) => {
      const response = await api()
        .get('/api/v1/support/unread-summary')
        .set(auth(buyer))
        .expect(200);
      expect(response.body.unreadCount).toBe(expected);
    };
    const socket = await connect(buyer.accessToken);
    const send = async (room: string, who: TestUser) => {
      const push = onceEvent(socket, 'inbox.changed');
      const res = await api()
        .post(route(room) + '/messages')
        .set(auth(who))
        .send({ body: 'Message for buyer' })
        .expect(201);
      expect(await push).toEqual({ channel: 'deal' });
      return res.body.id as string;
    };
    await count(0);
    const one = await send(first, supplierUser);
    await count(1);
    const call = await api()
      .post(route(second) + '/support')
      .set(auth(supplierUser))
      .send({ requestKey: randomUUID() })
      .expect(201);
    const path = route(second) + '/support/' + call.body.callId;
    await api()
      .post(path + '/join')
      .set(auth(sales))
      .expect(201);
    const two = await send(second, sales);
    await api()
      .post(path + '/leave')
      .set(auth(sales))
      .expect(201);
    await count(2);
    await api().post('/api/v1/notifications/read-all').set(auth(buyer)).expect(200);
    await count(2);
    await api()
      .post(route(first) + '/read')
      .set(auth(buyer))
      .send({ messageIds: [one, two] })
      .expect(200);
    await count(1);
    await api()
      .post(route(second) + '/read')
      .set(auth(buyer))
      .send({ messageIds: [two] })
      .expect(200);
    await count(0);
    socket.close();
  });

  it('J4.2 pages visible conversations without exposing private notes, other users or read side effects', async () => {
    const roomId = await createRoom('conversation');
    const room = await prisma.dealRoom.findUniqueOrThrow({
      where: { id: roomId },
      include: { order: true },
    });
    const staff = await createUser(['admin', 'admin_support']);
    const at = (seconds: number) => new Date(Date.UTC(2037, 0, 1, 0, 0, seconds));
    const ticket = await prisma.supportTicket.create({
      data: {
        userId: buyer.id,
        ticketNo: 'MSG-' + roomId,
        subject: 'Private question',
        lastMessageAt: at(5),
        messages: {
          create: [
            { authorId: buyer.id, body: 'Question', createdAt: at(0) },
            {
              authorId: staff.id,
              fromStaff: true,
              ownerUnread: true,
              body: 'Private reply',
              createdAt: at(2),
            },
            {
              authorId: staff.id,
              fromStaff: true,
              internal: true,
              body: 'Hidden staff note',
              createdAt: at(5),
            },
          ],
        },
      },
    });
    await prisma.message.createMany({
      data: [
        { roomId, senderId: supplierUser.id, body: 'First', createdAt: at(1) },
        {
          roomId,
          senderId: supplierUser.id,
          body: '茶 &amp;   coffee',
          createdAt: at(3),
          data: { private: 'Hidden metadata' },
        },
        { roomId, type: 'SYSTEM', body: 'Hidden event', createdAt: at(4) },
      ],
    });
    const get = (user: TestUser, query = '') =>
      api()
        .get('/api/v1/support/conversations' + query)
        .set(auth(user));
    await get(sales).expect(403);
    await get(supplierUser).expect(403);
    await get(buyer, '?limit=0').expect(400);
    await get(buyer, '?userId=' + outsider.id).expect(400);
    await get(outsider).expect(200, { items: [], hasMore: false });
    const first = await get(buyer, '?limit=1')
      .expect(200)
      .expect('Cache-Control', /no-store/);
    expect(first.body).toEqual({
      items: [
        {
          channel: 'deal',
          orderId: room.orderId,
          reference: room.order?.orderNo,
          title: null,
          sender: 'supplier',
          senderName: null,
          preview: '茶 & coffee',
          createdAt: at(3).toISOString(),
          unreadCount: 2,
        },
      ],
      hasMore: true,
    });
    const second = await get(buyer, '?limit=1&page=2').expect(200);
    expect(second.body.items).toEqual([
      {
        channel: 'support',
        ticketId: ticket.id,
        reference: ticket.ticketNo,
        title: ticket.subject,
        sender: 'staff',
        senderName: null,
        preview: 'Private reply',
        createdAt: at(2).toISOString(),
        unreadCount: 1,
      },
    ]);
    const summary = await api().get('/api/v1/support/unread-summary').set(auth(buyer)).expect(200);
    expect(summary.body).toMatchObject({
      orderId: room.orderId,
      ticketId: ticket.id,
      dealCount: 2,
      supportCount: 1,
    });
    await prisma.supportMessage.create({
      data: { ticketId: ticket.id, authorId: buyer.id, body: '💬'.repeat(128), createdAt: at(6) },
    });
    const list = await get(buyer).expect(200);
    expect(list.body.items[0]).toMatchObject({
      channel: 'support',
      sender: 'self',
      preview: '💬'.repeat(120) + '…',
      unreadCount: 1,
    });
    expect(list.body.items[1]).toEqual(first.body.items[0]);
    expect(list.text).not.toMatch(/Hidden|example\.com/);
  });

  it('J4.3 refreshes both personal sockets with channel-only signals and deduplicates visible receipts', async () => {
    const roomId = await createRoom('visible');
    const sockets = await Promise.all(
      [buyer, buyer, outsider].map((user) => connect(user.accessToken)),
    );
    const signals = sockets.map((socket) => {
      const events: unknown[] = [];
      socket.on('inbox.changed', (event) => events.push(event));
      return events;
    });
    const admin = await createUser(['admin', 'admin_support']);
    const ticket = await api()
      .post('/api/v1/support/tickets')
      .set(auth(buyer))
      .send({
        subject: 'Personal inbox',
        category: 'ORDER',
        priority: 'NORMAL',
        message: 'Waiting for a response',
      })
      .expect(201);
    const id = ticket.body.id;
    const reply = (internal: boolean) =>
      api()
        .post('/api/v1/admin/support/tickets/' + id + '/messages')
        .set(auth(admin))
        .send({ body: internal ? 'Hidden' : 'Support answer', internal })
        .expect(201);
    await reply(true);
    const answer = await reply(false);
    const replyId = answer.body.messages.find(
      (m: { ownerUnread: boolean; fromStaff: boolean; internal: boolean }) =>
        m.fromStaff && !m.internal,
    ).id;
    const readSupport = () =>
      api()
        .post('/api/v1/support/tickets/' + id + '/read')
        .set(auth(buyer))
        .send({ messageIds: [replyId] })
        .expect(200);
    await readSupport();
    await readSupport();
    const base = '/api/v1/deal-rooms/' + roomId;
    const send = (body: string) =>
      api()
        .post(base + '/messages')
        .set(auth(supplierUser))
        .send({ body })
        .expect(201);
    const first = await send('Outside viewport');
    const second = await send('Visible now');
    const read = (user: TestUser, messageIds: string[]) =>
      api()
        .post(base + '/read')
        .set(auth(user))
        .send({ messageIds });
    await read(outsider, [second.body.id]).expect(404);
    await read(buyer, []).expect(400);
    const responses = await Promise.all(
      [1, 2].map(() => read(buyer, [second.body.id, second.body.id]).expect(200)),
    );
    expect(responses.map((result) => result.body.marked).sort()).toEqual([0, 1]);
    expect(
      await prisma.messageRead.count({ where: { messageId: first.body.id, userId: buyer.id } }),
    ).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const expected = ['support', 'support', 'support', 'deal', 'deal', 'deal'].map((channel) => ({
      channel,
    }));
    expect(signals).toEqual([expected, expected, []]);
    for (const socket of sockets) socket.close();
  });

  it('J3.2 delivers a bilingual request as chat only until the supplier calls', async () => {
    const id = await createRoom('buyer-template');
    await prisma.dealRoom.update({ where: { id }, data: { supportOwnerId: sales.id } });
    const base = '/api/v1/deal-rooms/' + id;
    const body =
      'Mình cần hỗ trợ để hiểu rõ nội dung này. Anh/chị vui lòng bấm nút Cần CVC hỗ trợ giúp mình nhé.\n我需要协助确认一下这部分内容，请点击「请求 CVC 协助」邀请工作人员加入，谢谢！';
    const notifications = () =>
      prisma.notification.count({
        where: {
          userId: sales.id,
          event: 'deal.support_requested',
          data: { path: '$.roomId', equals: id },
        },
      });
    await api()
      .post(base + '/messages')
      .set(auth(buyer))
      .send({ body, clientMessageId: randomUUID() })
      .expect(201);
    const history = await api()
      .get(base + '/messages')
      .set(auth(supplierUser))
      .expect(200);
    expect(history.body.messages).toEqual([expect.objectContaining({ body, senderRole: 'buyer' })]);
    expect(
      (
        await api()
          .get(base + '/support')
          .set(auth(supplierUser))
          .expect(200)
      ).body,
    ).toMatchObject({ state: 'idle', canRequest: true });
    expect(await prisma.dealSupportCall.count({ where: { roomId: id } })).toBe(0);
    expect(await notifications()).toBe(0);
    await api()
      .get(base + '/messages')
      .set(auth(sales))
      .expect(404);
    await api()
      .post(base + '/support')
      .set(auth(supplierUser))
      .send({ requestKey: randomUUID() })
      .expect(201);
    expect(await notifications()).toBe(1);
  });

  it('J3.1 scopes history, live events and retries to two separate support calls', async () => {
    const id = await createRoom('support');
    await prisma.dealRoom.update({ where: { id }, data: { supportOwnerId: sales.id } });
    const base = '/api/v1/deal-rooms/' + id;
    const other = await createUser(['sales']);
    const socket = await connect(sales.accessToken);
    const channel = 'dealRoom:' + id;
    const ask = (requestKey: string) =>
      api()
        .post(base + '/support')
        .set(auth(supplierUser))
        .send({ requestKey })
        .expect(201);
    const send = (who: TestUser, body: string) =>
      api()
        .post(base + '/messages')
        .set(auth(who))
        .send({ body });
    const roster = async () =>
      (
        await api()
          .get(base + '/members')
          .set(auth(buyer))
          .expect(200)
      ).body.members as { userId: string }[];
    const history = () =>
      api()
        .get(base + '/messages')
        .set(auth(sales));
    expect((await joinRoom(socket, channel)).ok).toBe(false);
    await history().expect(404);
    await api()
      .post(base + '/support')
      .set(auth(buyer))
      .send({ requestKey: randomUUID() })
      .expect(403);
    const file = await createFile(buyer, 'before-support');
    const earlier = await api()
      .post(base + '/messages')
      .set(auth(buyer))
      .send({ body: 'earlier', attachmentIds: [file] })
      .expect(201);
    // J7.2: a known attachment ID must follow the same access window as history.
    const attachment = base + '/attachments/' + earlier.body.attachments[0].id + '/download';
    const download = () => api().get(attachment).set(auth(sales));
    await download().expect(404);
    for (const round of [1, 2]) {
      const key = randomUUID();
      const responses = await Promise.all([ask(key), ask(key), ask(randomUUID())]);
      const callId = responses[0].body.callId;
      expect(responses.every((r) => r.body.state === 'waiting' && r.body.callId === callId)).toBe(
        true,
      );
      expect((await roster()).some((m) => m.userId === sales.id)).toBe(false);
      const path = base + '/support/' + callId;
      await api()
        .post(path + '/join')
        .set(auth(other))
        .expect(404);
      await history().expect(404);
      await download().expect(404);
      await api()
        .post(path + '/join')
        .set(auth(sales))
        .expect(201);
      expect((await roster()).some((m) => m.userId === sales.id)).toBe(true);
      expect((await history().expect(200)).body.messages[0].id).toBe(earlier.body.id);
      await download().expect(200);
      await api().get(attachment).set(auth(other)).expect(404);
      expect((await joinRoom(socket, channel)).ok).toBe(true);
      const reconnected = await connect(sales.accessToken);
      expect((await joinRoom(reconnected, channel)).ok).toBe(true);
      const push = onceEvent(reconnected, 'message.new');
      await send(sales, 'support ' + round).expect(201);
      expect(await push).toEqual({ roomId: id });
      await api()
        .post(path + '/leave')
        .set(auth(sales))
        .expect(201);
      expect((await ask(key)).body.state).toBe('idle');
      expect((await roster()).some((m) => m.userId === sales.id)).toBe(false);
      await history().expect(404);
      await download().expect(404);
      await send(sales, 'after').expect(404);
      await api()
        .post(base + '/read')
        .set(auth(sales))
        .send({ messageId: earlier.body.id })
        .expect(404);
      await api()
        .post('/api/v1/messages/' + earlier.body.id + '/translate?lang=zh')
        .set(auth(sales))
        .expect(404);
      expect((await joinRoom(socket, channel)).ok).toBe(false);
      const unexpected = jest.fn();
      socket.on('message.new', unexpected);
      reconnected.on('message.new', unexpected);
      await send(supplierUser, 'after ' + round).expect(201);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(unexpected).not.toHaveBeenCalled();
      socket.off('message.new', unexpected);
      reconnected.disconnect();
      expect(
        await prisma.dealSupportEvent.count({
          where: { callId, actorId: sales.id, action: { in: ['joined', 'left'] } },
        }),
      ).toBe(2);
    }
    expect(
      await prisma.notification.count({
        where: {
          userId: sales.id,
          event: 'deal.support_requested',
          data: { path: '$.roomId', equals: id },
        },
      }),
    ).toBe(2);
  });

  it('J3.1 escalates once, hands over waiting calls and closes access on completion', async () => {
    const admin = await createUser(['admin', 'admin_ops']);
    const superAdmin = await createUser(['admin', 'admin_super']);
    const finance = await createUser(['admin', 'admin_finance']);
    const second = await createUser(['sales']);
    const id = await createRoom('unassigned');
    const base = '/api/v1/deal-rooms/' + id;
    const {
      body: { callId },
    } = await api()
      .post(base + '/support')
      .set(auth(supplierUser))
      .send({ requestKey: randomUUID() })
      .expect(201);
    const path = base + '/support/' + callId;
    const count = (u: TestUser) =>
      prisma.notification.count({
        where: {
          userId: u.id,
          event: 'deal.support_unassigned',
          data: { path: '$.roomId', equals: id },
        },
      });
    expect(await Promise.all([count(admin), count(superAdmin), count(finance)])).toEqual([1, 1, 0]);
    const assign = (u: TestUser, to: TestUser) =>
      api()
        .post(path + '/assign')
        .set(auth(u))
        .send({ assigneeId: to.id });
    await assign(finance, sales).expect(404);
    await assign(admin, sales).expect(201);
    const service = app.get(DealSupportService);
    await service.sweep();
    expect(await count(admin)).toBe(1);
    await prisma.dealSupportCall.update({
      where: { id: callId },
      data: { assignedAt: new Date(Date.now() - 901000) },
    });
    await Promise.all([service.sweep(), service.sweep()]);
    expect(await count(admin)).toBe(2);
    await assign(superAdmin, second).expect(201);
    await api()
      .post(path + '/join')
      .set(auth(sales))
      .expect(404);
    await api()
      .get(base + '/support')
      .set(auth(sales))
      .expect(404);
    await api()
      .post(path + '/join')
      .set(auth(second))
      .expect(201);
    await assign(admin, sales).expect(409);
    await prisma.dealRoom.update({ where: { id }, data: { status: 'CLOSED' } });
    await api()
      .get(base + '/messages')
      .set(auth(second))
      .expect(404);
    await api()
      .post(base + '/support')
      .set(auth(supplierUser))
      .send({ requestKey: randomUUID() })
      .expect(409);
    await service.sweep();
    expect(await prisma.dealSupportCall.findUnique({ where: { openRoomId: id } })).toBeNull();
  });

  it('sends sanitised text and hides the room from outsiders', async () => {
    const roomId = await createRoom('text');

    const sent = await api()
      .post(`/api/v1/deal-rooms/${roomId}/messages`)
      .set(auth(buyer))
      .send({ body: 'Xin chào <script>alert(1)</script><img src=x onerror=alert(1)>' });
    expect(sent.status).toBe(201);
    expect(sent.body.body).toContain('&lt;script&gt;');
    expect(sent.body.body).not.toContain('<script');
    expect(sent.body.body).not.toContain('<img');
    expect(sent.body.sender.id).toBe(buyer.id);
    expect(sent.body.readCount).toBe(1);
    expect(sent.body.readByMe).toBe(true);

    const listed = await api().get(`/api/v1/deal-rooms/${roomId}/messages`).set(auth(supplierUser));
    expect(listed.status).toBe(200);
    expect(listed.body.messages).toHaveLength(1);
    expect(listed.body.messages[0].readByMe).toBe(false);

    // Empty body is rejected by the DTO.
    expect(
      (
        await api()
          .post(`/api/v1/deal-rooms/${roomId}/messages`)
          .set(auth(buyer))
          .send({ body: '   ' })
      ).status,
    ).toBe(400);

    // Outsider cannot read or write.
    expect(
      (await api().get(`/api/v1/deal-rooms/${roomId}/messages`).set(auth(outsider))).status,
    ).toBe(404);
    expect(
      (
        await api()
          .post(`/api/v1/deal-rooms/${roomId}/messages`)
          .set(auth(outsider))
          .send({ body: 'let me in' })
      ).status,
    ).toBe(404);
  });

  it('attaches files with the right permissions and download gate', async () => {
    const roomId = await createRoom('files');
    const cleanFile = await createFile(buyer, 'clean');
    const pendingFile = await createFile(buyer, 'pending', { scanStatus: 'PENDING' });
    const foreignFile = await createFile(supplierUser, 'foreign');

    const withAttachment = await api()
      .post(`/api/v1/deal-rooms/${roomId}/messages`)
      .set(auth(buyer))
      .send({ body: 'Ảnh mẫu', attachmentIds: [cleanFile] });
    expect(withAttachment.status).toBe(201);
    expect(withAttachment.body.attachments).toHaveLength(1);
    const attachmentId = withAttachment.body.attachments[0].id as string;
    expect(withAttachment.body.attachments[0].fileId).toBe(cleanFile);
    expect(withAttachment.body.attachments[0].downloadUrl).toContain(
      `/deal-rooms/${roomId}/attachments/${attachmentId}/download`,
    );
    expect(JSON.stringify(withAttachment.body)).not.toContain('s3Key');

    // Room member (not the uploader) can list and download.
    const supplierList = await api()
      .get(`/api/v1/deal-rooms/${roomId}/messages`)
      .set(auth(supplierUser));
    expect(supplierList.body.messages[0].attachments[0].fileId).toBe(cleanFile);
    const download = await api()
      .get(`/api/v1/deal-rooms/${roomId}/attachments/${attachmentId}/download`)
      .set(auth(supplierUser));
    expect(download.status).toBe(200);
    expect(download.body.url).toBeTruthy();

    // Outsider gets 404 on the attachment route too.
    expect(
      (
        await api()
          .get(`/api/v1/deal-rooms/${roomId}/attachments/${attachmentId}/download`)
          .set(auth(outsider))
      ).status,
    ).toBe(404);

    // Unscanned file: message accepted, download blocked until CLEAN.
    const pending = await api()
      .post(`/api/v1/deal-rooms/${roomId}/messages`)
      .set(auth(buyer))
      .send({ body: 'Tệp đang quét', attachmentIds: [pendingFile] });
    expect(pending.status).toBe(201);
    expect(
      (
        await api()
          .get(
            `/api/v1/deal-rooms/${roomId}/attachments/${pending.body.attachments[0].id}/download`,
          )
          .set(auth(supplierUser))
      ).status,
    ).toBe(403);

    // Cannot attach someone else's file.
    const stolen = await api()
      .post(`/api/v1/deal-rooms/${roomId}/messages`)
      .set(auth(buyer))
      .send({ body: 'Tệp của người khác', attachmentIds: [foreignFile] });
    expect(stolen.status).toBe(403);
  });

  it('J2.3 deduplicates concurrent and retried sends only for the same sender and room', async () => {
    const roomId = await createRoom('retry');
    const path = '/api/v1/deal-rooms/' + roomId + '/messages';
    const input = { clientMessageId: '862df1bb-f374-405e-b086-c5063c5f7da3', body: '同意' };
    const send = () => api().post(path).set(auth(buyer)).send(input).expect(201);
    const [a, b] = await Promise.all([send(), send()]);
    expect(a.body.id).toBe(b.body.id);
    expect((await send()).body.id).toBe(a.body.id);
    await api()
      .post(path)
      .set(auth(buyer))
      .send({ ...input, body: 'changed' })
      .expect(409);
    await api().post(path).set(auth(outsider)).send(input).expect(404);
    const reply = await api().post(path).set(auth(supplierUser)).send(input).expect(201);
    expect(reply.body.id).not.toBe(a.body.id);
    const history = await api().get(path).set(auth(buyer)).expect(200);
    expect(history.body.messages).toHaveLength(2);
    expect(history.body.messages[0]).toMatchObject({ senderRole: 'buyer', readByOthers: 0 });
    expect(history.body.messages[1]).toMatchObject({ senderRole: 'supplier' });
  });

  it('paginates messages with an opaque cursor and no duplicates', async () => {
    const roomId = await createRoom('cursor');
    const sentIds: string[] = [];
    for (let index = 1; index <= 7; index += 1) {
      const sent = await api()
        .post(`/api/v1/deal-rooms/${roomId}/messages`)
        .set(auth(buyer))
        .send({ body: `tin ${index}` });
      expect(sent.status).toBe(201);
      sentIds.push(sent.body.id as string);
    }

    const collected: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await api()
        .get(`/api/v1/deal-rooms/${roomId}/messages?limit=3${cursor ? `&cursor=${cursor}` : ''}`)
        .set(auth(supplierUser));
      expect(page.status).toBe(200);
      collected.push(...(page.body.messages as Array<{ id: string }>).map((row) => row.id));
      cursor = page.body.nextCursor as string | null;
      pages += 1;
      expect(pages).toBeLessThan(10);
    } while (cursor);

    expect(collected).toHaveLength(7);
    expect(new Set(collected).size).toBe(7);
    expect(new Set(collected)).toEqual(new Set(sentIds));

    // Unknown cursor is a 400.
    expect(
      (
        await api()
          .get(`/api/v1/deal-rooms/${roomId}/messages?cursor=ckx0000000000000000000000`)
          .set(auth(buyer))
      ).status,
    ).toBe(400);
  });

  it('tracks read receipts up to a message', async () => {
    const roomId = await createRoom('reads');
    const first = await api()
      .post(`/api/v1/deal-rooms/${roomId}/messages`)
      .set(auth(buyer))
      .send({ body: 'tin 1' });
    const second = await api()
      .post(`/api/v1/deal-rooms/${roomId}/messages`)
      .set(auth(buyer))
      .send({ body: 'tin 2' });

    const before = await api().get(`/api/v1/deal-rooms/${roomId}/messages`).set(auth(supplierUser));
    expect(before.body.messages.every((row: { readByMe: boolean }) => !row.readByMe)).toBe(true);

    const marked = await api()
      .post(`/api/v1/deal-rooms/${roomId}/read`)
      .set(auth(supplierUser))
      .send({ messageId: second.body.id });
    expect(marked.status).toBe(200);
    expect(marked.body.marked).toBe(2);

    const after = await api().get(`/api/v1/deal-rooms/${roomId}/messages`).set(auth(buyer));
    const byId = new Map<string, { readCount: number; readByMe: boolean }>(
      (after.body.messages as Array<{ id: string; readCount: number; readByMe: boolean }>).map(
        (row) => [row.id, row],
      ),
    );
    expect(byId.get(first.body.id)!.readCount).toBe(2);
    expect(byId.get(second.body.id)!.readCount).toBe(2);

    // Marking the same message again is a no-op.
    const repeat = await api()
      .post(`/api/v1/deal-rooms/${roomId}/read`)
      .set(auth(supplierUser))
      .send({ messageId: second.body.id });
    expect(repeat.body.marked).toBe(0);
  });

  it('shows status-change SYSTEM messages without a sender', async () => {
    const roomId = await createRoom('system');
    await messages.postSystemMessage(roomId, 'Đơn đã chuyển sang sản xuất');
    const listed = await api().get(`/api/v1/deal-rooms/${roomId}/messages`).set(auth(buyer));
    const system = (
      listed.body.messages as Array<{ type: string; sender: unknown; body: string }>
    ).find((row) => row.type === 'SYSTEM');
    expect(system).toBeTruthy();
    expect(system!.sender).toBeNull();
    expect(system!.body).toContain('sản xuất');
  });

  it('pushes message.new to the other account in realtime', async () => {
    const roomId = await createRoom('realtime');
    const buyerSocket = await connect(buyer.accessToken);
    const supplierSocket = await connect(supplierUser.accessToken);
    expect(await joinRoom(buyerSocket, `dealRoom:${roomId}`)).toMatchObject({ ok: true });
    expect(await joinRoom(supplierSocket, `dealRoom:${roomId}`)).toMatchObject({ ok: true });

    const received = onceEvent<{ body: string; sender: { id: string } }>(
      supplierSocket,
      'message.new',
    );
    const sent = await api()
      .post(`/api/v1/deal-rooms/${roomId}/messages`)
      .set(auth(buyer))
      .send({ body: 'ping realtime' });
    expect(sent.status).toBe(201);
    const pushed = await received;
    expect(pushed.body).toBe('ping realtime');
    expect(pushed.sender.id).toBe(buyer.id);
  }, 20_000);

  it('rate limits a member who floods the room', async () => {
    const roomId = await createRoom('rate');
    let limited: { status: number; body: { code?: string } } | null = null;
    for (let index = 1; index <= 21; index += 1) {
      const sent = await api()
        .post(`/api/v1/deal-rooms/${roomId}/messages`)
        .set(auth(supplierUser))
        .send({ body: `spam ${index}` });
      if (sent.status === 429) limited = sent;
    }
    expect(limited).not.toBeNull();
    expect(limited!.body.code).toBe('RATE_LIMITED');
  }, 30_000);
});
