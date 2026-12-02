import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P4.52 integration — support tickets between users and CVC.
//
// The channel is separate from Deal Room. Users only ever see their own
// tickets; staff can assign, reply (public or internal) and resolve. Status
// flow OPEN → PENDING → RESOLVED, and a user reply reopens the ticket.
// RUN_DB_TESTS=1 required.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4r52-test-';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  accessToken: string;
}

let buyer1: TestUser;
let buyer2: TestUser;
let adminSupport: TestUser;
let adminOps: TestUser;
let adminFinance: TestUser;
let ticketId: string;

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());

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
    accessToken: tokens.accessToken({ sub: user.id, email, sid: sessionId, role: roles[0] }),
  };
}

describeDb('Support tickets, assignment and resolution (P4.52)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);

    buyer1 = await createUser(['buyer']);
    buyer2 = await createUser(['buyer']);
    adminSupport = await createUser(['admin', 'admin_support']);
    adminOps = await createUser(['admin', 'admin_ops']);
    adminFinance = await createUser(['admin', 'admin_finance']);
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { startsWith: EMAIL_PREFIX } },
      select: { id: true },
    });
    const userIds = users.map((row) => row.id);
    await prisma.supportTicket.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  it('creates a ticket with the first message and notifies support staff', async () => {
    const res = await api()
      .post('/api/v1/support/tickets')
      .set(auth(buyer1))
      .send({
        subject: 'Đơn hàng chưa cập nhật vận chuyển',
        category: 'SHIPPING',
        priority: 'HIGH',
        message: 'Đơn của tôi đã quá 3 ngày chưa thấy cập nhật. Nhờ CVC kiểm tra.',
      })
      .expect(201);

    ticketId = res.body.id;
    expect(res.body).toMatchObject({
      userId: buyer1.id,
      subject: 'Đơn hàng chưa cập nhật vận chuyển',
      category: 'SHIPPING',
      priority: 'HIGH',
      status: 'OPEN',
    });
    expect(res.body.ticketNo).toMatch(/^SP-\d{8}-[A-F0-9]{6}$/);
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.messages[0]).toMatchObject({ fromStaff: false, internal: false });
    expect(res.body.events[0]).toMatchObject({ action: 'created', toStatus: 'OPEN' });

    const staffNote = await prisma.notification.findFirst({
      where: { userId: adminSupport.id, event: 'support.ticket_created' },
    });
    expect(staffNote).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'support.ticket_created', entityId: ticketId },
    });
    expect(audit).not.toBeNull();
  });

  it('only shows a ticket to its owner', async () => {
    const mine = await api().get('/api/v1/support/tickets').set(auth(buyer1)).expect(200);
    expect(mine.body.total).toBe(1);
    expect(mine.body.items[0].id).toBe(ticketId);
    expect(mine.body.items[0].messageCount).toBe(1);

    const other = await api().get('/api/v1/support/tickets').set(auth(buyer2)).expect(200);
    expect(other.body.total).toBe(0);

    const detail = await api()
      .get(`/api/v1/support/tickets/${ticketId}`)
      .set(auth(buyer2))
      .expect(404);
    expect(detail.body.code).toBe('SUPPORT_TICKET_NOT_FOUND');

    await api()
      .post(`/api/v1/support/tickets/${ticketId}/messages`)
      .set(auth(buyer2))
      .send({ body: 'Tôi không phải chủ ticket' })
      .expect(404);

    await api().get(`/api/v1/support/tickets/${ticketId}`).set(auth(buyer1)).expect(200);
  });

  it('lets the owner add a message and notifies support', async () => {
    const res = await api()
      .post(`/api/v1/support/tickets/${ticketId}/messages`)
      .set(auth(buyer1))
      .send({ body: 'Mã vận đơn của tôi là CVC123456.' })
      .expect(201);
    expect(res.body.status).toBe('OPEN');
    expect(res.body.messages).toHaveLength(2);

    const note = await prisma.notification.findFirst({
      where: { userId: adminSupport.id, event: 'support.ticket_user_replied' },
    });
    expect(note).not.toBeNull();
  });

  it('keeps the admin queue staff-only', async () => {
    await api().get('/api/v1/admin/support/tickets').set(auth(buyer1)).expect(403);
    await api().get('/api/v1/admin/support/tickets').set(auth(adminFinance)).expect(403);

    const queue = await api()
      .get('/api/v1/admin/support/tickets?status=OPEN')
      .set(auth(adminSupport))
      .expect(200);
    expect(queue.body.items.some((row: { id: string }) => row.id === ticketId)).toBe(true);

    // Ops staff also handle support tickets.
    await api().get('/api/v1/admin/support/tickets').set(auth(adminOps)).expect(200);
  });

  it('rejects an invalid assignee and assigns the ticket to support staff', async () => {
    const invalid = await api()
      .post(`/api/v1/admin/support/tickets/${ticketId}/assign`)
      .set(auth(adminSupport))
      .send({ assignedToId: buyer2.id })
      .expect(400);
    expect(invalid.body.code).toBe('SUPPORT_ASSIGNEE_INVALID');

    const res = await api()
      .post(`/api/v1/admin/support/tickets/${ticketId}/assign`)
      .set(auth(adminSupport))
      .send({ assignedToId: adminSupport.id })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'PENDING',
      assignedToId: adminSupport.id,
      assignedTo: { id: adminSupport.id },
    });

    const note = await prisma.notification.findFirst({
      where: { userId: adminSupport.id, event: 'support.ticket_assigned' },
    });
    expect(note).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'support.ticket_assigned', entityId: ticketId },
    });
    expect(audit).not.toBeNull();
  });

  it('keeps internal notes hidden from the owner', async () => {
    const res = await api()
      .post(`/api/v1/admin/support/tickets/${ticketId}/messages`)
      .set(auth(adminSupport))
      .send({ body: 'Ghi chú nội bộ: kiểm tra kho trước khi trả lời.', internal: true })
      .expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.messages).toHaveLength(3);
    expect(res.body.messages[2]).toMatchObject({ fromStaff: true, internal: true });

    const owner = await api()
      .get(`/api/v1/support/tickets/${ticketId}`)
      .set(auth(buyer1))
      .expect(200);
    expect(owner.body.messages).toHaveLength(2);
    expect(owner.body.messages.every((message: { internal: boolean }) => !message.internal)).toBe(
      true,
    );
    expect(
      owner.body.events.every((event: { action: string }) => event.action !== 'internal_note'),
    ).toBe(true);
  });

  it('sends a public staff reply to the owner', async () => {
    const res = await api()
      .post(`/api/v1/admin/support/tickets/${ticketId}/messages`)
      .set(auth(adminSupport))
      .send({ body: 'CVC đã kiểm tra, đơn đang trên đường giao trong hôm nay.' })
      .expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.messages).toHaveLength(4);

    const owner = await api()
      .get(`/api/v1/support/tickets/${ticketId}`)
      .set(auth(buyer1))
      .expect(200);
    expect(owner.body.messages).toHaveLength(3);
    expect(owner.body.messages[2]).toMatchObject({ fromStaff: true, internal: false });

    const note = await prisma.notification.findFirst({
      where: { userId: buyer1.id, event: 'support.ticket_replied' },
    });
    expect(note).not.toBeNull();
  });

  it('resolves the ticket and refuses a duplicate resolution', async () => {
    const res = await api()
      .post(`/api/v1/admin/support/tickets/${ticketId}/resolve`)
      .set(auth(adminSupport))
      .send({ note: 'Đơn đã giao thành công.' })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'RESOLVED',
      resolutionNote: 'Đơn đã giao thành công.',
      resolvedBy: { id: adminSupport.id },
    });
    expect(res.body.resolvedAt).toBeTruthy();

    const note = await prisma.notification.findFirst({
      where: { userId: buyer1.id, event: 'support.ticket_resolved' },
    });
    expect(note).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'support.ticket_resolved', entityId: ticketId },
    });
    expect(audit).not.toBeNull();

    const again = await api()
      .post(`/api/v1/admin/support/tickets/${ticketId}/resolve`)
      .set(auth(adminSupport))
      .send({})
      .expect(409);
    expect(again.body.code).toBe('SUPPORT_TICKET_ALREADY_RESOLVED');
  });

  it('reopens a resolved ticket when the owner replies', async () => {
    const res = await api()
      .post(`/api/v1/support/tickets/${ticketId}/messages`)
      .set(auth(buyer1))
      .send({ body: 'Tôi vẫn chưa nhận được hàng, nhờ kiểm tra lại.' })
      .expect(201);
    expect(res.body.status).toBe('OPEN');
    expect(res.body.resolvedAt).toBeNull();
    expect(res.body.messages).toHaveLength(4);

    const note = await prisma.notification.findFirst({
      where: { userId: adminSupport.id, event: 'support.ticket_user_replied' },
    });
    expect(note).not.toBeNull();

    const resolved = await api()
      .post(`/api/v1/admin/support/tickets/${ticketId}/resolve`)
      .set(auth(adminSupport))
      .send({ note: 'Đã xác minh lại với đơn vị vận chuyển.' })
      .expect(200);
    expect(resolved.body.status).toBe('RESOLVED');
  });

  it('exposes internal notes to staff in the admin detail', async () => {
    const res = await api()
      .get(`/api/v1/admin/support/tickets/${ticketId}`)
      .set(auth(adminSupport))
      .expect(200);
    expect(res.body.messages.some((message: { internal: boolean }) => message.internal)).toBe(true);
    expect(res.body.events.some((event: { action: string }) => event.action === 'assigned')).toBe(
      true,
    );
    expect(res.body.assignedTo.id).toBe(adminSupport.id);
  });
});
