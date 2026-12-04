import { randomBytes, randomUUID } from 'node:crypto';

import { orderStageIndex } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ContractType, type OrderStatus, Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { encryptAesGcm } from '../common/utils/encryption';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from './payments.service';

// P5.12 integration — Finance proof review queue & workbench:
// SLA calculation & red overdue highlighting, zoomable proof URLs alongside request context,
// 6-item reconciliation checklist, partial/full/reject/request-more branches,
// two-layer approval above threshold (distinct approvers), idempotent single ledger posting,
// order & campaign participation state updates, notifications, audit logs, and immutable proofs.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p512-test-';
const ORDER_PREFIX = 'CVC-ORD-P512-';
const HOLDER_PREFIX = 'CVC P512 ';
const CAMPAIGN_PREFIX = 'P512 Lot ';
const FILE_PREFIX = 'p512-test/';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let paymentsService: PaymentsService;
let encryptionKey: string;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let buyer: TestUser;
let participantUser: TestUser;
let finance1: TestUser;
let finance2: TestUser;
let opsAdmin: TestUser;
let supplierUser: TestUser;
let supplierId: string;
let depositAccountId: string;
let purchaseAccountId: string;
let productId: string;
let createdTemplateId: string | null = null;

const FULL_CHECKLIST = {
  correctReceivingAccount: true,
  correctAmount: true,
  correctReference: true,
  validTransferTime: true,
  uniqueProofImage: true,
  settledInBankStatement: true,
};

