import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P4.50 integration — funding referral workflow.
//
// CVC is not a credit institution: applicants submit a business profile and
// documents, staff review and forward the file to an appraisal partner, then
// record the partner's decision. The disclaimer must be stored with the row.
// RUN_DB_TESTS=1 required.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = 'p4r50-test-';
const FILE_PREFIX = 'files/p4r50-test/';
const DISCLAIMER =
  'CVC không phải tổ chức cấp tín dụng. Hồ sơ chỉ được chuyển tới đối tác thẩm định; CVC không cam kết cấp vốn.';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  accessToken: string;
}

let buyer1: TestUser;
let buyer2: TestUser;
let supplier: TestUser;
let sales: TestUser;
let adminOps: TestUser;
let adminFinance: TestUser;
let fileOwned: string;
let fileOwned2: string;
let fileNotReady: string;
let fileOther: string;
let applicationId: string;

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

async function createFile(
  ownerId: string,
  suffix: string,
  overrides: Record<string, unknown> = {},
) {
  const file = await prisma.fileObject.create({
    data: {
      ownerType: 'user',
      ownerId,
      bucket: 'cvc-private',
      s3Key: `${FILE_PREFIX}${RUN}-${suffix}.pdf`,
      declaredMime: 'application/pdf',
      sizeBytes: 1024,
      status: 'READY',
      scanStatus: 'CLEAN',
      ...overrides,
    },
  });
  return file.id;
}

const validApplication = () => ({
  businessName: 'Công ty TNHH Xuất nhập khẩu P4R50',
  businessType: 'Công ty TNHH',
  taxCode: '0101234567',
  contactName: 'Nguyễn Văn A',
  contactPhone: '0901234567',
  contactEmail: 'a@example.com',
  amountRequested: 150000.5,
  currency: 'CNY',
  purpose: 'Vốn nhập container hàng gia dụng đợt 12',
  acceptDisclaimer: true,
});

