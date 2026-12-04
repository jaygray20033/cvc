import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P5.9 integration — CVC receiving bank account management:
// only admin_super proposes/approves, two-layer approval (different admins),
// immutable change history, audit log, and user-facing official-only accounts
// with anti-chat-scam warning. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p59-ra-test-';
const HOLDER_PREFIX = 'CVC P59 ';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let superAdminA: TestUser;
let superAdminB: TestUser;
let financeAdmin: TestUser;
let opsAdmin: TestUser;
let buyer: TestUser;
let sales: TestUser;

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
  const users = await prisma.user.findMany({
    where: { email: { startsWith: EMAIL_PREFIX } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);

  const accounts = await prisma.receivingAccount.findMany({
    where: { holderName: { startsWith: HOLDER_PREFIX } },
    select: { id: true },
  });
  const accountIds = accounts.map((a) => a.id);

  await prisma.receivingAccountHistory.deleteMany({
    where: { receivingAccountId: { in: accountIds } },
  });
  await prisma.receivingAccountChangeRequest.deleteMany({
    where: {
      OR: [{ receivingAccountId: { in: accountIds } }, { requestedById: { in: userIds } }],
    },
  });
  await prisma.receivingAccount.deleteMany({ where: { id: { in: accountIds } } });
  await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

describeDb('ReceivingAccount two-layer management (P5.9)', () => {
  jest.setTimeout(30_000);

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    await cleanup();

    superAdminA = await createUser(['admin', 'admin_super']);
    superAdminB = await createUser(['admin', 'admin_super']);
    financeAdmin = await createUser(['admin', 'admin_finance']);
    opsAdmin = await createUser(['admin', 'admin_ops']);
    buyer = await createUser(['buyer']);
    sales = await createUser(['sales']);
  }, 90_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  function randomAccountNo(): string {
    return `10${Math.floor(100_000_000 + Math.random() * 899_999_999)}`;
  }

  it('blocks regular users, sales, admin_ops, and admin_finance from adding or editing receiving accounts', async () => {
    const payload = {
      bankName: 'Vietcombank',
      bankCode: 'VCB',
      holderName: `${HOLDER_PREFIX}Blocked`,
      accountNo: randomAccountNo(),
      purpose: 'DEPOSIT',
      reason: 'Thử phân quyền',
    };

    for (const actor of [buyer, sales, opsAdmin, financeAdmin]) {
      const res = await api()
        .post('/api/v1/admin/receiving-accounts')
        .set(auth(actor))
        .send(payload);
      expect(res.status).toBe(403);
    }

    // admin_finance can read admin list, while buyer/sales/admin_ops cannot.
    const financeList = await api().get('/api/v1/admin/receiving-accounts').set(auth(financeAdmin));
    expect(financeList.status).toBe(200);
    const buyerAdminList = await api().get('/api/v1/admin/receiving-accounts').set(auth(buyer));
    expect(buyerAdminList.status).toBe(403);
    const opsAdminList = await api().get('/api/v1/admin/receiving-accounts').set(auth(opsAdmin));
    expect(opsAdminList.status).toBe(403);
  });

  it('requires two different admin_super approvals for CREATE and UPDATE, logs history & audit, and shows warning to users', async () => {
    const accountNo = randomAccountNo();
    const last4 = accountNo.slice(-4);
    const holderV1 = `${HOLDER_PREFIX}DEPOSIT V1`;

    // Layer 1: admin_super A proposes creating a DEPOSIT account.
    const proposed = await api()
      .post('/api/v1/admin/receiving-accounts')
      .set(auth(superAdminA))
      .send({
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        holderName: holderV1,
        accountNo,
        purpose: 'DEPOSIT',
        branch: 'Chi nhánh TP.HCM',
        isDefault: true,
        isActive: true,
        reason: 'Thêm tài khoản nhận cọc chính thức CVC',
      });
    expect(proposed.status).toBe(201);
    expect(proposed.body.requiresSecondApproval).toBe(true);
    expect(proposed.body.changeRequest.status).toBe('PENDING_APPROVAL');
    expect(proposed.body.changeRequest.accountNoMasked).toBe(`****${last4}`);
    // Response must NEVER leak plaintext accountNo on admin write.
    expect(JSON.stringify(proposed.body)).not.toContain(accountNo);

    const changeId = proposed.body.changeRequest.id as string;

    // Before Layer 2 approval: users MUST NOT see this account yet.
    const beforeApprovalPublic = await api()
      .get('/api/v1/receiving-accounts?purpose=DEPOSIT')
      .set(auth(buyer));
    expect(beforeApprovalPublic.status).toBe(200);
    expect(beforeApprovalPublic.body.officialSourceOnly).toBe(true);
    expect((beforeApprovalPublic.body.warning as string).toLowerCase()).toContain(
      'không chuyển vào',
    );
    expect(
      (beforeApprovalPublic.body.items as Array<{ holderName: string }>).some(
        (item) => item.holderName === holderV1,
      ),
    ).toBe(false);

    // Self-approval by admin_super A MUST be rejected.
    const selfApprove = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${changeId}/approve`)
      .set(auth(superAdminA))
      .send({ note: 'Tự duyệt' });
    expect(selfApprove.status).toBe(409);
    expect(selfApprove.body.code).toBe('DUAL_APPROVAL_SAME_ADMIN');

    // admin_finance cannot approve layer 2 either (only admin_super).
    const financeApprove = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${changeId}/approve`)
      .set(auth(financeAdmin))
      .send({});
    expect(financeApprove.status).toBe(403);

    // Layer 2: admin_super B approves -> account goes live!
    const approved = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${changeId}/approve`)
      .set(auth(superAdminB))
      .send({ note: 'Đã đối chiếu hồ sơ ngân hàng' });
    expect(approved.status).toBe(200);
    expect(approved.body.account).toMatchObject({
      bankName: 'Vietcombank',
      bankCode: 'VCB',
      bankBin: '970436',
      holderName: holderV1,
      accountNoMasked: `****${last4}`,
      purpose: 'DEPOSIT',
      isActive: true,
      version: 1,
    });
    expect(approved.body.changeRequest.status).toBe('APPROVED');
    const accountId = approved.body.account.id as string;

    // User now sees the official account with full decrypted accountNo + anti-chat warning.
    const afterApprovalPublic = await api()
      .get('/api/v1/receiving-accounts?purpose=DEPOSIT')
      .set(auth(buyer));
    expect(afterApprovalPublic.status).toBe(200);
    const liveItem = (
      afterApprovalPublic.body.items as Array<{
        id: string;
        accountNo: string;
        bankBin: string;
        holderName: string;
      }>
    ).find((item) => item.id === accountId);
    expect(liveItem).toMatchObject({
      id: accountId,
      accountNo,
      bankBin: '970436',
      holderName: holderV1,
    });

    // Stored in DB encrypted (NOT plaintext).
    const dbRow = await prisma.receivingAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(dbRow.accountNoEnc).not.toBe(accountNo);
    expect(dbRow.accountNoEnc.length).toBeGreaterThan(30);

    // Layer 1 UPDATE: admin_super B proposes changing holderName + purpose.
    const holderV2 = `${HOLDER_PREFIX}DEPOSIT V2`;
    const updateReq = await api()
      .patch(`/api/v1/admin/receiving-accounts/${accountId}`)
      .set(auth(superAdminB))
      .send({
        holderName: holderV2,
        purpose: 'PURCHASE',
        reason: 'Đổi mục đích sang nhận tiền mua hộ',
      });
    expect(updateReq.status).toBe(200);
    expect(updateReq.body.requiresSecondApproval).toBe(true);
    const updateChangeId = updateReq.body.changeRequest.id as string;

    // Live record is STILL V1 before Layer 2 approval!
    const stillV1 = await prisma.receivingAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(stillV1.holderName).toBe(holderV1);
    expect(stillV1.purpose).toBe('DEPOSIT');

    // Concurrent pending change on same account is blocked.
    const conflictUpdate = await api()
      .patch(`/api/v1/admin/receiving-accounts/${accountId}`)
      .set(auth(superAdminA))
      .send({ note: 'Sửa song song', reason: 'Thử sửa khi đang có yêu cầu chờ duyệt' });
    expect(conflictUpdate.status).toBe(409);
    expect(conflictUpdate.body.code).toBe('PENDING_CHANGE_EXISTS');

    // admin_super B cannot self-approve their own update.
    const selfUpdateApprove = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${updateChangeId}/approve`)
      .set(auth(superAdminB))
      .send({});
    expect(selfUpdateApprove.status).toBe(409);

    // admin_super A approves Layer 2 -> V2 applied!
    const updateApproved = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${updateChangeId}/approve`)
      .set(auth(superAdminA))
      .send({ note: 'Xác nhận đổi mục đích' });
    expect(updateApproved.status).toBe(200);
    expect(updateApproved.body.account).toMatchObject({
      holderName: holderV2,
      purpose: 'PURCHASE',
      version: 2,
    });

    // History records v2 (with masked before/after) and v1.
    const historyRes = await api()
      .get(`/api/v1/admin/receiving-accounts/${accountId}/history`)
      .set(auth(financeAdmin));
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.currentVersion).toBe(2);
    expect(historyRes.body.items).toHaveLength(2);
    expect(historyRes.body.items[0]).toMatchObject({
      action: 'UPDATE',
      version: 2,
      requestedById: superAdminB.id,
      approvedById: superAdminA.id,
    });
    expect(historyRes.body.items[0].beforeSnapshot.holderName).toBe(holderV1);
    expect(historyRes.body.items[0].afterSnapshot.holderName).toBe(holderV2);
    expect(JSON.stringify(historyRes.body)).not.toContain(accountNo);

    // Audit logs recorded both requested and approved events without leaking raw accountNo.
    const auditRows = await prisma.auditLog.findMany({
      where: {
        action: { in: ['receiving_account.change_requested', 'receiving_account.change_approved'] },
        entityId: { in: [changeId, updateChangeId, accountId] },
      },
    });
    expect(auditRows.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(auditRows)).not.toContain(accountNo);
  });

  it('supports rejecting or cancelling pending changes and hides non-effective accounts from users', async () => {
    const accountNo = randomAccountNo();
    const holder = `${HOLDER_PREFIX}FUTURE ACCOUNT`;

    // Propose an account whose effectiveFrom is in the future.
    const futureFrom = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const created = await api()
      .post('/api/v1/admin/receiving-accounts')
      .set(auth(superAdminA))
      .send({
        bankName: 'Techcombank',
        bankCode: 'TCB',
        holderName: holder,
        accountNo,
        purpose: 'FEE',
        effectiveFrom: futureFrom,
        reason: 'Tài khoản thu phí mở tuần tới',
      });
    expect(created.status).toBe(201);
    const approve = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${created.body.changeRequest.id}/approve`)
      .set(auth(superAdminB))
      .send({});
    expect(approve.status).toBe(200);
    expect(approve.body.account.isCurrentlyEffective).toBe(false);

    // Users MUST NOT see future-dated accounts yet.
    const publicList = await api().get('/api/v1/receiving-accounts?purpose=FEE').set(auth(buyer));
    expect(publicList.status).toBe(200);
    expect(
      (publicList.body.items as Array<{ id: string }>).some(
        (item) => item.id === approve.body.account.id,
      ),
    ).toBe(false);

    // Reject flow leaves the account untouched.
    const propReject = await api()
      .patch(`/api/v1/admin/receiving-accounts/${approve.body.account.id}`)
      .set(auth(superAdminA))
      .send({ isActive: false, reason: 'Thử tắt' });
    expect(propReject.status).toBe(200);
    const rejected = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${propReject.body.changeRequest.id}/reject`)
      .set(auth(superAdminB))
      .send({ reason: 'Chưa cần tắt lúc này' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.changeRequest.status).toBe('REJECTED');

    const stillActive = await prisma.receivingAccount.findUniqueOrThrow({
      where: { id: approve.body.account.id as string },
    });
    expect(stillActive.isActive).toBe(true);

    // Cancel flow lets requester cancel their own pending change.
    const propCancel = await api()
      .patch(`/api/v1/admin/receiving-accounts/${approve.body.account.id}`)
      .set(auth(superAdminA))
      .send({ note: 'Ghi chú nhầm', reason: 'Thử hủy yêu cầu' });
    expect(propCancel.status).toBe(200);
    const wrongCancel = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${propCancel.body.changeRequest.id}/cancel`)
      .set(auth(superAdminB));
    expect(wrongCancel.status).toBe(409);

    const cancelled = await api()
      .post(`/api/v1/admin/receiving-accounts/changes/${propCancel.body.changeRequest.id}/cancel`)
      .set(auth(superAdminA));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.changeRequest.status).toBe('CANCELLED');
  });
});
