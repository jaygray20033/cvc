import { randomUUID } from 'node:crypto';

import { orderStageIndex } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { type OrderStatus, Prisma } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { ConservationService } from '../common/ledger/conservation.service';
import { encryptAesGcm } from '../common/utils/encryption';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReconciliationService } from './reconciliation.service';

// P5.15 & P5.16 integration — Bank statement reconciliation alerts & all 8 special cases:
// - P5.15: daily statement upload reminder, red alert for approved proofs with no bank money
//   received after N days (suspected fake proof), and daily discrepancy summary report.
// - P5.16:
//   (1) Fake / edited proof (pre-approval reject with FAKE_OR_EDITED_PROOF + post-approval reverse)
//   (2) Underpayment (PARTIAL + follow-up) & Overpayment (MISMATCH -> refund-excess)
//   (3) Wrong transfer reference (WRONG_REFERENCE -> manual assign)
//   (4) Third-party sender account (senderName mismatch vs KYC profile -> flagged + request-more/reject)
//   (5) Late proof submission (EXPIRED -> admin reopen-expired -> submit proof -> approve)
//   (6) Duplicate submission (sha256 / transactionRef blocked) & duplicate bank transfer (DUPLICATE -> resolve-duplicate)
//   (7) Mistaken approval (reversing ledger entry + mandatory user notification via both direct & reconciliation reverse)
//   (8) Manual customer refund (P5.13 Payout -> approve -> mark-paid -> customer views proof & confirms)
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p5156-test-';
const ORDER_PREFIX = 'CVC-ORD-P5156-';
const STATEMENT_PREFIX = 'p5156-stmt-';

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let filesService: FilesService;
let reconciliationService: ReconciliationService;
let conservationService: ConservationService;
let encryptionKey: string;

let buyer: TestUser;
let finance1: TestUser;
let finance2: TestUser;
let supplierUser: TestUser;
let supplierId: string;
let buyerBankId: string;

