import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P4.49 integration — CRM contacts, interaction history, pipeline and
// reminders. Sales users only see contacts assigned to them; admin sees the
// whole network. Unassigned ids behave like 404 for sales. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = 'p4r49-test-';
const NAME_PREFIX = 'P4R49 ';
const STORE_PREFIX = 'P4R49-';
const REQUEST_PREFIX = 'CVC-P4R49-';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  accessToken: string;
}

let admin: TestUser;
let sales1: TestUser;
let sales2: TestUser;
let buyer: TestUser;
let storeId: string;
let requestId: string;
let requestNo: string;
let contactOverdue: string;
let contactWon: string;
let contactUpcoming: string;
let contactUnassigned: string;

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

describeDb('Network/CRM contacts, activities and pipeline (P4.49)', () => {
  let existingContacts: Array<{ stage: string; type: string }> = [];

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    existingContacts = await prisma.crmContact.findMany({
      where: { deletedAt: null },
      select: { stage: true, type: true },
    });

    admin = await createUser(['admin', 'admin_super']);
    sales1 = await createUser(['sales']);
    sales2 = await createUser(['sales']);
    buyer = await createUser(['buyer']);

    const store = await prisma.store.create({
      data: {
        name: `${NAME_PREFIX}Store ${RUN}`,
        code: `${STORE_PREFIX}${RUN}`,
        province: 'Hà Nội',
        isActive: true,
      },
    });
    storeId = store.id;

    requestNo = `${REQUEST_PREFIX}${RUN.slice(-6)}`;
    const sourcing = await prisma.sourcingRequest.create({
      data: {
        requestNo,
        buyerId: buyer.id,
        assignedToId: sales1.id,
        title: `${NAME_PREFIX}RFQ ${RUN}`,
        status: 'OPEN',
      },
    });
    requestId = sourcing.id;

    const now = Date.now();
    const overdue = await prisma.crmContact.create({
      data: {
        name: `${NAME_PREFIX}Overdue ${RUN}`,
        phone: '0901000001',
        type: 'buyer',
        assignedToId: sales1.id,
        stage: 'NEW',
        nextFollowUpAt: new Date(now - 86_400_000),
        reminderNote: 'Gọi lại khách',
        sourcingRequestId: requestId,
      },
    });
    contactOverdue = overdue.id;

    const won = await prisma.crmContact.create({
      data: {
        name: `${NAME_PREFIX}Won ${RUN}`,
        phone: '0901000002',
        type: 'supplier',
        assignedToId: sales2.id,
        stage: 'WON',
      },
    });
    contactWon = won.id;

    const upcoming = await prisma.crmContact.create({
      data: {
        name: `${NAME_PREFIX}Upcoming ${RUN}`,
        phone: '0901000003',
        type: 'prospect',
        assignedToId: sales1.id,
        stage: 'CONTACTED',
        nextFollowUpAt: new Date(now + 2 * 86_400_000),
        reminderNote: 'Gửi catalogue',
      },
    });
    contactUpcoming = upcoming.id;

    const unassigned = await prisma.crmContact.create({
      data: {
        name: `${NAME_PREFIX}Unassigned ${RUN}`,
        phone: '0901000004',
        type: 'retailer',
        stage: 'QUALIFIED',
      },
    });
    contactUnassigned = unassigned.id;

    // Soft-deleted contact must never appear in any list or pipeline.
    await prisma.crmContact.create({
      data: {
        name: `${NAME_PREFIX}Deleted ${RUN}`,
        type: 'lead',
        assignedToId: sales1.id,
        stage: 'NEW',
        deletedAt: new Date(),
      },
    });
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
    const contacts = await prisma.crmContact.findMany({
      where: { name: { startsWith: NAME_PREFIX } },
      select: { id: true },
    });
    const contactIds = contacts.map((row) => row.id);
    const stores = await prisma.store.findMany({
      where: { code: { startsWith: STORE_PREFIX } },
      select: { id: true },
    });
    const storeIds = stores.map((row) => row.id);

    await prisma.crmActivity.deleteMany({ where: { contactId: { in: contactIds } } });
    await prisma.crmContact.deleteMany({ where: { id: { in: contactIds } } });
    await prisma.sourcingRequest.deleteMany({
      where: { requestNo: { startsWith: REQUEST_PREFIX } },
    });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }

  it('limits sales lists to assigned contacts and lets admin see all', async () => {
    const own = await api().get('/api/v1/admin/crm/contacts').set(auth(sales1)).expect(200);
    expect(own.body.total).toBe(2);
    expect(own.body.items.map((row: { id: string }) => row.id).sort()).toEqual(
      [contactOverdue, contactUpcoming].sort(),
    );
    expect(own.body.items[0].stageLabel).toBeTruthy();

    const other = await api().get('/api/v1/admin/crm/contacts').set(auth(sales2)).expect(200);
    expect(other.body.total).toBe(1);
    expect(other.body.items[0].id).toBe(contactWon);

    const all = await api()
      .get('/api/v1/admin/crm/contacts')
      .query({ q: RUN })
      .set(auth(admin))
      .expect(200);
    expect(all.body.total).toBe(4);
    expect(all.body.items.some((row: { id: string }) => row.id === contactUnassigned)).toBe(true);
  });

  it('returns 404 when sales touches a contact assigned to someone else', async () => {
    await api().get(`/api/v1/admin/crm/contacts/${contactOverdue}`).set(auth(sales2)).expect(404);
    await api()
      .patch(`/api/v1/admin/crm/contacts/${contactOverdue}`)
      .set(auth(sales2))
      .send({ stage: 'LOST' })
      .expect(404);
    await api().get(`/api/v1/admin/crm/contacts/${contactOverdue}`).set(auth(sales1)).expect(200);
  });

  it('shows the linked sourcing request on the contact detail', async () => {
    const res = await api()
      .get(`/api/v1/admin/crm/contacts/${contactOverdue}`)
      .set(auth(sales1))
      .expect(200);
    expect(res.body.sourcingRequest).toMatchObject({ id: requestId, requestNo });
    expect(res.body.stageLabel).toBe('Mới');
  });

  it('self-assigns contacts created by sales and blocks reassignment to others', async () => {
    const created = await api()
      .post('/api/v1/admin/crm/contacts')
      .set(auth(sales1))
      .send({
        name: `${NAME_PREFIX}Created ${RUN}`,
        phone: '0901000005',
        type: 'lead',
        stage: 'NEW',
      })
      .expect(201);
    expect(created.body.assignedToId).toBe(sales1.id);
    const createdId = created.body.id as string;

    await api()
      .post('/api/v1/admin/crm/contacts')
      .set(auth(sales1))
      .send({
        name: `${NAME_PREFIX}Forbidden ${RUN}`,
        type: 'lead',
        assignedToId: sales2.id,
      })
      .expect(403);

    await api().delete(`/api/v1/admin/crm/contacts/${createdId}`).set(auth(sales2)).expect(404);
    await api().delete(`/api/v1/admin/crm/contacts/${createdId}`).set(auth(sales1)).expect(200);

    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'crm.contact_created',
        entityType: 'CrmContact',
        entityId: createdId,
      },
    });
    expect(audit).not.toBeNull();
  });

  it('lets admin create and assign a contact, then delete it', async () => {
    const created = await api()
      .post('/api/v1/admin/crm/contacts')
      .set(auth(admin))
      .send({
        name: `${NAME_PREFIX}Admin ${RUN}`,
        type: 'partner',
        assignedToId: sales1.id,
        stage: 'NEW',
        storeId,
      })
      .expect(201);
    expect(created.body.assignedToId).toBe(sales1.id);
    expect(created.body.store.id).toBe(storeId);

    await api()
      .delete(`/api/v1/admin/crm/contacts/${created.body.id}`)
      .set(auth(admin))
      .expect(200);
  });

  it('updates pipeline stage and records an interaction with a reminder', async () => {
    const next = new Date(Date.now() + 3 * 86_400_000);
    const updated = await api()
      .patch(`/api/v1/admin/crm/contacts/${contactOverdue}`)
      .set(auth(sales1))
      .send({ stage: 'CONTACTED', nextFollowUpAt: next.toISOString() })
      .expect(200);
    expect(updated.body.stage).toBe('CONTACTED');
    expect(updated.body.stageLabel).toBe('Đã liên hệ');

    const activity = await api()
      .post(`/api/v1/admin/crm/contacts/${contactOverdue}/activities`)
      .set(auth(sales1))
      .send({
        type: 'CALL',
        subject: 'Tư vấn đơn hàng',
        content: 'Khách quan tâm lô mới.',
        stage: 'QUALIFIED',
        nextFollowUpAt: new Date(Date.now() + 4 * 86_400_000).toISOString(),
        reminderNote: 'Gửi báo giá',
      })
      .expect(201);
    expect(activity.body.stage).toBe('QUALIFIED');
    expect(activity.body.activities).toHaveLength(1);
    expect(activity.body.activities[0]).toMatchObject({
      type: 'CALL',
      subject: 'Tư vấn đơn hàng',
      actor: { id: sales1.id },
    });
  });

  it('builds the sales pipeline, KPIs and reminders per assignee', async () => {
    const mine = await api()
      .get('/api/v1/admin/crm/pipeline')
      .query({ reminderDays: 7 })
      .set(auth(sales1))
      .expect(200);
    expect(mine.body.scope).toMatchObject({
      role: 'sales',
      seesAll: false,
      assignedToId: sales1.id,
    });
    expect(mine.body.totals).toMatchObject({ contacts: 2, active: 2, won: 0, lost: 0 });
    expect(mine.body.totals.winRate).toBeNull();
    expect(mine.body.kpis).toMatchObject({
      activitiesLast7Days: 1,
      newContactsLast30Days: 2,
      overdueFollowUps: 0,
      upcomingFollowUps: 2,
    });
    const qualified = mine.body.stages.find((row: { stage: string }) => row.stage === 'QUALIFIED');
    expect(qualified.count).toBe(1);
    const contacted = mine.body.stages.find((row: { stage: string }) => row.stage === 'CONTACTED');
    expect(contacted.count).toBe(1);
    expect(mine.body.reminders.overdue).toEqual([]);
    expect(mine.body.reminders.upcoming).toHaveLength(2);

    const other = await api().get('/api/v1/admin/crm/pipeline').set(auth(sales2)).expect(200);
    expect(other.body.totals).toMatchObject({ contacts: 1, won: 1, lost: 0, winRate: 1 });
    expect(other.body.kpis.activitiesLast7Days).toBe(0);

    const all = await api().get('/api/v1/admin/crm/pipeline').set(auth(admin)).expect(200);
    expect(all.body.scope.seesAll).toBe(true);
    const won = existingContacts.filter((contact) => contact.stage === 'WON').length;
    const lost = existingContacts.filter((contact) => contact.stage === 'LOST').length;
    expect(all.body.totals).toMatchObject({
      contacts: existingContacts.length + 4,
      active: existingContacts.length - won - lost + 3,
      won: won + 1,
      lost,
    });
    expect(all.body.kpis.byType).toEqual(
      expect.arrayContaining(
        ['buyer', 'supplier', 'prospect', 'retailer'].map((type) => ({
          type,
          count: existingContacts.filter((contact) => contact.type === type).length + 1,
        })),
      ),
    );
  });

  it('rejects non-staff roles', async () => {
    await api().get('/api/v1/admin/crm/contacts').set(auth(buyer)).expect(403);
    await api().get('/api/v1/admin/crm/pipeline').set(auth(buyer)).expect(403);
  });

  it('J6.1 scopes service history by buyer, assigned RFQ and contact, including legacy links', async () => {
    const path = '/api/v1/admin/crm/sourcing-buyers';
    const detail = path + '/' + buyer.id;
    const get = (url: string, actor = sales1) => api().get(url).set(auth(actor));
    const other = await createUser(['buyer']);
    const ops = await createUser(['admin', 'admin_ops']);
    const name = 'Same ' + RUN;
    const add = (suffix: string, owner = buyer, sales = sales1, updatedAt = new Date()) =>
      prisma.sourcingRequest.create({
        data: {
          buyerId: owner.id,
          assignedToId: sales.id,
          title: 'Product ' + suffix,
          requestNo: REQUEST_PREFIX + RUN + suffix,
          contactFullName: name,
          contactPhone: '0999999999',
          quantityUndetermined: true,
          categoryBreadcrumbSnapshot: 'Lighting',
          targetUnitPrice: '11234.57',
          targetCurrency: 'USD',
          updatedAt,
        },
      });
    const second = await add('B');
    const otherRfq = await add('C', other);
    const hidden = await add('H', buyer, sales2);
    const older = await add('O', buyer, sales1, new Date('2019-04-03'));
    const removed = await add('D');
    await prisma.sourcingRequest.update({
      where: { id: removed.id },
      data: { deletedAt: new Date() },
    });
    const attach = async (
      subject: string,
      userId: string | null,
      sourcingRequestId: string | null,
      assignedToId = sales1.id,
    ) =>
      prisma.crmContact.create({
        data: {
          name: NAME_PREFIX + subject,
          userId,
          sourcingRequestId,
          assignedToId,
          activities: { create: { subject, type: 'CALL' } },
        },
      });
    await attach('account-care', buyer.id, null);
    await attach('request-care', null, second.id);
    await attach('no-name-match', null, null);
    await attach('wrong-owner', buyer.id, second.id, sales2.id);
    await attach('wrong-account', other.id, second.id);
    const expiredContact = await attach('old-care', buyer.id, older.id);
    await attach('hidden-care', buyer.id, hidden.id);
    const list = await get(path).query({ q: name }).expect(200);
    expect(list.headers['cache-control']).toContain('no-store');
    expect(list.body.total).toBe(2);
    expect(list.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ buyerId: buyer.id, requestCount: 2 }),
        expect.objectContaining({ buyerId: other.id, requestCount: 1 }),
      ]),
    );
    expect((await get(path).query({ q: hidden.requestNo })).body.total).toBe(0);
    expect((await get(path).query({ q: older.requestNo })).body.total).toBe(0);
    const history = await get(detail).expect(200);
    expect(history.body.policy).toEqual({
      purpose: 'SERVICE',
      marketingAllowed: false,
      retentionMonths: 12,
    });
    expect(history.body.total).toBe(2);
    expect(history.body.items).toContainEqual(
      expect.objectContaining({
        requestNo: second.requestNo,
        category: 'Lighting',
        quantity: null,
        target: { amount: '11234.57', currency: 'USD', unitPrice: true },
      }),
    );
    expect(history.body.activities).toContainEqual(
      expect.objectContaining({ subject: 'request-care', requestNo: second.requestNo }),
    );
    expect(history.body.activities).toContainEqual(
      expect.objectContaining({ subject: 'account-care' }),
    );
    expect(JSON.stringify(history.body)).not.toMatch(
      /wrong-owner|wrong-account|no-name-match|old-care|hidden-care|0999999999/,
    );
    expect((await get(detail, admin)).body.total).toBe(3);
    expect((await get(detail, ops)).body.total).toBe(3);
    await get(detail, buyer).expect(403);
    await get(path, await createUser(['admin', 'admin_finance'])).expect(403);
    await get(path, await createUser(['sales', 'cn_sourcing'])).expect(403);
    await get(path + '/' + other.id, sales2).expect(404);
    await get(path).query({ purpose: 'MARKETING' }).expect(400);
    await get(detail).query({ export: true }).expect(400);
    await get(detail).query({ page: 0 }).expect(400);
    const contacts = '/api/v1/admin/crm/contacts';
    const expired = await get(contacts + '/' + expiredContact.id).expect(200);
    expect(expired.body).toMatchObject({ sourcingRequestId: null, sourcingRequest: null });
    for (const id of [otherRfq.id, hidden.id, older.id]) {
      await api()
        .post(contacts)
        .set(auth(sales1))
        .send({ name: NAME_PREFIX + name, userId: buyer.id, sourcingRequestId: id })
        .expect(404);
    }
    await prisma.sourcingRequest.update({
      where: { id: second.id },
      data: { assignedToId: sales2.id },
    });
    const reassigned = await get(detail).expect(200);
    expect(reassigned.body.total).toBe(1);
    expect(JSON.stringify(reassigned.body)).not.toContain('request-care');
    expect(await prisma.sourcingRequest.findUnique({ where: { id: older.id } })).not.toBeNull();
  });
});