describeDb('Funding referral workflow (P4.50)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);

    buyer1 = await createUser(['buyer']);
    buyer2 = await createUser(['buyer']);
    supplier = await createUser(['supplier']);
    sales = await createUser(['sales']);
    adminOps = await createUser(['admin', 'admin_ops']);
    adminFinance = await createUser(['admin', 'admin_finance']);

    fileOwned = await createFile(buyer1.id, 'owned-1');
    fileOwned2 = await createFile(buyer1.id, 'owned-2');
    fileNotReady = await createFile(buyer1.id, 'not-ready', { status: 'UPLOADING' });
    fileOther = await createFile(buyer2.id, 'other');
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

    await prisma.fundingApplication.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  it('requires the applicant to acknowledge the disclaimer', async () => {
    const payload: Record<string, unknown> = validApplication();
    delete payload.acceptDisclaimer;
    const res = await api()
      .post('/api/v1/funding/applications')
      .set(auth(buyer1))
      .send(payload)
      .expect(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });

  it('creates an application and stores the disclaimer with it', async () => {
    const res = await api()
      .post('/api/v1/funding/applications')
      .set(auth(buyer1))
      .send({
        ...validApplication(),
        documents: [{ fileObjectId: fileOwned, kind: 'BUSINESS_LICENSE', name: 'Giấy phép KD' }],
      })
      .expect(201);

    applicationId = res.body.id;
    expect(res.body).toMatchObject({
      status: 'SUBMITTED',
      currency: 'CNY',
      amountRequested: '150000.50',
      businessName: validApplication().businessName,
      disclaimer: DISCLAIMER,
      disclaimerVersion: 'v1',
      decision: null,
    });
    expect(res.body.applicationNo).toMatch(/^CVC-FND-/);
    expect(res.body.disclaimerAcknowledgedAt).toBeTruthy();
    expect(res.body.documents).toHaveLength(1);
    expect(res.body.documents[0]).toMatchObject({
      fileObjectId: fileOwned,
      kind: 'BUSINESS_LICENSE',
      name: 'Giấy phép KD',
    });
    expect(res.body.events[0]).toMatchObject({ action: 'submitted', toStatus: 'SUBMITTED' });

    const stored = await prisma.fundingApplication.findUniqueOrThrow({
      where: { id: applicationId },
    });
    expect(stored.disclaimer).toBe(DISCLAIMER);
    expect(stored.disclaimerAcknowledgedAt).not.toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'funding.application_created', entityId: applicationId },
    });
    expect(audit).not.toBeNull();
  });

  it('lets a supplier submit too', async () => {
    const res = await api()
      .post('/api/v1/funding/applications')
      .set(auth(supplier))
      .send(validApplication())
      .expect(201);
    expect(res.body.status).toBe('SUBMITTED');
  });

  it('lists only the applicant own applications and hides others by 404', async () => {
    const mine = await api().get('/api/v1/funding/applications').set(auth(buyer1)).expect(200);
    expect(mine.body.total).toBe(1);
    expect(mine.body.items[0].id).toBe(applicationId);
    expect(mine.body.items[0].documentCount).toBe(1);
    expect(mine.body.items[0].disclaimer).toBe(DISCLAIMER);

    const other = await api().get('/api/v1/funding/applications').set(auth(buyer2)).expect(200);
    expect(other.body.total).toBe(0);

    await api().get(`/api/v1/funding/applications/${applicationId}`).set(auth(buyer2)).expect(404);
    await api().get(`/api/v1/funding/applications/${applicationId}`).set(auth(buyer1)).expect(200);
  });

  it('rejects documents owned by another user or not READY', async () => {
    const foreign = await api()
      .post(`/api/v1/funding/applications/${applicationId}/documents`)
      .set(auth(buyer1))
      .send({ documents: [{ fileObjectId: fileOther, kind: 'OTHER' }] })
      .expect(403);
    expect(foreign.body.code).toBe('FUNDING_FILE_FORBIDDEN');

    const notReady = await api()
      .post(`/api/v1/funding/applications/${applicationId}/documents`)
      .set(auth(buyer1))
      .send({ documents: [{ fileObjectId: fileNotReady, kind: 'OTHER' }] })
      .expect(400);
    expect(notReady.body.code).toBe('FUNDING_FILE_NOT_READY');
  });

  it('keeps the admin queue staff-only', async () => {
    await api().get('/api/v1/admin/funding/applications').set(auth(buyer1)).expect(403);
    await api().get('/api/v1/admin/funding/applications').set(auth(sales)).expect(403);
    await api().get('/api/v1/admin/funding/applications').set(auth(adminFinance)).expect(403);

    const queue = await api()
      .get('/api/v1/admin/funding/applications?status=SUBMITTED')
      .set(auth(adminOps))
      .expect(200);
    expect(queue.body.items.some((row: { id: string }) => row.id === applicationId)).toBe(true);
  });

  it('moves the file through reviewing and need_more_docs', async () => {
    const reviewing = await api()
      .post(`/api/v1/admin/funding/applications/${applicationId}/review`)
      .set(auth(adminOps))
      .send({ action: 'REVIEWING' })
      .expect(200);
    expect(reviewing.body.status).toBe('REVIEWING');
    expect(reviewing.body.reviewedBy.id).toBe(adminOps.id);

    const missingNote = await api()
      .post(`/api/v1/admin/funding/applications/${applicationId}/review`)
      .set(auth(adminOps))
      .send({ action: 'NEED_MORE_DOCS' })
      .expect(400);
    expect(missingNote.body.code).toBe('BAD_REQUEST');

    const needDocs = await api()
      .post(`/api/v1/admin/funding/applications/${applicationId}/review`)
      .set(auth(adminOps))
      .send({ action: 'NEED_MORE_DOCS', note: 'Bổ sung sao kê ngân hàng 6 tháng.' })
      .expect(200);
    expect(needDocs.body.status).toBe('NEED_MORE_DOCS');
    expect(needDocs.body.reviewNote).toBe('Bổ sung sao kê ngân hàng 6 tháng.');

    const notification = await prisma.notification.findFirst({
      where: { userId: buyer1.id, event: 'funding.application_need_more_docs' },
    });
    expect(notification).not.toBeNull();
  });

  it('resubmits documents and returns the file to reviewing', async () => {
    const res = await api()
      .post(`/api/v1/funding/applications/${applicationId}/documents`)
      .set(auth(buyer1))
      .send({
        documents: [{ fileObjectId: fileOwned2, kind: 'BANK_STATEMENT', name: 'Sao kê 6 tháng' }],
      })
      .expect(201);
    expect(res.body.status).toBe('REVIEWING');
    expect(res.body.documents).toHaveLength(2);
    expect(
      res.body.events.some((event: { action: string }) => event.action === 'resubmitted'),
    ).toBe(true);
  });

  it('forwards the file to an appraisal partner', async () => {
    const res = await api()
      .post(`/api/v1/admin/funding/applications/${applicationId}/forward`)
      .set(auth(adminOps))
      .send({ partnerName: 'Quỹ thẩm định P4R50', note: 'Hồ sơ đã đủ tài liệu.' })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'FORWARDED',
      forwardedTo: 'Quỹ thẩm định P4R50',
      forwardNote: 'Hồ sơ đã đủ tài liệu.',
    });
    expect(res.body.forwardedAt).toBeTruthy();
    expect(res.body.forwardedBy.id).toBe(adminOps.id);

    const blocked = await api()
      .post(`/api/v1/admin/funding/applications/${applicationId}/review`)
      .set(auth(adminOps))
      .send({ action: 'REVIEWING' })
      .expect(409);
    expect(blocked.body.code).toBe('FUNDING_NOT_REVIEWABLE');
  });

  it('records a decision only after forwarding and then locks the file', async () => {
    const fresh = await api()
      .post('/api/v1/funding/applications')
      .set(auth(buyer1))
      .send(validApplication())
      .expect(201);

    const tooEarly = await api()
      .post(`/api/v1/admin/funding/applications/${fresh.body.id}/decision`)
      .set(auth(adminOps))
      .send({ decision: 'APPROVED' })
      .expect(409);
    expect(tooEarly.body.code).toBe('FUNDING_NOT_FORWARDED');

    const decided = await api()
      .post(`/api/v1/admin/funding/applications/${applicationId}/decision`)
      .set(auth(adminFinance))
      .send({ decision: 'APPROVED', note: 'Đối tác chấp thuận 70% hạn mức.' })
      .expect(200);
    expect(decided.body).toMatchObject({
      status: 'DECIDED',
      decision: 'APPROVED',
      decisionNote: 'Đối tác chấp thuận 70% hạn mức.',
    });
    expect(decided.body.decidedBy.id).toBe(adminFinance.id);

    const reforward = await api()
      .post(`/api/v1/admin/funding/applications/${applicationId}/forward`)
      .set(auth(adminOps))
      .send({ partnerName: 'Quỹ khác' })
      .expect(409);
    expect(reforward.body.code).toBe('FUNDING_ALREADY_DECIDED');

    const redecide = await api()
      .post(`/api/v1/admin/funding/applications/${applicationId}/decision`)
      .set(auth(adminOps))
      .send({ decision: 'DECLINED' })
      .expect(409);
    expect(redecide.body.code).toBe('FUNDING_NOT_FORWARDED');
  });

  it('forbids finance from forwarding but allows ops to do it', async () => {
    const created = await api()
      .post('/api/v1/funding/applications')
      .set(auth(buyer1))
      .send(validApplication())
      .expect(201);

    await api()
      .post(`/api/v1/admin/funding/applications/${created.body.id}/forward`)
      .set(auth(adminFinance))
      .send({ partnerName: 'Quỹ thẩm định' })
      .expect(403);

    const forwarded = await api()
      .post(`/api/v1/admin/funding/applications/${created.body.id}/forward`)
      .set(auth(adminOps))
      .send({ partnerName: 'Quỹ thẩm định' })
      .expect(200);
    expect(forwarded.body.status).toBe('FORWARDED');
  });
});