function makeEmail(): string {
  return `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
}

async function createUser(roles: string[], verifiedName?: string): Promise<TestUser> {
  const email = makeEmail();
  const user = await prisma.user.create({
    data: { email, passwordHash: 'x', emailVerifiedAt: new Date(), status: 'ACTIVE' },
  });
  await prisma.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, role })) });
  if (verifiedName) {
    await prisma.profile.create({
      data: { userId: user.id, displayName: verifiedName, representativeName: verifiedName },
    });
    await prisma.kycSubmission.create({
      data: { userId: user.id, status: 'APPROVED', reviewedAt: new Date() },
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
    await tx.$executeRaw`SET @cvc_proof_unlocked = 1`;
    const result = await fn(tx);
    await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
    await tx.$executeRaw`SET @cvc_proof_unlocked = NULL`;
    return result;
  });
}

async function makePngBuffer(seed: number): Promise<Buffer> {
  const width = 500;
  const height = 500;
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i += 3) {
    const px = i / 3;
    const x = px % width;
    const y = Math.floor(px / width);
    const val = (x + y + seed) % 22 < 6 ? 18 : 238;
    raw[i] = val;
    raw[i + 1] = (val + seed) % 256;
    raw[i + 2] = val;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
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

  const suppliers = await prisma.supplier.findMany({
    where: { name: { startsWith: 'P5156 Supplier ' } },
    select: { id: true },
  });
  const supplierIds = suppliers.map((s) => s.id);

  const imports = await prisma.bankStatementImport.findMany({
    where: {
      OR: [{ fileName: { startsWith: STATEMENT_PREFIX } }, { importedById: { in: userIds } }],
    },
    select: { id: true },
  });
  const importIds = imports.map((i) => i.id);

  const runs = await prisma.reconciliationRun.findMany({
    where: { OR: [{ importId: { in: importIds } }, { ranById: { in: userIds } }] },
    select: { id: true },
  });
  const runIds = runs.map((r) => r.id);

  const items = await prisma.reconciliationItem.findMany({
    where: { runId: { in: runIds } },
    select: { id: true },
  });
  const itemIds = items.map((it) => it.id);

  const payments = await prisma.payment.findMany({
    where: {
      OR: [{ userId: { in: userIds } }, { purposeId: { in: orderIds } }],
    },
    select: { id: true },
  });
  const paymentIds = payments.map((p) => p.id);

  const payouts = await prisma.payout.findMany({
    where: { payeeId: { in: [...userIds, ...supplierIds] } },
    select: { id: true },
  });
  const payoutIds = payouts.map((po) => po.id);

  const originals = await prisma.ledgerTransaction.findMany({
    where: {
      OR: [
        { refType: 'payment', refId: { in: paymentIds } },
        { refType: 'payout', refId: { in: payoutIds } },
        { refType: 'reconciliation_excess', refId: { in: itemIds } },
        { refType: 'reconciliation_duplicate', refId: { in: itemIds } },
      ],
    },
    select: { id: true },
  });
  const originalIds = originals.map((o) => o.id);
  const allLedgerTxs = await prisma.ledgerTransaction.findMany({
    where: {
      OR: [{ id: { in: originalIds } }, { refType: 'reversal', refId: { in: originalIds } }],
    },
    select: { id: true },
  });
  const ledgerTxIds = allLedgerTxs.map((t) => t.id);

  await withUnlock(async (tx) => {
    if (ledgerTxIds.length > 0) {
      await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: ledgerTxIds } } });
      await tx.ledgerTransaction.deleteMany({ where: { id: { in: ledgerTxIds } } });
    }
    if (paymentIds.length > 0) {
      await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.paymentProofRef.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
    }
    if (payoutIds.length > 0) {
      await tx.payoutProof.deleteMany({ where: { payoutId: { in: payoutIds } } });
    }
  });

  if (itemIds.length > 0) {
    await prisma.reconciliationItem.deleteMany({ where: { id: { in: itemIds } } });
  }
  if (runIds.length > 0) {
    await prisma.reconciliationRun.deleteMany({ where: { id: { in: runIds } } });
  }
  if (importIds.length > 0) {
    await prisma.bankStatementLine.deleteMany({ where: { importId: { in: importIds } } });
    await prisma.bankStatementImport.deleteMany({ where: { id: { in: importIds } } });
  }
  if (paymentIds.length > 0) {
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  }
  if (payoutIds.length > 0) {
    await prisma.payout.deleteMany({ where: { id: { in: payoutIds } } });
  }
  if (orderIds.length > 0) {
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }

  await prisma.receivingAccount.deleteMany({
    where: { accountNoHash: { startsWith: 'p5156-rcv-' } },
  });

  if (supplierIds.length > 0) {
    await prisma.supplierAccount.deleteMany({ where: { supplierId: { in: supplierIds } } });
    await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });
  }

  if (userIds.length > 0) {
    await prisma.bankAccount.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.ledgerAccount.deleteMany({
      where: { code: { in: userIds.map((id) => `CUS-${id}`) } },
    });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.fileObject.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

describeDb('Bank statement reconciliation alerts (P5.15) & special cases (P5.16)', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    filesService = app.get(FilesService);
    reconciliationService = app.get(ReconciliationService);
    conservationService = app.get(ConservationService);
    encryptionKey = app.get(ConfigService).get<string>('encryption.key', '');

    await cleanup();
    await prisma.moneyConservationRun.deleteMany({});

    buyer = await createUser(['buyer'], 'Nguyễn Văn Chính Chủ');
    finance1 = await createUser(['admin', 'admin_finance']);
    finance2 = await createUser(['admin', 'admin_finance']);
    supplierUser = await createUser(['supplier']);

    await prisma.wallet.create({ data: { userId: buyer.id } });

    const supplier = await prisma.supplier.create({
      data: {
        name: `P5156 Supplier ${Date.now()}`,
        contactName: 'NCC Đối Soát',
        status: 'ACTIVE',
      },
    });
    supplierId = supplier.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true },
    });

    const bank = await prisma.bankAccount.create({
      data: {
        userId: buyer.id,
        bankName: 'Techcombank',
        holderName: 'NGUYEN VAN CHINH CHU',
        accountNoEnc: encryptAesGcm('1908889999', encryptionKey),
        accountNoLast4: '9999',
        accountNoHash: `p5156-bank-${randomUUID()}`,
      },
    });
    buyerBankId = bank.id;

    await prisma.receivingAccount.updateMany({
      where: { purpose: 'DEPOSIT', isDefault: true },
      data: { isDefault: false },
    });
    await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        purpose: 'DEPOSIT',
        accountNoEnc: encryptAesGcm('1015156156', encryptionKey),
        accountNoLast4: '6156',
        accountNoHash: `p5156-rcv-${randomUUID()}`,
        holderName: 'CONG TY CVC VIET NAM',
        isActive: true,
        isDefault: true,
      },
    });
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function createOrder(
    status: OrderStatus = 'DEPOSIT',
    depositAmount = 2_000_000,
    totalAmount = 5_000_000,
  ) {
    return prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}${Date.now().toString(36).toUpperCase()}${Math.floor(
          Math.random() * 1000,
        )}`,
        buyerId: buyer.id,
        supplierId,
        status,
        stageIndex: orderStageIndex(status as 'DEPOSIT'),
        totalAmount,
        depositAmount,
        currency: 'VND',
      },
    });
  }

  async function uploadProof(
    uploader: TestUser,
    purpose: 'payment_proof' | 'payout_proof',
    seed: number,
  ): Promise<string> {
    const buffer = await makePngBuffer(seed);
    const presign = await api()
      .post('/api/v1/files/presign')
      .set(auth(uploader))
      .send({ purpose, mime: 'image/png', sizeBytes: buffer.length })
      .expect(200);

    const putRes = await fetch(presign.body.uploadUrl as string, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: new Uint8Array(buffer),
    });
    expect(putRes.ok).toBe(true);

    const fileId = presign.body.fileId as string;
    await api().post(`/api/v1/files/${fileId}/confirm`).set(auth(uploader)).expect(200);
    await filesService.postProcessById(fileId);
    return fileId;
  }

  it('handles pre-approval special cases: fake proof, third-party sender, late submission & underpayment (P5.16)', async () => {
    // --- Case 1A: Fake/edited proof rejected before approval ---
    const order1 = await createOrder('DEPOSIT', 1_500_000, 4_000_000);
    const pay1Res = await api()
      .post(`/api/v1/orders/${order1.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);
    const pay1Id = pay1Res.body.id as string;

    const fakeImgId = await uploadProof(buyer, 'payment_proof', 31);
    const fakeRef = `FT-P516-FAKE-${randomUUID().slice(0, 8)}`;
    await api()
      .post(`/api/v1/payments/${pay1Id}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [fakeImgId],
        amount: 1_500_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'MB Bank',
        transactionRef: fakeRef,
      })
      .expect(200);

    const rejectedFake = await api()
      .post(`/api/v1/admin/payments/${pay1Id}/reject`)
      .set(auth(finance1))
      .send({
        exceptionCode: 'FAKE_OR_EDITED_PROOF',
        reason: 'Font chữ biên lai bị cắt ghép, không có giao dịch trên sao kê VCB',
      })
      .expect(200);
    expect(rejectedFake.body.status).toBe('REJECTED');
    expect(rejectedFake.body.exceptionCode).toBe('FAKE_OR_EDITED_PROOF');

    // --- Case 6A: Duplicate proof image & duplicate transactionRef blocked ---
    const orderDupCheck = await createOrder('DEPOSIT', 1_200_000, 3_000_000);
    const payDupCheck = await api()
      .post(`/api/v1/orders/${orderDupCheck.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);

    const dupImgAttempt = await api()
      .post(`/api/v1/payments/${payDupCheck.body.id}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [fakeImgId],
        amount: 1_200_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'MB Bank',
        transactionRef: `FT-UNIQUE-${randomUUID().slice(0, 6)}`,
      });
    expect(dupImgAttempt.status).toBe(409);
    expect(dupImgAttempt.body.code).toBe('DUPLICATE_PROOF_IMAGE');

    const freshImgForRefDup = await uploadProof(buyer, 'payment_proof', 32);
    const dupRefAttempt = await api()
      .post(`/api/v1/payments/${payDupCheck.body.id}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [freshImgForRefDup],
        amount: 1_200_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'MB Bank',
        transactionRef: fakeRef,
      });
    expect(dupRefAttempt.status).toBe(409);
    expect(dupRefAttempt.body.code).toBe('DUPLICATE_TRANSACTION_REF');

    // --- Case 4: Third-party sender account detected in admin review workbench ---
    const thirdPartyImg = await uploadProof(buyer, 'payment_proof', 33);
    await api()
      .post(`/api/v1/payments/${payDupCheck.body.id}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [thirdPartyImg],
        amount: 1_200_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'ACB',
        senderName: 'Trần Văn Người Lạ',
        transactionRef: `FT-3RDPARTY-${randomUUID().slice(0, 8)}`,
      })
      .expect(200);

    const adminDetail3rd = await api()
      .get(`/api/v1/admin/payments/${payDupCheck.body.id}`)
      .set(auth(finance1))
      .expect(200);
    expect(adminDetail3rd.body.autoVerification.senderName).toBe('Trần Văn Người Lạ');
    expect(adminDetail3rd.body.autoVerification.senderMatchesPayerProfile).toBe(false);
    expect(adminDetail3rd.body.autoVerification.thirdPartySender).toBe(true);

    const reqMore = await api()
      .post(`/api/v1/admin/payments/${payDupCheck.body.id}/request-more`)
      .set(auth(finance1))
      .send({
        reason: 'Tài khoản chuyển mang tên người thứ ba; vui lòng bổ sung xác nhận ủy quyền',
      })
      .expect(200);
    expect(reqMore.body.status).toBe('AWAITING_PROOF');

    // --- Case 5: Late proof submission on EXPIRED payment -> reopen-expired -> approve ---
    const orderLate = await createOrder('DEPOSIT', 1_800_000, 4_500_000);
    const payLateRes = await api()
      .post(`/api/v1/orders/${orderLate.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' })
      .expect(201);
    const payLateId = payLateRes.body.id as string;

    await prisma.payment.update({
      where: { id: payLateId },
      data: {
        status: 'EXPIRED',
        dueAt: new Date(Date.now() - 3_600_000),
        expiredAt: new Date(Date.now() - 1_800_000),
      },
    });

    const lateImg = await uploadProof(buyer, 'payment_proof', 34);
    const blockedLate = await api()
      .post(`/api/v1/payments/${payLateId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [lateImg],
        amount: 1_800_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        senderName: 'NGUYEN VAN CHINH CHU',
        transactionRef: `FT-LATE-${randomUUID().slice(0, 8)}`,
      });
    expect(blockedLate.status).toBe(409);
    expect(blockedLate.body.code).toBe('PAYMENT_EXPIRED');

    const reopened = await api()
      .post(`/api/v1/admin/payments/${payLateId}/reopen-expired`)
      .set(auth(finance1))
      .send({
        reason: 'Tiền 1.800.000đ đã về sao kê VCB, mở lại cho khách nộp biên lai',
        extendHours: 24,
      })
      .expect(200);
    expect(reopened.body.status).toBe('AWAITING_PROOF');
    expect(reopened.body.exceptionCode).toBe('LATE_REOPENED');
    expect(
      await prisma.notification.count({
        where: { userId: buyer.id, event: 'payment.reopened_for_late_proof' },
      }),
    ).toBeGreaterThan(0);

    await api()
      .post(`/api/v1/payments/${payLateId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [lateImg],
        amount: 1_800_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        senderName: 'NGUYEN VAN CHINH CHU',
        transactionRef: `FT-LATE-${randomUUID().slice(0, 8)}`,
      })
      .expect(200);

    // --- Case 2A: Approve as underpayment (1,000,000 received out of 1,800,000) -> PARTIAL + followUp ---
    const partialApproved = await api()
      .post(`/api/v1/admin/payments/${payLateId}/approve`)
      .set(auth(finance1))
      .send({
        receivedAmount: 1_000_000,
        checklist: {
          correctReceivingAccount: true,
          correctAmount: false,
          correctReference: true,
          validTransferTime: true,
          uniqueProofImage: true,
          settledInBankStatement: true,
        },
      })
      .expect(200);
    expect(partialApproved.body.payment.status).toBe('PARTIAL');
    expect(partialApproved.body.followUp).toBeTruthy();
    expect(Number(partialApproved.body.followUp.requestedAmount)).toBe(800_000);
  }, 60_000);

  it('detects suspected fake proofs (> N days without bank line), reminds upload, and resolves all post-approval special cases (P5.15 & P5.16)', async () => {
    const now = new Date();
    const threeDaysAgo = new Date(now.getTime() - 3 * 86_400_000);

    // Helper: create an order payment, submit proof, and approve so ledger + wallet are real
    async function createApprovedOrderPayment(amount: number, seed: number, confirmedAt?: Date) {
      const order = await createOrder('DEPOSIT', amount, amount * 2);
      const created = await api()
        .post(`/api/v1/orders/${order.id}/payments`)
        .set(auth(buyer))
        .send({ kind: 'DEPOSIT' })
        .expect(201);
      const paymentId = created.body.id as string;
      const imgId = await uploadProof(buyer, 'payment_proof', seed);
      await api()
        .post(`/api/v1/payments/${paymentId}/proofs`)
        .set(auth(buyer))
        .send({
          fileObjectIds: [imgId],
          amount,
          transferredAt: (confirmedAt ?? now).toISOString(),
          senderBank: 'Techcombank',
          senderName: 'NGUYEN VAN CHINH CHU',
          transactionRef: `FT-APP-${seed}-${randomUUID().slice(0, 8)}`,
        })
        .expect(200);
      await api()
        .post(`/api/v1/admin/payments/${paymentId}/approve`)
        .set(auth(finance1))
        .send({ receivedAmount: amount })
        .expect(200);
      if (confirmedAt) {
        await prisma.payment.update({
          where: { id: paymentId },
          data: { confirmedAt, receivedAt: confirmedAt },
        });
      }
      return prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    }

    // 1. P5.15: statement upload reminder triggers when we pass a future clock > 24h after latest import
    const futureClock = new Date(Date.now() + 48 * 3_600_000);
    const uploadRem = await reconciliationService.remindStatementUpload(futureClock);
    expect(uploadRem.isStale).toBe(true);
    expect(uploadRem.reminded).toBeGreaterThan(0);
    expect(
      await prisma.notification.count({
        where: { userId: finance1.id, event: 'reconciliation.statement_upload_reminder' },
      }),
    ).toBeGreaterThan(0);

    // 2. Seed post-approval scenarios:
    // - payFakeSuspect: approved 3 days ago, NO bank line -> suspected fake proof (P5.15 + Case 1B/7A direct reverse)
    // - payOverpaid: approved 2,000,000, bank line has 2,400,000 -> MISMATCH -> refund-excess (Case 2B)
    // - payDuplicate: approved 1,500,000, TWO bank lines of 1,500,000 -> DUPLICATE -> resolve-duplicate (Case 6B)
    // - payWrongRefTarget & payWrongRefCited: bank line cites payWrongRefCited (2,200,000) with amount 1,700,000 (= payWrongRefTarget) -> WRONG_REFERENCE -> assign (Case 3)
    // - payReconReverse: approved 1,300,000, bank line missing -> reversed via reconciliation (Case 7B)
    const payFakeSuspect = await createApprovedOrderPayment(2_500_000, 41, threeDaysAgo);
    const payOverpaid = await createApprovedOrderPayment(2_000_000, 42, now);
    const payDuplicate = await createApprovedOrderPayment(1_500_000, 43, now);
    const payWrongRefTarget = await createApprovedOrderPayment(1_700_000, 44, now);
    const payWrongRefCited = await createApprovedOrderPayment(2_200_000, 45, now);
    const payReconReverse = await createApprovedOrderPayment(1_300_000, 46, now);

    // Import statement covering 3DaysAgo..today
    const dOld = threeDaysAgo.toISOString().slice(0, 10);
    const dNow = now.toISOString().slice(0, 10);
    const csvRows = [
      [dOld, 'CK khop tham chieu cu', payWrongRefCited.referenceCode, '2200000'],
      [dNow, 'CK chuyen thua 400k', payOverpaid.referenceCode, '2400000'],
      [dNow, 'CK lan 1 hop le', payDuplicate.referenceCode, '1500000'],
      [dNow, 'CK lan 2 bi trung', payDuplicate.referenceCode, '1500000'],
      [dNow, 'CK ghi nham ma don truoc', payWrongRefCited.referenceCode, '1700000'],
    ];
    const csvContent = [
      'Ngày,Diễn giải,Mã tham chiếu,Số tiền',
      ...csvRows.map((r) => r.join(',')),
    ].join('\r\n');

    const impRes = await api()
      .post('/api/v1/admin/bank-statements')
      .set(auth(finance1))
      .send({ fileName: `${STATEMENT_PREFIX}${randomUUID()}.csv`, content: csvContent })
      .expect(201);

    const runRes = await api()
      .post('/api/v1/admin/reconciliation/runs')
      .set(auth(finance1))
      .send({ importId: impRes.body.id })
      .expect(201);

    const runItems = runRes.body.items as Array<{
      id: string;
      kind: string;
      refType: string;
      refId: string;
      detail: Record<string, unknown>;
    }>;

    // P5.15 verification: payFakeSuspect flagged as suspectedFakeProof in run item + alerts endpoint + notification
    const fakeMissingItem = runItems.find(
      (it) => it.kind === 'MISSING' && it.refId === payFakeSuspect.id,
    );
    expect(fakeMissingItem).toBeDefined();
    expect(fakeMissingItem?.detail.suspectedFakeProof).toBe(true);
    expect(fakeMissingItem?.detail.alertCode).toBe('SUSPECTED_FAKE_PROOF');
    expect(fakeMissingItem?.detail.severity).toBe('CRITICAL');

    const alertsRes = await api()
      .get('/api/v1/admin/reconciliation/alerts')
      .set(auth(finance1))
      .expect(200);
    expect(alertsRes.body.suspectedFakeProofs.severity).toBe('CRITICAL');
    expect(alertsRes.body.suspectedFakeProofs.highlightColor).toBe('red');
    expect(
      (alertsRes.body.suspectedFakeProofs.items as Array<{ paymentId: string }>).some(
        (p) => p.paymentId === payFakeSuspect.id,
      ),
    ).toBe(true);
    expect(
      await prisma.notification.count({
        where: { userId: finance1.id, event: 'reconciliation.fake_proof_alert' },
      }),
    ).toBeGreaterThan(0);

    // P5.15 daily discrepancy report
    const reportResult = await reconciliationService.sendDailyDiscrepancyReport();
    expect(reportResult.sent).toBeGreaterThan(0);
    expect(reportResult.openItems).toBeGreaterThan(0);
    expect(reportResult.suspectedFakeCount).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.notification.count({
        where: { userId: finance1.id, event: 'reconciliation.daily_discrepancy_report' },
      }),
    ).toBeGreaterThan(0);

    // --- Case 1B / 7A: Direct reversal on payFakeSuspect via POST /admin/payments/:id/reverse ---
    const directRev = await api()
      .post(`/api/v1/admin/payments/${payFakeSuspect.id}/reverse`)
      .set(auth(finance2))
      .send({
        reason: 'Quá 3 ngày không có tiền về sao kê VCB — xác nhận biên lai giả, đảo bút toán',
      })
      .expect(200);
    expect(directRev.body.payment.status).toBe('REJECTED');
    expect(directRev.body.payment.exceptionCode).toBe('APPROVAL_REVERSED');
    expect(directRev.body.payment.reversal.reversalLedgerTxId).toBe(
      directRev.body.reversalTransactionId,
    );
    expect(
      await prisma.notification.count({
        where: { userId: buyer.id, event: 'payment.approval_reversed' },
      }),
    ).toBeGreaterThan(0);

    // --- Case 2B: Overpayment resolved via refund-excess (credits 400,000 to wallet) ---
    const overpaidItem = runItems.find(
      (it) => it.kind === 'MISMATCH' && it.refId === payOverpaid.id,
    );
    expect(overpaidItem).toBeDefined();
    await api()
      .post(`/api/v1/admin/reconciliation/items/${overpaidItem?.id}/refund-excess`)
      .set(auth(finance1))
      .send({ reason: 'Hoàn 400k chuyển thừa vào ví khách' })
      .expect(200);

    // --- Case 6B: Duplicate bank transfer resolved via resolve-duplicate (credits 1,500,000 to wallet) ---
    const dupItem = runItems.find((it) => it.kind === 'DUPLICATE' && it.refId === payDuplicate.id);
    expect(dupItem).toBeDefined();
    const walletBeforeDup = await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } });
    const resolvedDup = await api()
      .post(`/api/v1/admin/reconciliation/items/${dupItem?.id}/resolve-duplicate`)
      .set(auth(finance1))
      .send({ reason: 'Khách chuyển trùng lần 2 cùng nội dung' })
      .expect(200);
    expect(resolvedDup.body.status).toBe('RESOLVED');
    const walletAfterDup = await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } });
    expect(Number(walletAfterDup.balance) - Number(walletBeforeDup.balance)).toBe(1_500_000);
    expect(
      await prisma.notification.count({
        where: { userId: buyer.id, event: 'payment.duplicate_credited' },
      }),
    ).toBeGreaterThan(0);

    // --- Case 3: Wrong transfer reference manually assigned to payWrongRefTarget ---
    const wrongRefItem = runItems.find((it) => it.kind === 'WRONG_REFERENCE');
    expect(wrongRefItem).toBeDefined();
    const assigned = await api()
      .post(`/api/v1/admin/reconciliation/items/${wrongRefItem?.id}/assign`)
      .set(auth(finance1))
      .send({
        bankLineId: wrongRefItem?.detail.bankLineId,
        targetType: 'payment',
        targetId: payWrongRefTarget.id,
        note: 'Khách ghi nhầm mã tham chiếu đơn cũ, khớp đúng 1.700.000đ',
      })
      .expect(200);
    expect(assigned.body.status).toBe('RESOLVED');

    // --- Case 7B: Mistaken approval reversed from reconciliation item + mandatory user notification ---
    const reconRevItem = runItems.find(
      (it) => it.kind === 'MISSING' && it.refId === payReconReverse.id,
    );
    expect(reconRevItem).toBeDefined();
    const revNotifBefore = await prisma.notification.count({
      where: { userId: buyer.id, event: 'payment.approval_reversed' },
    });
    const reconReversed = await api()
      .post(`/api/v1/admin/reconciliation/items/${reconRevItem?.id}/reverse`)
      .set(auth(finance2))
      .send({ reason: 'Duyệt nhầm đơn chưa nhận tiền' })
      .expect(200);
    expect(reconReversed.body.status).toBe('RESOLVED');
    const revNotifAfter = await prisma.notification.count({
      where: { userId: buyer.id, event: 'payment.approval_reversed' },
    });
    expect(revNotifAfter).toBeGreaterThan(revNotifBefore);

    // --- Case 8: Manual customer refund payout (P5.13 -> P5.16) ---
    const refundPayout = await api()
      .post('/api/v1/admin/payouts')
      .set(auth(finance1))
      .send({
        payeeType: 'buyer',
        payeeId: buyer.id,
        bankAccountId: buyerBankId,
        amount: 400_000,
        purposeType: 'other',
        purposeId: payOverpaid.id,
        reason: 'Hoàn trả phần tiền chuyển thừa 400.000đ về tài khoản ngân hàng của khách',
        note: 'Hoàn trả phần tiền chuyển thừa về tài khoản ngân hàng của khách',
      })
      .expect(201);
    const refundPayoutId = refundPayout.body.id as string;

    await api()
      .post(`/api/v1/admin/payouts/${refundPayoutId}/approve`)
      .set(auth(finance2))
      .send({ note: 'Duyệt chi hoàn thừa 400k' })
      .expect(200);

    const payoutProofFileId = await uploadProof(finance2, 'payout_proof', 49);
    await api()
      .post(`/api/v1/admin/payouts/${refundPayoutId}/mark-paid`)
      .set(auth(finance2))
      .send({
        fileObjectId: payoutProofFileId,
        transactionRef: `VCB-REFUND-${randomUUID().slice(0, 8)}`,
        note: 'Đã chuyển khoản hoàn 400k',
      })
      .expect(200);

    const myPayout = await api()
      .get(`/api/v1/me/payouts/${refundPayoutId}`)
      .set(auth(buyer))
      .expect(200);
    expect(myPayout.body.proofs).toHaveLength(1);

    const confirmedRefund = await api()
      .post(`/api/v1/me/payouts/${refundPayoutId}/confirm-received`)
      .set(auth(buyer))
      .send({ note: 'Đã nhận đủ 400k hoàn lại' })
      .expect(200);
    expect(confirmedRefund.body.confirmedAt).toBeTruthy();

    // Final invariant check: MoneyConservationRun is 100% OK across all reversals, credits & refunds!
    const conservation = await conservationService.run({ source: 'p516-final-check' });
    expect(conservation.status).toBe('OK');
  }, 120_000);
});