function makeEmail(): string {
  return `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
}

async function createUser(roles: string[], displayName?: string): Promise<TestUser> {
  const email = makeEmail();
  const user = await prisma.user.create({
    data: { email, passwordHash: 'x', emailVerifiedAt: new Date(), status: 'ACTIVE' },
  });
  await prisma.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, role })) });
  if (displayName) {
    await prisma.profile.create({
      data: { userId: user.id, displayName, representativeName: displayName },
    });
    await prisma.kycSubmission.create({
      data: {
        userId: user.id,
        status: 'APPROVED',
        reviewedAt: new Date(),
      },
    });
  }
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

async function withUnlock<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
    const result = await fn(tx);
    await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
    return result;
  });
}

async function cleanup(): Promise<void> {
  const orders = await prisma.order.findMany({
    where: { orderNo: { startsWith: ORDER_PREFIX } },
    select: { id: true },
  });
  const orderIds = orders.map((o) => o.id);

  const campaigns = await prisma.campaign.findMany({
    where: { name: { startsWith: CAMPAIGN_PREFIX } },
    select: { id: true },
  });
  const campaignIds = campaigns.map((c) => c.id);
  const participations = await prisma.participation.findMany({
    where: { campaignId: { in: campaignIds } },
    select: { id: true },
  });
  const participationIds = participations.map((p) => p.id);

  const users = await prisma.user.findMany({
    where: { email: { startsWith: EMAIL_PREFIX } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);

  const payments = await prisma.payment.findMany({
    where: {
      OR: [
        { purposeType: 'order', purposeId: { in: orderIds } },
        { purposeType: 'participation', purposeId: { in: participationIds } },
        { userId: { in: userIds } },
      ],
    },
    select: { id: true },
  });
  const paymentIds = payments.map((p) => p.id);

  const ledger = await prisma.ledgerTransaction.findMany({
    where: {
      refType: { in: ['payment', 'participation_payment'] },
      refId: { in: paymentIds },
    },
    select: { id: true },
  });
  const txIds = ledger.map((l) => l.id);

  await prisma.bankStatementImport.deleteMany({
    where: { fileName: { startsWith: 'p512-stmt-' } },
  });

  await withUnlock(async (tx) => {
    await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: txIds } } });
    await tx.ledgerTransaction.deleteMany({ where: { id: { in: txIds } } });
    await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
  });

  await prisma.paymentProofRef.deleteMany({ where: { paymentId: { in: paymentIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  await prisma.orderEvent.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });

  const contracts = await prisma.contract.findMany({
    where: { ownerType: 'participation', ownerId: { in: participationIds } },
    select: { id: true },
  });
  if (contracts.length > 0) {
    const contractIds = contracts.map((c) => c.id);
    await prisma.contractSignature.deleteMany({ where: { contractId: { in: contractIds } } });
    await prisma.contractParty.deleteMany({ where: { contractId: { in: contractIds } } });
    await prisma.contractVersion.deleteMany({ where: { contractId: { in: contractIds } } });
    await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
  }
  await prisma.campaignStageLog.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.participationLine.deleteMany({
    where: { participationId: { in: participationIds } },
  });
  await prisma.participation.deleteMany({ where: { id: { in: participationIds } } });
  await prisma.campaignLine.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
  await prisma.product.deleteMany({ where: { sku: { startsWith: 'P512-SKU-' } } });
  await prisma.category.deleteMany({ where: { slug: { startsWith: 'p512-cat-' } } });

  if (createdTemplateId) {
    await prisma.contractTemplate.deleteMany({ where: { id: createdTemplateId } });
    createdTemplateId = null;
  }

  await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
  await prisma.receivingAccount.deleteMany({
    where: { holderName: { startsWith: HOLDER_PREFIX } },
  });

  const suppliers = await prisma.supplier.findMany({
    where: { name: { startsWith: 'P512 Supplier ' } },
    select: { id: true },
  });
  await prisma.supplier.deleteMany({ where: { id: { in: suppliers.map((s) => s.id) } } });

  if (userIds.length > 0) {
    await prisma.ledgerAccount.deleteMany({
      where: { code: { in: userIds.map((id) => `CUS-${id}`) } },
    });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

describeDb('Finance payment proof review queue & two-layer approval (P5.12)', () => {
  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    paymentsService = app.get(PaymentsService);
    encryptionKey = app.get(ConfigService).get<string>('encryption.key', '');

    await cleanup();
    await prisma.moneyConservationRun.deleteMany({});

    buyer = await createUser(['buyer'], 'Nguyễn Văn Mua');
    participantUser = await createUser(['participant'], 'Trần Thị Tham Gia');
    finance1 = await createUser(['admin', 'admin_finance']);
    finance2 = await createUser(['admin', 'admin_finance']);
    opsAdmin = await createUser(['admin', 'admin_ops']);
    supplierUser = await createUser(['supplier']);

    const supplier = await prisma.supplier.create({
      data: { name: `P512 Supplier ${Date.now()}`, status: 'ACTIVE' },
    });
    supplierId = supplier.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true },
    });

    await prisma.receivingAccount.updateMany({
      where: { purpose: { in: ['DEPOSIT', 'PURCHASE'] }, isDefault: true },
      data: { isDefault: false },
    });
    const depositAcc = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        purpose: 'DEPOSIT',
        accountNoEnc: encryptAesGcm('1019998888', encryptionKey),
        accountNoLast4: '8888',
        accountNoHash: `p512-dep-${randomUUID()}`,
        holderName: `${HOLDER_PREFIX}DEPOSIT`,
        isActive: true,
        isDefault: true,
      },
    });
    depositAccountId = depositAcc.id;

    const purchaseAcc = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        purpose: 'PURCHASE',
        accountNoEnc: encryptAesGcm('1019997777', encryptionKey),
        accountNoLast4: '7777',
        accountNoHash: `p512-pur-${randomUUID()}`,
        holderName: `${HOLDER_PREFIX}PURCHASE`,
        isActive: true,
        isDefault: true,
      },
    });
    purchaseAccountId = purchaseAcc.id;

    const category = await prisma.category.create({
      data: {
        name: `Danh mục P512 ${Date.now()}`,
        slug: `p512-cat-${Date.now()}`,
      },
    });
    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        sku: `P512-SKU-${Date.now()}`,
        name: 'Sản phẩm lô P512',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
    productId = product.id;

    const existingTpl = await prisma.contractTemplate.findFirst({
      where: { type: ContractType.PARTICIPATION, isActive: true },
      select: { id: true },
    });
    if (!existingTpl) {
      const tpl = await prisma.contractTemplate.create({
        data: {
          type: ContractType.PARTICIPATION,
          title: 'Mẫu tham gia lô P512',
          content: 'Thỏa thuận {{campaignName}} - {{participantName}} - {{totalAmount}}',
          version: 999,
          isActive: true,
        },
      });
      createdTemplateId = tpl.id;
    }
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function createOrder(
    status: OrderStatus,
    depositAmount = 1_000_000,
    totalAmount = 2_000_000,
  ): Promise<{ id: string; orderNo: string }> {
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}${Date.now().toString(36).toUpperCase()}${Math.floor(
          Math.random() * 1000,
        )}`,
        buyerId: buyer.id,
        supplierId,
        status,
        stageIndex: orderStageIndex(status as 'CONTRACT'),
        totalAmount,
        depositAmount,
        currency: 'VND',
      },
      select: { id: true, orderNo: true },
    });
    return order;
  }

  async function makeProofFile(ownerId: string): Promise<string> {
    const file = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId,
        bucket: 'cvc-private',
        s3Key: `${FILE_PREFIX}${randomUUID()}.png`,
        purpose: 'payment_proof',
        declaredMime: 'image/png',
        detectedMime: 'image/png',
        sizeBytes: 2048,
        width: 800,
        height: 1200,
        status: 'READY',
        scanStatus: 'CLEAN',
        sha256: randomBytes(32).toString('hex'),
      },
    });
    return file.id;
  }

  it('displays SLA, highlights overdue items in red, filters overdueOnly, and reminds finance admins', async () => {
    const orderFresh = await createOrder('CONTRACT', 1_000_000, 2_000_000);
    const orderOverdue = await createOrder('CONTRACT', 1_500_000, 3_000_000);

    const payFresh = await api()
      .post(`/api/v1/orders/${orderFresh.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);
    const payOverdue = await api()
      .post(`/api/v1/orders/${orderOverdue.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);

    await api()
      .post(`/api/v1/payments/${payFresh.body.id}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 1_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `P512F-${randomUUID().slice(0, 12)}`,
      })
      .expect(200);

    await api()
      .post(`/api/v1/payments/${payOverdue.body.id}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 1_500_000,
        transferredAt: new Date(Date.now() - 6 * 3_600_000).toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `P512O-${randomUUID().slice(0, 12)}`,
      })
      .expect(200);

    // Backdate proofSubmittedAt past the 4h review SLA.
    await prisma.payment.update({
      where: { id: payOverdue.body.id },
      data: { proofSubmittedAt: new Date(Date.now() - 6 * 3_600_000) },
    });

    // Non-finance admin cannot access queue.
    await api().get('/api/v1/admin/payments').set(auth(opsAdmin)).expect(403);

    const queue = await api()
      .get('/api/v1/admin/payments?status=PROOF_SUBMITTED&limit=50')
      .set(auth(finance1))
      .expect(200);

    expect(queue.body.summary.overdueCount).toBeGreaterThanOrEqual(1);
    const overdueRow = queue.body.items.find(
      (item: { id: string }) => item.id === payOverdue.body.id,
    );
    const freshRow = queue.body.items.find((item: { id: string }) => item.id === payFresh.body.id);
    expect(overdueRow.reviewSla).toMatchObject({
      isOverdue: true,
      highlight: 'danger',
      overdueColor: 'red',
    });
    expect(overdueRow.reviewSla.overdueMinutes).toBeGreaterThan(100);
    expect(freshRow.reviewSla).toMatchObject({
      isOverdue: false,
      highlight: 'warning',
      overdueColor: null,
    });

    const overdueOnly = await api()
      .get('/api/v1/admin/payments?overdueOnly=true&limit=50')
      .set(auth(finance1))
      .expect(200);
    expect(
      overdueOnly.body.items.some((item: { id: string }) => item.id === payOverdue.body.id),
    ).toBe(true);
    expect(
      overdueOnly.body.items.some((item: { id: string }) => item.id === payFresh.body.id),
    ).toBe(false);

    const firstRemind = await paymentsService.remindOverdueReviews();
    expect(firstRemind.reminded).toBeGreaterThanOrEqual(1);
    // Immediate second run within cooldown does not spam admins again.
    const secondRemind = await paymentsService.remindOverdueReviews();
    expect(secondRemind.reminded).toBe(0);
  });

  it('provides zoomable proof workbench with bank statement matching and enforces the 6-item checklist', async () => {
    const order = await createOrder('CONTRACT', 2_000_000, 4_000_000);
    const created = await api()
      .post(`/api/v1/orders/${order.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);

    const paymentId = created.body.id as string;
    const referenceCode = created.body.referenceCode as string;

    await api()
      .post(`/api/v1/payments/${paymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 2_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'MB Bank',
        transactionRef: `P512WB-${randomUUID().slice(0, 12)}`,
      })
      .expect(200);

    // Seed a bank statement credit line mentioning the reference code.
    await prisma.bankStatementImport.create({
      data: {
        fileName: `p512-stmt-${Date.now()}.csv`,
        fileHash: randomBytes(32).toString('hex'),
        status: 'COMPLETED',
        totalLines: 1,
        importedById: finance1.id,
        lines: {
          create: [
            {
              lineNo: 1,
              transactionDate: new Date(),
              description: `MBVCB chuyen khoan ${referenceCode}`,
              amount: new Prisma.Decimal(2_000_000),
              reference: referenceCode,
            },
          ],
        },
      },
    });

    const workbench = await api()
      .get(`/api/v1/admin/payments/${paymentId}`)
      .set(auth(finance1))
      .expect(200);

    expect(workbench.body.receivingAccount.accountNo).toBe('1019998888');
    expect(workbench.body.checklistTemplate).toHaveLength(6);
    expect(workbench.body.proofs[0].zoomUrl).toContain('http');
    expect(workbench.body.proofs[0].files[0].zoomUrl).toContain('http');
    expect(workbench.body.autoVerification).toMatchObject({
      declaredAmountMatchesRequested: true,
      validTransferTime: true,
      uniqueProofImage: true,
      bankStatementMatch: { matched: true, amount: '2000000' },
    });

    // Incomplete checklist must be rejected with 400 CHECKLIST_INCOMPLETE.
    const incomplete = await api()
      .post(`/api/v1/admin/payments/${paymentId}/approve`)
      .set(auth(finance1))
      .send({
        receivedAmount: 2_000_000,
        checklist: { ...FULL_CHECKLIST, settledInBankStatement: false },
      });
    expect(incomplete.status).toBe(400);
    expect(incomplete.body.code).toBe('CHECKLIST_INCOMPLETE');

    const wrongAmountCheck = await api()
      .post(`/api/v1/admin/payments/${paymentId}/approve`)
      .set(auth(finance1))
      .send({
        receivedAmount: 2_000_000,
        checklist: { ...FULL_CHECKLIST, correctAmount: false },
      });
    expect(wrongAmountCheck.status).toBe(400);
    expect(wrongAmountCheck.body.code).toBe('CHECKLIST_INCOMPLETE');
  });

  it('handles request-more, reject, partial approval, idempotent single ledger post, and immutable approved proofs', async () => {
    const order = await createOrder('CONTRACT', 1_200_000, 2_400_000);
    const created = await api()
      .post(`/api/v1/orders/${order.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);
    const paymentId = created.body.id as string;

    await api()
      .post(`/api/v1/payments/${paymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 1_200_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'ACB',
        transactionRef: `P512BR1-${randomUUID().slice(0, 10)}`,
      })
      .expect(200);

    // 1. Request more proof
    const more = await api()
      .post(`/api/v1/admin/payments/${paymentId}/request-more`)
      .set(auth(finance1))
      .send({ reason: 'Thiếu phần mã giao dịch trên biên lai' })
      .expect(200);
    expect(more.body.status).toBe('AWAITING_PROOF');

    // Buyer submits supplementary proof
    await api()
      .post(`/api/v1/payments/${paymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 1_200_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'ACB',
        transactionRef: `P512BR2-${randomUUID().slice(0, 10)}`,
      })
      .expect(200);

    // 2. Reject proof
    const rejected = await api()
      .post(`/api/v1/admin/payments/${paymentId}/reject`)
      .set(auth(finance1))
      .send({ reason: 'Sai mã giao dịch' })
      .expect(200);
    expect(rejected.body.status).toBe('REJECTED');

    // Buyer submits corrected proof (3rd immutable record)
    await api()
      .post(`/api/v1/payments/${paymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 800_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'ACB',
        transactionRef: `P512BR3-${randomUUID().slice(0, 10)}`,
      })
      .expect(200);

    // 3. Partial approval with Idempotency-Key
    const idemKey = `p512-approve-${randomUUID()}`;
    const approved = await api()
      .post(`/api/v1/admin/payments/${paymentId}/approve`)
      .set(auth(finance1))
      .set('Idempotency-Key', idemKey)
      .send({
        receivedAmount: 800_000,
        checklist: { ...FULL_CHECKLIST, correctAmount: false },
        note: 'Thực nhận 800k trên sao kê',
      })
      .expect(200);

    expect(approved.body.payment.status).toBe('PARTIAL');
    expect(Number(approved.body.followUp.amount)).toBe(400_000);
    expect(approved.body.ledgerTransactionId).toBeTruthy();

    // Replay with same Idempotency-Key returns 200 without double-posting
    const replayed = await api()
      .post(`/api/v1/admin/payments/${paymentId}/approve`)
      .set(auth(finance1))
      .set('Idempotency-Key', idemKey)
      .send({
        receivedAmount: 800_000,
        checklist: { ...FULL_CHECKLIST, correctAmount: false },
        note: 'Thực nhận 800k trên sao kê',
      })
      .expect(200);
    expect(replayed.body.ledgerTransactionId).toBe(approved.body.ledgerTransactionId);

    // Second distinct approve attempt is rejected with 409 INVALID_PAYMENT_STATE
    const secondApprove = await api()
      .post(`/api/v1/admin/payments/${paymentId}/approve`)
      .set(auth(finance2))
      .send({
        receivedAmount: 800_000,
        checklist: { ...FULL_CHECKLIST, correctAmount: false },
      });
    expect(secondApprove.status).toBe(409);
    expect(secondApprove.body.code).toBe('INVALID_PAYMENT_STATE');

    // Strictly ONE ledger transaction was written!
    const ledgerCount = await prisma.ledgerTransaction.count({
      where: { refType: 'payment', refId: paymentId },
    });
    expect(ledgerCount).toBe(1);

    // Approved payment proofs are immutable (cannot submit more proofs or mutate in DB).
    const postApproveUpload = await api()
      .post(`/api/v1/payments/${paymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 800_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'ACB',
        transactionRef: `P512BR4-${randomUUID().slice(0, 10)}`,
      });
    expect(postApproveUpload.status).toBe(409);

    const proofRow = await prisma.paymentProof.findFirstOrThrow({ where: { paymentId } });
    await expect(
      prisma.$executeRaw`DELETE FROM payment_proofs WHERE id = ${proofRow.id}`,
    ).rejects.toThrow(/immutable/i);
  });

  it('enforces two-layer approval above threshold (distinct approvers) and updates order & campaign participation', async () => {
    // A. High-value order deposit (60,000,000 VND >= 50,000,000 threshold)
    const highOrder = await createOrder('DEPOSIT', 60_000_000, 120_000_000);
    const createdHigh = await api()
      .post(`/api/v1/orders/${highOrder.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);
    const highPaymentId = createdHigh.body.id as string;

    await api()
      .post(`/api/v1/payments/${highPaymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 60_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'VietinBank',
        transactionRef: `P512DUAL-${randomUUID().slice(0, 10)}`,
      })
      .expect(200);

    // Layer 1 approval by finance1 -> does NOT post ledger yet!
    const layer1 = await api()
      .post(`/api/v1/admin/payments/${highPaymentId}/approve`)
      .set(auth(finance1))
      .send({
        receivedAmount: 60_000_000,
        checklist: FULL_CHECKLIST,
        note: 'Lớp 1 đã đối chiếu sao kê',
      })
      .expect(200);

    expect(layer1.body.awaitingSecondApproval).toBe(true);
    expect(layer1.body.ledgerTransactionId).toBeNull();
    expect(layer1.body.payment.status).toBe('PROOF_SUBMITTED');
    expect(layer1.body.payment.approval).toMatchObject({
      requiresSecondApproval: true,
      approvalCount: 1,
      firstApprovedById: finance1.id,
      awaitingSecondApproval: true,
    });

    const ledgerAfterLayer1 = await prisma.ledgerTransaction.count({
      where: { refType: 'payment', refId: highPaymentId },
    });
    expect(ledgerAfterLayer1).toBe(0);

    // Queue filter awaitingSecondApproval=true surfaces this payment
    const awaitingQueue = await api()
      .get('/api/v1/admin/payments?awaitingSecondApproval=true')
      .set(auth(finance2))
      .expect(200);
    expect(awaitingQueue.body.items.some((item: { id: string }) => item.id === highPaymentId)).toBe(
      true,
    );

    // Buyer cannot slip in a new proof while Layer 1 is already locked
    const slipProof = await api()
      .post(`/api/v1/payments/${highPaymentId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount: 60_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'VietinBank',
        transactionRef: `P512SLIP-${randomUUID().slice(0, 10)}`,
      });
    expect(slipProof.status).toBe(409);
    expect(slipProof.body.code).toBe('PAYMENT_UNDER_REVIEW');

    // Same admin (finance1) CANNOT self-approve Layer 2!
    const selfLayer2 = await api()
      .post(`/api/v1/admin/payments/${highPaymentId}/approve`)
      .set(auth(finance1))
      .send({ receivedAmount: 60_000_000, checklist: FULL_CHECKLIST });
    expect(selfLayer2.status).toBe(409);
    expect(selfLayer2.body.code).toBe('PAYMENT_SECOND_APPROVER_REQUIRED');

    // Different amount on Layer 2 is blocked
    const mismatchAmount = await api()
      .post(`/api/v1/admin/payments/${highPaymentId}/approve`)
      .set(auth(finance2))
      .send({ receivedAmount: 59_000_000, checklist: { ...FULL_CHECKLIST, correctAmount: false } });
    expect(mismatchAmount.status).toBe(409);
    expect(mismatchAmount.body.code).toBe('APPROVAL_AMOUNT_MISMATCH');

    // Distinct admin (finance2) approves Layer 2 -> posts ledger ONCE!
    const layer2 = await api()
      .post(`/api/v1/admin/payments/${highPaymentId}/approve`)
      .set(auth(finance2))
      .send({
        receivedAmount: 60_000_000,
        checklist: FULL_CHECKLIST,
        note: 'Lớp 2 xác nhận khớp sao kê',
      })
      .expect(200);

    expect(layer2.body.awaitingSecondApproval).toBe(false);
    expect(layer2.body.payment.status).toBe('APPROVED');
    expect(layer2.body.payment.approval).toMatchObject({
      approvalCount: 2,
      firstApprovedById: finance1.id,
      secondApprovedById: finance2.id,
    });
    expect(layer2.body.ledgerTransactionId).toBeTruthy();

    const ledgerAfterLayer2 = await prisma.ledgerTransaction.count({
      where: { refType: 'payment', refId: highPaymentId },
    });
    expect(ledgerAfterLayer2).toBe(1);

    // Order can now transition DEPOSIT -> PRODUCTION
    await api()
      .post(`/api/v1/orders/${highOrder.id}/transition`)
      .set(auth(finance2))
      .send({ to: 'PRODUCTION' })
      .expect(200);

    const auditActions = await prisma.auditLog.findMany({
      where: { entityType: 'payment', entityId: highPaymentId },
      select: { action: true },
    });
    expect(auditActions.map((a) => a.action)).toEqual(
      expect.arrayContaining(['payment.approved_layer1', 'payment.approved']),
    );

    // B. Campaign participation payment approved directly from finance queue -> activates Participation!
    const campaign = await api()
      .post('/api/v1/admin/campaigns')
      .set(auth(finance1))
      .send({
        name: `${CAMPAIGN_PREFIX}${Date.now()}`,
        capacity: 10,
        deadline: '2027-06-01T00:00:00.000Z',
        costPrice: 500_000,
        retailPrice: 650_000,
        logisticsCost: 0,
        storageCost: 0,
        otherCost: 0,
        participantShareRate: 0.2,
        retailerShareRate: 0.1,
        cvcFeeRate: 0.1,
        lines: [{ productId, plannedQty: 10 }],
      })
      .expect(201);

    await api()
      .post(`/api/v1/admin/campaigns/${campaign.body.id}/publish`)
      .set(auth(finance1))
      .expect(200);

    const joined = await api()
      .post(`/api/v1/campaigns/${campaign.body.id}/participations`)
      .set(auth(participantUser))
      .set('Idempotency-Key', randomUUID())
      .send({ amount: 1_000_000 })
      .expect(201);
    const participationId = joined.body.participationId as string;

    await api()
      .post(`/api/v1/participations/${participationId}/sign`)
      .set(auth(participantUser))
      .set('Idempotency-Key', randomUUID())
      .send({ method: 'MANUAL' })
      .expect(200);

    const payReq = await api()
      .post(`/api/v1/participations/${participationId}/pay`)
      .set(auth(participantUser))
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(200);
    const partPaymentId = payReq.body.payment.id as string;

    await api()
      .post(`/api/v1/participations/${participationId}/proof`)
      .set(auth(participantUser))
      .set('Idempotency-Key', randomUUID())
      .send({
        fileObjectId: await makeProofFile(participantUser.id),
        amount: 1_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'VPBank',
        transactionRef: `P512PAR-${randomUUID().slice(0, 10)}`,
      })
      .expect(200);

    const approvedPart = await api()
      .post(`/api/v1/admin/payments/${partPaymentId}/approve`)
      .set(auth(finance1))
      .send({ receivedAmount: 1_000_000, checklist: FULL_CHECKLIST })
      .expect(200);

    expect(approvedPart.body.participationStatus).toBe('ACTIVE');
    const partRow = await prisma.participation.findUniqueOrThrow({
      where: { id: participationId },
    });
    expect(partRow.status).toBe('ACTIVE');
    expect(Number(partRow.amountPaid)).toBe(1_000_000);
    expect(depositAccountId).toBeTruthy();
    expect(purchaseAccountId).toBeTruthy();
  });
});
