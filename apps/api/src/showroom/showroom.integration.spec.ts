import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { ShowroomService } from './showroom.service';

// P4.51 integration — trade showroom booking.
//
// Covers slot listing, capacity (party size sum), duplicate prevention,
// ownership scoping, admin confirm/reschedule/cancel, user cancellation and the
// reminder sweep. RUN_DB_TESTS=1 required.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = 'p4r51-test-';
const STORE_PREFIX = 'P4R51-';
const DAY_MS = 86_400_000;

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let showroom: ShowroomService;

interface TestUser {
  id: string;
  accessToken: string;
}

let buyer1: TestUser;
let buyer2: TestUser;
let adminOps: TestUser;
let adminFinance: TestUser;
let storeId: string;
let visit1: string;
let visit2: string;

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function vnDateKey(daysAhead: number): string {
  const shifted = new Date(Date.now() + daysAhead * DAY_MS + 7 * 3600_000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate(),
  )}`;
}

function vnAt(daysAhead: number, hour: number): Date {
  return new Date(`${vnDateKey(daysAhead)}T${pad(hour)}:00:00+07:00`);
}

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

describeDb('Showroom booking, capacity and admin actions (P4.51)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    showroom = app.get(ShowroomService);

    buyer1 = await createUser(['buyer']);
    buyer2 = await createUser(['buyer']);
    adminOps = await createUser(['admin', 'admin_ops']);
    adminFinance = await createUser(['admin', 'admin_finance']);

    const store = await prisma.store.create({
      data: {
        name: `P4R51 Showroom ${RUN}`,
        code: `${STORE_PREFIX}${RUN}`,
        province: 'Hà Nội',
        isActive: true,
      },
    });
    storeId = store.id;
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
    await prisma.showroomVisit.deleteMany({
      where: { OR: [{ bookerId: { in: userIds } }, { storeId }] },
    });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.store.deleteMany({ where: { id: storeId } });
  }

  it('lists available slots for a date', async () => {
    const date = vnDateKey(3);
    const res = await api()
      .get(`/api/v1/showroom/slots?date=${date}&storeId=${storeId}`)
      .set(auth(buyer1))
      .expect(200);
    expect(res.body).toMatchObject({
      date,
      storeId,
      timezone: 'Asia/Ho_Chi_Minh',
      capacityPerSlot: 20,
    });
    expect(res.body.slots.length).toBeGreaterThan(0);
    expect(res.body.slots[0]).toHaveProperty('remaining');
  });

  it('books a visit and notifies the booker and ops staff', async () => {
    const res = await api()
      .post('/api/v1/showroom/visits')
      .set(auth(buyer1))
      .send({
        scheduledAt: vnAt(3, 9).toISOString(),
        partySize: 15,
        purpose: 'Tham quan mẫu hàng gia dụng',
        storeId,
      })
      .expect(201);

    visit1 = res.body.id;
    expect(res.body).toMatchObject({
      status: 'SCHEDULED',
      bookerId: buyer1.id,
      partySize: 15,
      purpose: 'Tham quan mẫu hàng gia dụng',
      storeId,
    });
    expect(res.body.slotStart).toBe(vnAt(3, 9).toISOString());

    const bookerNote = await prisma.notification.findFirst({
      where: { userId: buyer1.id, event: 'showroom.visit_requested' },
    });
    expect(bookerNote).not.toBeNull();
    const staffNote = await prisma.notification.findFirst({
      where: { userId: adminOps.id, event: 'showroom.visit_admin_new' },
    });
    expect(staffNote).not.toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'showroom.visit_created', entityId: visit1 },
    });
    expect(audit).not.toBeNull();
  });

  it('rejects a second active booking in the same slot by the same user', async () => {
    const res = await api()
      .post('/api/v1/showroom/visits')
      .set(auth(buyer1))
      .send({
        scheduledAt: vnAt(3, 9).toISOString(),
        partySize: 1,
        purpose: 'Đặt trùng khung giờ',
        storeId,
      })
      .expect(409);
    expect(res.body.code).toBe('SHOWROOM_DUPLICATE_BOOKING');
  });

  it('refuses to overbook a slot and accepts exactly the remaining capacity', async () => {
    const full = await api()
      .post('/api/v1/showroom/visits')
      .set(auth(buyer2))
      .send({
        scheduledAt: vnAt(3, 9).toISOString(),
        partySize: 10,
        purpose: 'Đoàn khách thử sức chứa',
        storeId,
      })
      .expect(409);
    expect(full.body.code).toBe('SHOWROOM_SLOT_FULL');

    const exact = await api()
      .post('/api/v1/showroom/visits')
      .set(auth(buyer2))
      .send({
        scheduledAt: vnAt(3, 9).toISOString(),
        partySize: 5,
        purpose: 'Đoàn khách vừa đủ chỗ',
        storeId,
      })
      .expect(201);
    visit2 = exact.body.id;
    expect(exact.body.status).toBe('SCHEDULED');

    const slots = await api()
      .get(`/api/v1/showroom/slots?date=${vnDateKey(3)}&storeId=${storeId}`)
      .set(auth(buyer1))
      .expect(200);
    const slot = slots.body.slots.find(
      (row: { start: string }) => row.start === vnAt(3, 9).toISOString(),
    );
    expect(slot).toMatchObject({ booked: 20, remaining: 0, available: false });
  });

  it('scopes user reads to their own visits', async () => {
    const mine = await api().get('/api/v1/showroom/visits').set(auth(buyer2)).expect(200);
    expect(mine.body.total).toBe(1);
    expect(mine.body.items[0].id).toBe(visit2);

    const other = await api()
      .get(`/api/v1/showroom/visits/${visit1}`)
      .set(auth(buyer2))
      .expect(404);
    expect(other.body.code).toBe('SHOWROOM_VISIT_NOT_FOUND');

    await api().get(`/api/v1/showroom/visits/${visit2}`).set(auth(buyer2)).expect(200);
  });

  it('keeps the admin queue staff-only', async () => {
    await api().get('/api/v1/admin/showroom/visits').set(auth(buyer1)).expect(403);
    await api().get('/api/v1/admin/showroom/visits').set(auth(adminFinance)).expect(403);
    const queue = await api()
      .get(`/api/v1/admin/showroom/visits?date=${vnDateKey(3)}&storeId=${storeId}`)
      .set(auth(adminOps))
      .expect(200);
    expect(queue.body.items.some((row: { id: string }) => row.id === visit1)).toBe(true);
  });

  it('confirms a visit and audits the state change', async () => {
    const res = await api()
      .post(`/api/v1/admin/showroom/visits/${visit1}/confirm`)
      .set(auth(adminOps))
      .expect(200);
    expect(res.body).toMatchObject({ status: 'CONFIRMED', confirmedBy: { id: adminOps.id } });
    expect(res.body.confirmedAt).toBeTruthy();

    const notification = await prisma.notification.findFirst({
      where: { userId: buyer1.id, event: 'showroom.visit_confirmed' },
    });
    expect(notification).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'showroom.visit_confirmed', entityId: visit1 },
    });
    expect(audit).not.toBeNull();
  });

  it('reschedules a confirmed visit and re-checks capacity', async () => {
    const moved = await api()
      .post(`/api/v1/admin/showroom/visits/${visit1}/reschedule`)
      .set(auth(adminOps))
      .send({ scheduledAt: vnAt(3, 10).toISOString(), partySize: 5, note: 'Đổi sang 10h' })
      .expect(200);
    expect(moved.body).toMatchObject({ status: 'CONFIRMED', partySize: 5 });
    expect(moved.body.slotStart).toBe(vnAt(3, 10).toISOString());
    expect(moved.body.rescheduledFrom).toBe(vnAt(3, 9).toISOString());

    // visit2 has 5 people at 09:00; moving 16 into 10:00 (5 + 16 > 20) fails.
    const full = await api()
      .post(`/api/v1/admin/showroom/visits/${visit2}/reschedule`)
      .set(auth(adminOps))
      .send({ scheduledAt: vnAt(3, 10).toISOString(), partySize: 16 })
      .expect(409);
    expect(full.body.code).toBe('SHOWROOM_SLOT_FULL');

    const moved2 = await api()
      .post(`/api/v1/admin/showroom/visits/${visit2}/reschedule`)
      .set(auth(adminOps))
      .send({ scheduledAt: vnAt(3, 11).toISOString(), partySize: 5 })
      .expect(200);
    expect(moved2.body.status).toBe('SCHEDULED');
    expect(moved2.body.slotStart).toBe(vnAt(3, 11).toISOString());
  });

  it('cancels a visit and blocks confirming it afterwards', async () => {
    const res = await api()
      .post(`/api/v1/admin/showroom/visits/${visit1}/cancel`)
      .set(auth(adminOps))
      .send({ reason: 'Showroom bảo trì' })
      .expect(200);
    expect(res.body.status).toBe('CANCELLED');
    expect(res.body.cancelReason).toBe('Showroom bảo trì');

    const notification = await prisma.notification.findFirst({
      where: { userId: buyer1.id, event: 'showroom.visit_cancelled' },
    });
    expect(notification).not.toBeNull();

    const blocked = await api()
      .post(`/api/v1/admin/showroom/visits/${visit1}/confirm`)
      .set(auth(adminOps))
      .expect(409);
    expect(blocked.body.code).toBe('SHOWROOM_NOT_CONFIRMABLE');
  });

  it('lets the booker cancel their own visit but not someone else’s', async () => {
    const denied = await api()
      .post(`/api/v1/showroom/visits/${visit2}/cancel`)
      .set(auth(buyer1))
      .send({ reason: 'Không phải lịch của tôi' })
      .expect(404);
    expect(denied.body.code).toBe('SHOWROOM_VISIT_NOT_FOUND');

    const res = await api()
      .post(`/api/v1/showroom/visits/${visit2}/cancel`)
      .set(auth(buyer2))
      .send({ reason: 'Bận việc riêng' })
      .expect(200);
    expect(res.body.status).toBe('CANCELLED');
  });

  it('sends one reminder for a visit inside the lead window', async () => {
    const soon = new Date(Date.now() + 3600_000);
    const reminderVisit = await prisma.showroomVisit.create({
      data: {
        bookerId: buyer1.id,
        storeId,
        scheduledAt: soon,
        slotStart: soon,
        partySize: 2,
        purpose: 'Kiểm tra nhắc lịch',
        status: 'CONFIRMED',
      },
    });

    const result = await showroom.remindDueVisits();
    expect(result.sent).toBeGreaterThanOrEqual(1);

    const stored = await prisma.showroomVisit.findUniqueOrThrow({
      where: { id: reminderVisit.id },
    });
    expect(stored.reminderSentAt).not.toBeNull();
    const notification = await prisma.notification.findFirst({
      where: { userId: buyer1.id, event: 'showroom.visit_reminder' },
    });
    expect(notification).not.toBeNull();

    // A second sweep does not notify the same visit again.
    const before = await prisma.notification.count({
      where: { userId: buyer1.id, event: 'showroom.visit_reminder' },
    });
    await showroom.remindDueVisits();
    const after = await prisma.notification.count({
      where: { userId: buyer1.id, event: 'showroom.visit_reminder' },
    });
    expect(after).toBe(before);
  });
});
