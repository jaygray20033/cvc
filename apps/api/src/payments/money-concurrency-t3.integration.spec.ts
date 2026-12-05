import { randomBytes, randomUUID } from 'node:crypto';

import { orderStageIndex } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { LedgerService } from '../common/ledger/ledger.service';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from '../wallet/wallet.service';

// T3 — Real DB two-admin concurrent races (`Promise.all`) over HTTP:
// 1. Two finance admins simultaneously approving the SAME single-layer Payment
// 2. Two finance admins simultaneously clicking `mark-paid` on an APPROVED Payout
// 3. Two finance admins simultaneously clicking `mark-paid` on an APPROVED Withdrawal
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

jest.setTimeout(120_000);

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = `t3race-${RUN.toLowerCase()}-`;
const ORDER_PREFIX = `CVC-T3R-${RUN}-`;
const FILE_PREFIX = `t3race/${RUN}/`;
const SUP_PREFIX = `T3R Supplier ${RUN} `;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
  actor: AccessPayload;
}

describeDb('T3 — Two-Admin Money Concurrency Races (Payment / Payout / Withdrawal)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  let ledger: LedgerService;
  let wallet: WalletService;
  let conservation: ConservationService;

  let buyer: TestUser;
  let withdrawer: TestUser;
  let supplierUser: TestUser;
  let admin1: TestUser;
  let admin2: TestUser;
  let supplierId: string;
  let supplierBankId: string;
  let withdrawerBankId: string;
  let _receivingAccountId: string;

  const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function createUser(roles: string[], displayName: string): Promise<TestUser> {
    const email = `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: 'x',
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        profile: {
          create: {
            displayName,
            orgType: 'PERSONAL',
          },
        },
        wallet: {
          create: {
            currency: 'VND',
            balance: 0,
            heldBalance: 0,
          },
        },
      },
    });
    await prisma.userRole.createMany({
      data: roles.map((role) => ({ userId: user.id, role })),
    });
    await prisma.kycSubmission.create({
      data: { userId: user.id, status: 'APPROVED' },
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
    const actor: AccessPayload = {
      sub: user.id,
      email,
      sid: sessionId,
      role: roles[0],
    };
    return {
      id: user.id,
      email,
      accessToken: tokens.accessToken(actor),
      actor,
    };
  }

  async function makeProofFile(ownerId: string, purpose: string): Promise<string> {
    const file = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId,
        bucket: 'cvc-private',
        s3Key: `${FILE_PREFIX}${randomUUID()}`,
        purpose,
        declaredMime: 'image/png',
        detectedMime: 'image/png',
        sizeBytes: 512,
        width: 800,
        height: 600,
        status: 'READY',
        scanStatus: 'CLEAN',
        sha256: randomBytes(32).toString('hex'),
      },
    });
    return file.id;
  }

  async function withUnlock<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
      const out = await fn(tx);
      await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
      return out;
    });
  }

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { startsWith: EMAIL_PREFIX } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);

    const orders = await prisma.order.findMany({
      where: { orderNo: { startsWith: ORDER_PREFIX } },
      select: { id: true },
    });
    const orderIds = orders.map((o) => o.id);

    const payments = await prisma.payment.findMany({
      where: { OR: [{ userId: { in: userIds } }, { purposeId: { in: orderIds } }] },
      select: { id: true },
    });
    const paymentIds = payments.map((p) => p.id);

    const payouts = await prisma.payout.findMany({
      where: { purposeId: { in: orderIds } },
      select: { id: true },
    });
    const payoutIds = payouts.map((p) => p.id);

    const withdrawals = await prisma.withdrawal.findMany({
      where: { wallet: { userId: { in: userIds } } },
      select: { id: true },
    });
    const withdrawalIds = withdrawals.map((w) => w.id);

    const ledgerTxs = await prisma.ledgerTransaction.findMany({
      where: {
        OR: [
          { refType: 'payment', refId: { in: paymentIds } },
          { refType: 'payout', refId: { in: payoutIds } },
          { refType: 'withdrawal', refId: { in: withdrawalIds } },
          { refType: 't3_seed_topup', refId: { in: userIds } },
        ],
      },
      select: { id: true },
    });
    const txIds = ledgerTxs.map((t) => t.id);

    await withUnlock(async (tx) => {
      if (txIds.length > 0) {
        await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: txIds } } });
        await tx.ledgerTransaction.deleteMany({ where: { id: { in: txIds } } });
      }
      if (payoutIds.length > 0) {
        await tx.payoutProof.deleteMany({ where: { payoutId: { in: payoutIds } } });
      }
      if (paymentIds.length > 0) {
        await tx.paymentProofRef.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
      }
    });

    await prisma.payout.deleteMany({ where: { id: { in: payoutIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.withdrawal.deleteMany({ where: { id: { in: withdrawalIds } } });
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });

    const sups = await prisma.supplier.findMany({
      where: { name: { startsWith: SUP_PREFIX } },
      select: { id: true },
    });
    const supIds = sups.map((s) => s.id);
    await prisma.supplierAccount.deleteMany({ where: { supplierId: { in: supIds } } });
    await prisma.supplier.deleteMany({ where: { id: { in: supIds } } });

    await prisma.receivingAccount.deleteMany({
      where: { accountNoHash: { startsWith: `t3r-recv-${RUN}` } },
    });
    await prisma.bankAccount.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.ledgerAccount.deleteMany({
      where: {
        code: {
          in: [...userIds.map((uid) => `CUS-${uid}`), ...supIds.map((sid) => `SUP-${sid}`)],
        },
        entries: { none: {} },
      },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    ledger = app.get(LedgerService);
    wallet = app.get(WalletService);
    conservation = app.get(ConservationService);

    buyer = await createUser(['buyer'], 'NGUYEN MINH BUYER');
    withdrawer = await createUser(['participant'], 'TRAN THU WITHDRAWER');
    supplierUser = await createUser(['supplier'], 'LE VAN SUPPLIER');
    admin1 = await createUser(['admin', 'admin_finance'], 'ADMIN FINANCE ONE');
    admin2 = await createUser(['admin', 'admin_finance'], 'ADMIN FINANCE TWO');

    const sup = await prisma.supplier.create({
      data: {
        name: `${SUP_PREFIX}Factory`,
        contactName: `${SUP_PREFIX}Factory`,
        status: 'ACTIVE',
      },
    });
    supplierId = sup.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true, status: 'ACTIVE' },
    });

    const supBank = await prisma.bankAccount.create({
      data: {
        userId: supplierUser.id,
        bankName: 'VietinBank',
        holderName: sup.name,
        accountNoEnc: 'enc',
        accountNoLast4: '7788',
        accountNoHash: `t3r-supbank-${RUN}-${randomUUID()}`,
        isDefault: true,
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
      },
    });
    supplierBankId = supBank.id;

    const wdBank = await prisma.bankAccount.create({
      data: {
        userId: withdrawer.id,
        bankName: 'Vietcombank',
        holderName: 'TRAN THU WITHDRAWER',
        accountNoEnc: 'enc',
        accountNoLast4: '3344',
        accountNoHash: `t3r-wdbank-${RUN}-${randomUUID()}`,
        isDefault: true,
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
      },
    });
    withdrawerBankId = wdBank.id;

    const recv = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        holderName: 'CONG TY TNHH CVC',
        accountNoEnc: 'enc',
        accountNoLast4: '6688',
        accountNoHash: `t3r-recv-${RUN}-${randomUUID()}`,
        isDefault: true,
        isActive: true,
      },
    });
    _receivingAccountId = recv.id;
  });

  afterAll(async () => {
    await cleanup();
    await conservation.run({ source: `t3-cleanup-${RUN}` });
    await app.close();
  });

  // ---------------------------------------------------------------------------
  // Race 1: Two finance admins simultaneously approving the SAME single-layer Payment
  // ---------------------------------------------------------------------------
  it('Race 1: admin1 & admin2 concurrently approving the same single-layer Payment post exactly 1 ledger tx and keep DEBIT === CREDIT', async () => {
    // Amount 1,500,000 VND is strictly below single-layer threshold (default 50,000,000 VND)
    const amount = 1_500_000;
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}PAY`,
        buyerId: buyer.id,
        supplierId,
        status: 'DEPOSIT',
        stageIndex: orderStageIndex('DEPOSIT'),
        totalAmount: 5_000_000,
        depositAmount: amount,
        currency: 'VND',
      },
    });

    const createRes = await api()
      .post(`/api/v1/orders/${order.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);
    const paymentId = createRes.body.id as string;

    const proofFileId = await makeProofFile(buyer.id, 'payment_proof');
    await api()
      .post(`/api/v1/payments/${paymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: proofFileId,
        amount,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        senderName: 'NGUYEN MINH BUYER',
        transactionRef: `T3PAYREF-${RUN}`,
      })
      .expect(200);

    const checklist = {
      correctReceivingAccount: true,
      correctAmount: true,
      correctReference: true,
      validTransferTime: true,
      uniqueProofImage: true,
      settledInBankStatement: true,
    };

    const [res1, res2] = await Promise.all([
      api()
        .post(`/api/v1/admin/payments/${paymentId}/approve`)
        .set(auth(admin1))
        .send({ receivedAmount: amount, checklist }),
      api()
        .post(`/api/v1/admin/payments/${paymentId}/approve`)
        .set(auth(admin2))
        .send({ receivedAmount: amount, checklist }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const txRows = await prisma.ledgerTransaction.findMany({
      where: { refType: 'payment', refId: paymentId },
      include: { entries: true },
    });
    expect(txRows).toHaveLength(1);
    expect(txRows[0].entries).toHaveLength(2);

    const buyerWallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } });
    expect(buyerWallet.balance.equals(new Prisma.Decimal(amount))).toBe(true);

    const trial = await ledger.trialBalance('VND');
    expect(trial.balanced).toBe(true);
    const report = await conservation.run({ source: `t3-race-payment-${RUN}` });
    expect(report.status).toBe('OK');
    expect(report.ledger.balanced).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Race 2: Two finance admins simultaneously clicking `mark-paid` on an APPROVED Payout
  // ---------------------------------------------------------------------------
  it('Race 2: admin1 & admin2 concurrently clicking mark-paid on an APPROVED Payout let exactly 1 succeed (200) and reject the other (409) with 1 ledger entry', async () => {
    const payoutAmount = 1_200_000;
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}PO`,
        buyerId: buyer.id,
        supplierId,
        status: 'COMPLETED',
        stageIndex: orderStageIndex('COMPLETED'),
        totalAmount: payoutAmount,
        depositAmount: payoutAmount,
        currency: 'VND',
      },
    });

    const createPo = await api()
      .post(`/api/v1/admin/orders/${order.id}/supplier-payouts`)
      .set(auth(admin1))
      .send({
        amount: payoutAmount,
        bankAccountId: supplierBankId,
        reason: 'Tất toán đơn T3 concurrency',
      })
      .expect(201);
    const payoutId = createPo.body.id as string;

    const approvedPo = await api()
      .post(`/api/v1/admin/payouts/${payoutId}/approve`)
      .set(auth(admin1))
      .send({ note: 'Duyệt chi 1 lớp dưới ngưỡng' })
      .expect(200);
    expect(approvedPo.body.status).toBe('APPROVED');

    const [proof1, proof2] = await Promise.all([
      makeProofFile(admin1.id, 'payout_proof'),
      makeProofFile(admin2.id, 'payout_proof'),
    ]);

    const [res1, res2] = await Promise.all([
      api()
        .post(`/api/v1/admin/payouts/${payoutId}/mark-paid`)
        .set(auth(admin1))
        .send({ fileObjectId: proof1, transactionRef: `T3PO-${RUN}-A1` }),
      api()
        .post(`/api/v1/admin/payouts/${payoutId}/mark-paid`)
        .set(auth(admin2))
        .send({ fileObjectId: proof2, transactionRef: `T3PO-${RUN}-A2` }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const txRows = await prisma.ledgerTransaction.findMany({
      where: { refType: 'payout', refId: payoutId },
      include: { entries: true },
    });
    expect(txRows).toHaveLength(1);
    expect(txRows[0].entries).toHaveLength(2);

    const proofCount = await prisma.payoutProof.count({ where: { payoutId } });
    expect(proofCount).toBe(1);

    const report = await conservation.run({ source: `t3-race-payout-${RUN}` });
    expect(report.status).toBe('OK');
    expect(report.ledger.balanced).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Race 3: Two finance admins simultaneously clicking `mark-paid` on an APPROVED Withdrawal
  // ---------------------------------------------------------------------------
  it('Race 3: admin1 & admin2 concurrently clicking mark-paid on an APPROVED Withdrawal capture held balance once, post 1 ledger entry, and never drive wallet negative', async () => {
    const initialDeposit = 1_000_000;
    const withdrawAmount = 600_000;

    // Seed balanced wallet liability for withdrawer
    await prisma.$transaction(async (tx) => {
      await wallet.credit(tx, {
        userId: withdrawer.id,
        amount: initialDeposit,
        currency: 'VND',
        createdById: admin1.id,
        refType: 't3_seed_topup',
        refId: withdrawer.id,
        idempotencyKey: `t3-wd-seed:${withdrawer.id}`,
        note: 'Nạp ví test T3 race withdrawal',
      });
    });

    const reqRes = await api()
      .post('/api/v1/me/withdrawals')
      .set(auth(withdrawer))
      .send({
        amount: withdrawAmount,
        bankAccountId: withdrawerBankId,
        note: 'Rút tiền T3 race',
      })
      .expect(201);
    const withdrawalId = reqRes.body.id as string;

    const appRes = await api()
      .post(`/api/v1/admin/withdrawals/${withdrawalId}/approve`)
      .set(auth(admin1))
      .send({ note: 'Duyệt rút tiền dưới ngưỡng' })
      .expect(200);
    expect(appRes.body.status).toBe('APPROVED');

    const [proof1, proof2] = await Promise.all([
      makeProofFile(admin1.id, 'withdrawal_proof'),
      makeProofFile(admin2.id, 'withdrawal_proof'),
    ]);

    const [res1, res2] = await Promise.all([
      api()
        .post(`/api/v1/admin/withdrawals/${withdrawalId}/mark-paid`)
        .set(auth(admin1))
        .send({ fileObjectId: proof1, transactionRef: `T3WD-${RUN}-A1` }),
      api()
        .post(`/api/v1/admin/withdrawals/${withdrawalId}/mark-paid`)
        .set(auth(admin2))
        .send({ fileObjectId: proof2, transactionRef: `T3WD-${RUN}-A2` }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const txRows = await prisma.ledgerTransaction.findMany({
      where: { refType: 'withdrawal', refId: withdrawalId },
      include: { entries: true },
    });
    expect(txRows).toHaveLength(1);
    expect(txRows[0].entries).toHaveLength(2);

    const updatedWallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId: withdrawer.id },
    });
    expect(updatedWallet.balance.equals(new Prisma.Decimal(initialDeposit - withdrawAmount))).toBe(
      true,
    );
    expect(updatedWallet.heldBalance.equals(new Prisma.Decimal(0))).toBe(true);
    expect(updatedWallet.balance.gte(0)).toBe(true);
    expect(updatedWallet.heldBalance.gte(0)).toBe(true);

    const report = await conservation.run({ source: `t3-race-withdrawal-${RUN}` });
    expect(report.status).toBe('OK');
    expect(report.ledger.balanced).toBe(true);
    expect(report.wallets.mismatches).toEqual([]);
  });
});
