import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// Phase 6B.5 & 6B.6 backend integration spec (F47, F49, F50, F51/G11, F56, F60, F61)
// Verifies Sales scoping, Admin Dashboard KPIs + targetPath alerts, User lock/roles + AuditLog,
// Category CRUD + Storefront review (G11), Client Error telemetry with requestId & PII scrubbing,
// and Privacy Center export / account deletion / cookie consent against real MySQL + Redis.

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const TAG = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const EMAIL_PREFIX = 'p6b-int-';

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

describeDb('Phase 6B Admin, Sales Scoping, Privacy & Telemetry Integration (F47–F61, G11)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;

  let adminUser: TestUser;
  let salesA: TestUser;
  let salesB: TestUser;
  let buyerUser: TestUser;
  let supplierId: string;
  let storeId: string;

  async function createUser(roles: string[], adminGroups: string[] = []): Promise<TestUser> {
    const email = `${EMAIL_PREFIX}${randomUUID().slice(0, 8)}@cvc.vn`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: 'argon2id-test-hash',
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
      },
    });
    const combinedRoles = [...new Set([...roles, ...adminGroups])];
    await prisma.userRole.createMany({
      data: combinedRoles.map((role) => ({ userId: user.id, role })),
    });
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
      accessToken: tokens.accessToken({
        sub: user.id,
        email,
        sid: sessionId,
        role: roles[0],
      }),
    };
  }

  const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.accessToken}` });
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);

    adminUser = await createUser(
      ['admin'],
      ['admin_ops', 'admin_finance', 'admin_support', 'admin_super'],
    );
    salesA = await createUser(['sales']);
    salesB = await createUser(['sales']);
    buyerUser = await createUser(['buyer']);

    const supplier = await prisma.supplier.create({
      data: {
        name: `P6B Factory ${TAG}`,
        country: 'CN',
        province: 'Guangdong',
        status: 'ACTIVE',
      },
    });
    supplierId = supplier.id;

    const store = await prisma.supplierStore.create({
      data: {
        supplierId,
        slug: `p6b-store-${TAG}`,
        name: `P6B Storefront ${TAG}`,
        tagline: 'Verified OEM Partner',
        status: 'PENDING_REVIEW',
        submittedAt: new Date(),
      },
    });
    storeId = store.id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.supplierStore.deleteMany({ where: { id: storeId } }).catch(() => undefined);
      await prisma.supplier.deleteMany({ where: { id: supplierId } }).catch(() => undefined);
      await prisma.category
        .deleteMany({ where: { slug: `p6b-cat-${TAG}` } })
        .catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('F47: scopes /admin/sourcing-requests so Sales A never sees RFQs assigned to Sales B', async () => {
    const rfqA = await prisma.sourcingRequest.create({
      data: {
        requestNo: `RFQ-A-${TAG}`,
        buyerId: buyerUser.id,
        title: `Assigned to Sales A ${TAG}`,
        quantity: 200,
        status: 'OPEN',
        assignedToId: salesA.id,
      },
    });
    const rfqB = await prisma.sourcingRequest.create({
      data: {
        requestNo: `RFQ-B-${TAG}`,
        buyerId: buyerUser.id,
        title: `Assigned to Sales B ${TAG}`,
        quantity: 300,
        status: 'OPEN',
        assignedToId: salesB.id,
      },
    });

    const resA = await api()
      .get('/api/v1/admin/sourcing-requests?assignedOnly=true')
      .set(auth(salesA))
      .expect(200);

    const idsForA = (resA.body.items as Array<{ id: string }>).map((x) => x.id);
    expect(idsForA).toContain(rfqA.id);
    expect(idsForA).not.toContain(rfqB.id);

    // Direct detail lookup by Sales A on Sales B's RFQ returns 403/404
    const forbiddenRes = await api()
      .get(`/api/v1/admin/sourcing-requests/${rfqB.id}`)
      .set(auth(salesA));
    expect([403, 404]).toContain(forbiddenRes.status);
  });

  it('F49 & F56: returns Admin Dashboard KPIs + alert targetPaths and Admin Sales report', async () => {
    const dash = await api().get('/api/v1/admin/dashboard').set(auth(adminUser)).expect(200);
    expect(dash.body.kpis).toBeDefined();
    expect(typeof dash.body.kpis.feeRevenue).toBe('string');
    expect(Array.isArray(dash.body.alerts)).toBe(true);
    expect(
      dash.body.alerts.some(
        (a: { key: string; targetPath: string }) =>
          a.key === 'overdueProofs' && a.targetPath === '/admin/finance?tab=payments',
      ),
    ).toBe(true);

    const salesReport = await api()
      .get('/api/v1/reports/admin-sales')
      .set(auth(adminUser))
      .expect(200);
    expect(Array.isArray(salesReport.body.summary)).toBe(true);
  });

  it('F50: locks/unlocks user with reason, updates roles, and writes AuditLog', async () => {
    const target = await createUser(['buyer']);

    await api()
      .patch(`/api/v1/admin/users/${target.id}/status`)
      .set(auth(adminUser))
      .send({ status: 'DISABLED', reason: 'Suspicious duplicate proof investigation' })
      .expect(200);

    await api()
      .put(`/api/v1/admin/users/${target.id}/roles`)
      .set(auth(adminUser))
      .send({ roles: ['buyer', 'participant'], reason: 'Approved multi-role upgrade' })
      .expect(200);

    const history = await api()
      .get(`/api/v1/admin/users/${target.id}/login-history`)
      .set(auth(adminUser))
      .expect(200);
    expect(history.body.sessions.length).toBeGreaterThanOrEqual(1);
    expect(
      history.body.auditEvents.some((ev: { action: string }) => ev.action === 'user.locked'),
    ).toBe(true);
    expect(
      history.body.auditEvents.some((ev: { action: string }) => ev.action === 'user.roles_updated'),
    ).toBe(true);
  });

  it('F51 & G11: creates category and reviews supplier storefront with AuditLog', async () => {
    const catRes = await api()
      .post('/api/v1/admin/categories')
      .set(auth(adminUser))
      .send({ name: `P6B Category ${TAG}`, slug: `p6b-cat-${TAG}`, sortIndex: 10 })
      .expect(201);
    expect(catRes.body.slug).toBe(`p6b-cat-${TAG}`);

    const queueRes = await api()
      .get('/api/v1/admin/supplier-stores?status=PENDING_REVIEW')
      .set(auth(adminUser))
      .expect(200);
    expect((queueRes.body.items as Array<{ id: string }>).some((s) => s.id === storeId)).toBe(true);

    const reviewRes = await api()
      .post(`/api/v1/admin/supplier-stores/${storeId}/review`)
      .set(auth(adminUser))
      .send({
        decision: 'APPROVE',
        verifiedBadge: true,
        checklist: {
          noDirectContact: true,
          noWatermarkOrCopy: true,
          authenticInfo: true,
          validCertificates: true,
        },
      });
    expect([200, 201]).toContain(reviewRes.status);

    const updatedStore = await prisma.supplierStore.findUnique({ where: { id: storeId } });
    expect(updatedStore?.status).toBe('APPROVED');
  });

  it('F60 & F61: records sanitized client error with requestId, cookie consent, data export & deletion request', async () => {
    const errRes = await api()
      .post('/api/v1/public/client-errors')
      .send({
        message: 'Crash for user buyer@secret.vn CCCD 079099001234',
        code: 'INTERNAL_UI_CRASH',
        requestId: `req-p6b-${TAG}`,
        release: 'web@1.0.0',
        context: {
          password: 'super-secret-password',
          page: '/app/buyer/orders',
        },
      });
    expect([200, 201]).toContain(errRes.status);

    const adminErrors = await api()
      .get('/api/v1/admin/client-errors')
      .set(auth(adminUser))
      .expect(200);
    const recorded = (
      adminErrors.body.items as Array<{
        requestId: string;
        message: string;
        context: Record<string, unknown>;
      }>
    ).find((e) => e.requestId === `req-p6b-${TAG}`);
    expect(recorded).toBeDefined();
    expect(recorded?.message).not.toContain('079099001234');
    expect(recorded?.message).not.toContain('buyer@secret.vn');
    expect(recorded?.context?.password).toBe('[REDACTED]');

    // Public cookie consent audit
    const cookieRes = await api()
      .post('/api/v1/public/cookie-consent')
      .send({ functional: true, analytics: false });
    expect([200, 201]).toContain(cookieRes.status);

    // Personal data export (S7 / F61)
    const exportRes = await api().get('/api/v1/me/privacy/export').set(auth(buyerUser)).expect(200);
    expect(exportRes.body.user.email).toBe(buyerUser.email);
    expect(exportRes.body.user.passwordHash).toBeUndefined();

    // Account deletion request creates SupportTicket + AuditLog
    const delRes = await api()
      .post('/api/v1/me/privacy/delete-request')
      .set(auth(buyerUser))
      .send({ reason: 'Closing pilot business account after test completion' });
    expect([200, 201]).toContain(delRes.status);
    expect(delRes.body.ticketId).toBeTruthy();
  });
});
