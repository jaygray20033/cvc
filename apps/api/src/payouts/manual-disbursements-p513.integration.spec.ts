import { randomBytes, randomUUID } from 'node:crypto';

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
import { WalletService } from '../wallet/wallet.service';
import { WithdrawalsService } from '../withdrawals/withdrawals.service';
import { PayoutsService } from './payouts.service';

// P5.13 integration — Unified manual disbursements (supplier payouts, customer refunds,
// campaign return payouts, wallet withdrawals):
// verified bank holder matching, reference anti-duplicate locks, 1/2-layer approval,
// external transfer proof upload + single balanced ledger entry, payee proof viewing/downloading
// (anti-IDOR), payee confirmation + auto-confirm cron, and overdue disbursement SLA reminders.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p513-test-';
const ORDER_PREFIX = 'CVC-ORD-P513-';
const HOLDER_PREFIX = 'CVC P513 ';
const FILE_PREFIX = 'p513-test/';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let payoutsService: PayoutsService;
let withdrawalsService: WithdrawalsService;
let walletService: WalletService;
let conservationService: ConservationService;
let filesService: FilesService;
let encryptionKey: string;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let verifiedBuyer: TestUser;
let unverifiedBuyer: TestUser;
let outsiderBuyer: TestUser;
let participantUser: TestUser;
let supplierUser: TestUser;
let finance1: TestUser;
let finance2: TestUser;
let supplierId: string;
let supplierBankId: string;
let buyerValidBankId: string;
let buyerWrongNameBankId: string;
let participantBankId: string;
let depositAccountId: string;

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

async function makePngBuffer(seed: number): Promise<Buffer> {
  const width = 500;
  const height = 500;
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i += 3) {
    const px = i / 3;
    const x = px % width;
    const y = Math.floor(px / width);
    const val = (x + y + seed) % 24 < 6 ? 20 : 240;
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
    where: { name: { startsWith: 'P513 Supplier ' } },
    select: { id: true },
  });
  const supplierIds = suppliers.map((s) => s.id);

  const returnReqs = await prisma.returnRequest.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const returnIds = returnReqs.map((r) => r.id);

  const payouts = await prisma.payout.findMany({
    where: {
      OR: [
        { payeeId: { in: [...userIds, ...supplierIds] } },
        { purposeId: { in: [...orderIds, ...returnIds] } },
      ],
    },
    select: { id: true },
  });
  const payoutIds = payouts.map((p) => p.id);

  const payments = await prisma.payment.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const paymentIds = payments.map((p) => p.id);

  const wallets = await prisma.wallet.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const walletIds = wallets.map((w) => w.id);
  const withdrawals = await prisma.withdrawal.findMany({
    where: { walletId: { in: walletIds } },
    select: { id: true },
  });
  const withdrawalIds = withdrawals.map((w) => w.id);

  const ledger = await prisma.ledgerTransaction.findMany({
    where: {
      OR: [
        { refType: 'payout', refId: { in: payoutIds } },
        { refType: 'payment', refId: { in: paymentIds } },
        { refType: 'withdrawal', refId: { in: withdrawalIds } },
        { refType: 'participation_return', refId: { in: returnIds } },
        { createdById: { in: userIds } },
      ],
    },
    select: { id: true },
  });
  const txIds = ledger.map((l) => l.id);

  await withUnlock(async (tx) => {
    await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: txIds } } });
    await tx.ledgerTransaction.deleteMany({ where: { id: { in: txIds } } });
    await tx.payoutProof.deleteMany({ where: { payoutId: { in: payoutIds } } });
    await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
  });

  await prisma.returnRequestLine.deleteMany({ where: { returnRequestId: { in: returnIds } } });
  await prisma.returnRequest.deleteMany({ where: { id: { in: returnIds } } });
  await prisma.withdrawal.deleteMany({ where: { id: { in: withdrawalIds } } });
  await prisma.payout.deleteMany({ where: { id: { in: payoutIds } } });
  await prisma.paymentProofRef.deleteMany({ where: { paymentId: { in: paymentIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  await prisma.orderEvent.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });

  const campaigns = await prisma.campaign.findMany({
    where: { name: { startsWith: 'P513 Return Lot ' } },
    select: { id: true },
  });
  const campaignIds = campaigns.map((c) => c.id);
  if (campaignIds.length > 0) {
    const lots = await prisma.inventoryLot.findMany({
      where: { campaignId: { in: campaignIds } },
      select: { id: true },
    });
    await prisma.inventoryBalance.deleteMany({
      where: { lotId: { in: lots.map((l) => l.id) } },
    });
    await prisma.inventoryMovement.deleteMany({
      where: { lotId: { in: lots.map((l) => l.id) } },
    });
    await prisma.inventoryLot.deleteMany({ where: { id: { in: lots.map((l) => l.id) } } });
    await prisma.participation.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaignLine.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
  }
  await prisma.store.deleteMany({ where: { code: { startsWith: 'P513-STR-' } } });
  await prisma.product.deleteMany({ where: { sku: { startsWith: 'P513-SKU-' } } });
  await prisma.category.deleteMany({ where: { slug: { startsWith: 'p513-cat-' } } });

  await prisma.fileObject.deleteMany({
    where: { OR: [{ s3Key: { startsWith: FILE_PREFIX } }, { ownerId: { in: userIds } }] },
  });
  await prisma.receivingAccount.deleteMany({
    where: { holderName: { startsWith: HOLDER_PREFIX } },
  });
  await prisma.bankAccount.deleteMany({ where: { accountNoHash: { startsWith: 'p513-' } } });
  await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });

  if (userIds.length > 0) {
    await prisma.ledgerAccount.deleteMany({
      where: {
        code: {
          in: [...userIds.map((id) => `CUS-${id}`), ...supplierIds.map((id) => `SUP-${id}`)],
        },
      },
    });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

describeDb(
  'Unified manual disbursements — supplier, customer refund, return & withdrawal (P5.13)',
  () => {
    jest.setTimeout(30_000);

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = moduleRef.createNestApplication();
      app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
      await app.init();

      prisma = app.get(PrismaService);
      tokens = app.get(TokenService);
      payoutsService = app.get(PayoutsService);
      withdrawalsService = app.get(WithdrawalsService);
      walletService = app.get(WalletService);
      conservationService = app.get(ConservationService);
      filesService = app.get(FilesService);
      encryptionKey = app.get(ConfigService).get<string>('encryption.key', '');

      await cleanup();
      await prisma.moneyConservationRun.deleteMany({});

      verifiedBuyer = await createUser(['buyer'], 'Nguyễn Thị Mai');
      unverifiedBuyer = await createUser(['buyer']);
      outsiderBuyer = await createUser(['buyer'], 'Lê Văn Ngoài');
      participantUser = await createUser(['participant'], 'Phạm Hoàng Nam');
      supplierUser = await createUser(['supplier']);
      finance1 = await createUser(['admin', 'admin_finance']);
      finance2 = await createUser(['admin', 'admin_finance']);

      const supplierName = `P513 Supplier ${Date.now()}`;
      const supplier = await prisma.supplier.create({
        data: { name: supplierName, contactName: 'Công Ty TNHH Minh Phát', status: 'ACTIVE' },
      });
      supplierId = supplier.id;
      await prisma.supplierAccount.create({
        data: { userId: supplierUser.id, supplierId, isPrimary: true },
      });

      const supBank = await prisma.bankAccount.create({
        data: {
          userId: supplierUser.id,
          bankName: 'VietinBank',
          holderName: 'CONG TY TNHH MINH PHAT', // diacritic-insensitive match against contactName!
          accountNoEnc: encryptAesGcm('1020001111', encryptionKey),
          accountNoLast4: '1111',
          accountNoHash: `p513-sup-${randomUUID()}`,
        },
      });
      supplierBankId = supBank.id;

      const validBuyerBank = await prisma.bankAccount.create({
        data: {
          userId: verifiedBuyer.id,
          bankName: 'Techcombank',
          holderName: 'NGUYEN THI MAI', // diacritic-insensitive match against 'Nguyễn Thị Mai'
          accountNoEnc: encryptAesGcm('1903334444', encryptionKey),
          accountNoLast4: '4444',
          accountNoHash: `p513-buy-ok-${randomUUID()}`,
        },
      });
      buyerValidBankId = validBuyerBank.id;

      const wrongBuyerBank = await prisma.bankAccount.create({
        data: {
          userId: verifiedBuyer.id,
          bankName: 'Techcombank',
          holderName: 'TRAN VAN KHAC', // holder name mismatch!
          accountNoEnc: encryptAesGcm('1903335555', encryptionKey),
          accountNoLast4: '5555',
          accountNoHash: `p513-buy-bad-${randomUUID()}`,
        },
      });
      buyerWrongNameBankId = wrongBuyerBank.id;

      const partBank = await prisma.bankAccount.create({
        data: {
          userId: participantUser.id,
          bankName: 'ACB',
          holderName: 'PHAM HOANG NAM',
          accountNoEnc: encryptAesGcm('8889990000', encryptionKey),
          accountNoLast4: '0000',
          accountNoHash: `p513-par-${randomUUID()}`,
        },
      });
      participantBankId = partBank.id;

      await prisma.receivingAccount.updateMany({
        where: { purpose: 'DEPOSIT', isDefault: true },
        data: { isDefault: false },
      });
      const depAcc = await prisma.receivingAccount.create({
        data: {
          bankName: 'Vietcombank',
          bankCode: 'VCB',
          bankBin: '970436',
          purpose: 'DEPOSIT',
          accountNoEnc: encryptAesGcm('1015135135', encryptionKey),
          accountNoLast4: '5135',
          accountNoHash: `p513-rcv-${randomUUID()}`,
          holderName: `${HOLDER_PREFIX}DEPOSIT`,
          isActive: true,
          isDefault: true,
        },
      });
      depositAccountId = depAcc.id;
    }, 120_000);

    afterAll(async () => {
      await cleanup();
      await app.close();
    });

    const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
    const api = () => request(app.getHttpServer());

    async function createOrder(
      buyerId: string,
      status: OrderStatus,
      depositAmount = 2_000_000,
      totalAmount = 5_000_000,
    ) {
      return prisma.order.create({
        data: {
          orderNo: `${ORDER_PREFIX}${Date.now().toString(36).toUpperCase()}${Math.floor(
            Math.random() * 1000,
          )}`,
          buyerId,
          supplierId,
          status,
          stageIndex: orderStageIndex(status as 'CONTRACT'),
          totalAmount,
          depositAmount,
          currency: 'VND',
        },
      });
    }

    // Real S3 presign + PUT + confirm + scan for payout_proof / withdrawal_proof
    async function uploadRealDisbursementProof(
      uploader: TestUser,
      purpose: 'payout_proof' | 'withdrawal_proof',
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

    async function makeQuickProofFile(ownerId: string): Promise<string> {
      const file = await prisma.fileObject.create({
        data: {
          ownerType: 'user',
          ownerId,
          bucket: 'cvc-private',
          s3Key: `${FILE_PREFIX}${randomUUID()}.png`,
          purpose: 'payment_proof',
          declaredMime: 'image/png',
          detectedMime: 'image/png',
          sizeBytes: 1024,
          status: 'READY',
          scanStatus: 'CLEAN',
          sha256: randomBytes(32).toString('hex'),
        },
      });
      return file.id;
    }

    it('enforces verified bank account holder matching on supplier payouts, user refunds, and withdrawals', async () => {
      // Fund verifiedBuyer via an approved order deposit (also initializes wallet to test sync!)
      await walletService.getWallet(verifiedBuyer.id);
      const order = await createOrder(verifiedBuyer.id, 'CONTRACT', 3_000_000, 6_000_000);
      const pay = await api()
        .post(`/api/v1/orders/${order.id}/payments`)
        .set(auth(verifiedBuyer))
        .send({ kind: 'DEPOSIT' })
        .expect(201);
      await api()
        .post(`/api/v1/payments/${pay.body.id}/proofs`)
        .set(auth(verifiedBuyer))
        .send({
          fileObjectId: await makeQuickProofFile(verifiedBuyer.id),
          amount: 3_000_000,
          transferredAt: new Date().toISOString(),
          senderBank: 'Techcombank',
          transactionRef: `P513IN-${randomUUID().slice(0, 10)}`,
        })
        .expect(200);
      await api()
        .post(`/api/v1/admin/payments/${pay.body.id}/approve`)
        .set(auth(finance1))
        .send({ receivedAmount: 3_000_000 })
        .expect(200);

      // 1. Customer refund with mismatched holder name -> 400 PAYOUT_HOLDER_MISMATCH
      const badHolderRefund = await api().post('/api/v1/admin/payouts').set(auth(finance1)).send({
        payeeType: 'buyer',
        payeeId: verifiedBuyer.id,
        bankAccountId: buyerWrongNameBankId,
        amount: 1_000_000,
        purposeType: 'order_refund',
        purposeId: order.id,
        reason: 'Hoàn cọc một phần',
      });
      expect(badHolderRefund.status).toBe(400);
      expect(badHolderRefund.body.code).toBe('PAYOUT_HOLDER_MISMATCH');

      // 2. Customer refund for unverified user -> 400 PAYOUT_BANK_ACCOUNT_NOT_VERIFIED
      const unverifiedBank = await prisma.bankAccount.create({
        data: {
          userId: unverifiedBuyer.id,
          bankName: 'ACB',
          holderName: 'CHUA KYC',
          accountNoEnc: encryptAesGcm('7778889999', encryptionKey),
          accountNoLast4: '9999',
          accountNoHash: `p513-unv-${randomUUID()}`,
        },
      });
      const unverifiedRefund = await api()
        .post('/api/v1/admin/payouts')
        .set(auth(finance1))
        .send({
          payeeType: 'buyer',
          payeeId: unverifiedBuyer.id,
          bankAccountId: unverifiedBank.id,
          amount: 500_000,
          purposeType: 'other',
          purposeId: `ref-${randomUUID()}`,
          reason: 'Hoàn thử',
        });
      expect(unverifiedRefund.status).toBe(400);
      expect(unverifiedRefund.body.code).toBe('PAYOUT_BANK_ACCOUNT_NOT_VERIFIED');

      // 3. Wallet withdrawal with mismatched holder name -> 400 PAYOUT_HOLDER_MISMATCH
      const badWithdrawal = await api()
        .post('/api/v1/me/withdrawals')
        .set(auth(verifiedBuyer))
        .send({
          amount: 500_000,
          bankAccountId: buyerWrongNameBankId,
        });
      expect(badWithdrawal.status).toBe(400);
      expect(badWithdrawal.body.code).toBe('PAYOUT_HOLDER_MISMATCH');
    });

    it('runs the full manual customer refund & supplier payout lifecycle without duplicate disbursement or ledger drift, and lets payees view proofs', async () => {
      const order = await createOrder(verifiedBuyer.id, 'CONTRACT', 4_000_000, 60_000_000);
      const pay = await api()
        .post(`/api/v1/orders/${order.id}/payments`)
        .set(auth(verifiedBuyer))
        .send({ kind: 'DEPOSIT' })
        .expect(201);
      await api()
        .post(`/api/v1/payments/${pay.body.id}/proofs`)
        .set(auth(verifiedBuyer))
        .send({
          fileObjectId: await makeQuickProofFile(verifiedBuyer.id),
          amount: 4_000_000,
          transferredAt: new Date().toISOString(),
          senderBank: 'Techcombank',
          transactionRef: `P513DEP-${randomUUID().slice(0, 10)}`,
        })
        .expect(200);
      await api()
        .post(`/api/v1/admin/payments/${pay.body.id}/approve`)
        .set(auth(finance1))
        .send({ receivedAmount: 4_000_000 })
        .expect(200);

      // A. Create manual customer refund for full 4,000,000 VND
      const refundPayout = await api()
        .post('/api/v1/admin/payouts')
        .set(auth(finance1))
        .send({
          payeeType: 'buyer',
          payeeId: verifiedBuyer.id,
          bankAccountId: buyerValidBankId,
          amount: 4_000_000,
          purposeType: 'order_refund',
          purposeId: order.id,
          reason: 'Hoàn cọc do hai bên thống nhất dừng đơn',
        })
        .expect(201);

      const refundId = refundPayout.body.id as string;
      expect(refundPayout.body.status).toBe('PENDING');

      // Anti-duplicate reference lock: second refund on the same order_refund is rejected!
      const dupOrderRefund = await api().post('/api/v1/admin/payouts').set(auth(finance1)).send({
        payeeType: 'buyer',
        payeeId: verifiedBuyer.id,
        bankAccountId: buyerValidBankId,
        amount: 1_000_000,
        purposeType: 'order_refund',
        purposeId: order.id,
        reason: 'Tạo trùng lần 2',
      });
      expect(dupOrderRefund.status).toBe(409);
      expect(dupOrderRefund.body.code).toBe('DUPLICATE_PAYOUT_PURPOSE');

      // Approve -> mark-paid with real S3 proof upload
      await api()
        .post(`/api/v1/admin/payouts/${refundId}/approve`)
        .set(auth(finance1))
        .send({ note: 'Duyệt hoàn cọc' })
        .expect(200);

      const refundProofFileId = await uploadRealDisbursementProof(finance1, 'payout_proof', 17);
      const refundTxRef = `UNC-P513-REF-${randomUUID().slice(0, 8).toUpperCase()}`;

      const markedRefund = await api()
        .post(`/api/v1/admin/payouts/${refundId}/mark-paid`)
        .set(auth(finance1))
        .send({
          fileObjectId: refundProofFileId,
          transactionRef: refundTxRef,
          note: 'Đã chuyển khoản hoàn cọc',
        })
        .expect(200);

      expect(markedRefund.body.status).toBe('COMPLETED');
      expect(markedRefund.body.ledgerTransactionId).toBeTruthy();

      // Double mark-paid is blocked; ledger posted strictly ONCE
      const markAgain = await api()
        .post(`/api/v1/admin/payouts/${refundId}/mark-paid`)
        .set(auth(finance1))
        .send({
          fileObjectId: await uploadRealDisbursementProof(finance1, 'payout_proof', 29),
          transactionRef: `UNC-OTHER-${randomUUID().slice(0, 8)}`,
        });
      expect(markAgain.status).toBe(409);
      expect(markAgain.body.code).toBe('INVALID_PAYOUT_STATE');

      const refundLedgerTx = await prisma.ledgerTransaction.findMany({
        where: { refType: 'payout', refId: refundId },
        include: { entries: { include: { account: { select: { code: true } } } } },
      });
      expect(refundLedgerTx).toHaveLength(1);
      expect(refundLedgerTx[0].entries.find((e) => e.side === 'DEBIT')?.account.code).toBe(
        `CUS-${verifiedBuyer.id}`,
      );
      expect(refundLedgerTx[0].entries.find((e) => e.side === 'CREDIT')?.account.code).toBe(
        'CVC-BANK',
      );

      // Money conservation check stays OK (wallet cache & ledger remain 100% synced!)
      const conservation = await conservationService.run({ source: 'p513-test' });
      expect(conservation.status).toBe('OK');

      // Payee (verifiedBuyer) lists, views detail, downloads disbursement proof, and confirms receipt!
      const myList = await api().get('/api/v1/me/payouts').set(auth(verifiedBuyer)).expect(200);
      expect(myList.body.items.some((item: { id: string }) => item.id === refundId)).toBe(true);

      const myDetail = await api()
        .get(`/api/v1/me/payouts/${refundId}`)
        .set(auth(verifiedBuyer))
        .expect(200);
      expect(myDetail.body.proofs[0].available).toBe(true);

      const myProof = await api()
        .get(`/api/v1/me/payouts/${refundId}/proof`)
        .set(auth(verifiedBuyer))
        .expect(200);
      expect(myProof.body.url).toContain('http');
      expect(myProof.body.transactionRef).toBe(refundTxRef);

      // Outsider cannot view or download proof (anti-IDOR -> 404)
      await api().get(`/api/v1/me/payouts/${refundId}`).set(auth(outsiderBuyer)).expect(404);
      await api().get(`/api/v1/me/payouts/${refundId}/proof`).set(auth(outsiderBuyer)).expect(404);

      // Confirm receipt (idempotent)
      const confirmed = await api()
        .post(`/api/v1/me/payouts/${refundId}/confirm-received`)
        .set(auth(verifiedBuyer))
        .send({ note: 'Đã nhận đủ tiền hoàn' })
        .expect(200);
      expect(confirmed.body.confirmedById).toBe(verifiedBuyer.id);
      expect(confirmed.body.alreadyConfirmed).toBe(false);

      const confirmAgain = await api()
        .post(`/api/v1/me/payouts/${refundId}/confirm-received`)
        .set(auth(verifiedBuyer))
        .send({})
        .expect(200);
      expect(confirmAgain.body.alreadyConfirmed).toBe(true);

      const requestSupplierPayout = (amount: number) =>
        api()
          .post('/api/v1/admin/payouts')
          .set(auth(finance1))
          .set('Idempotency-Key', randomUUID())
          .send({
            payeeType: 'supplier',
            payeeId: supplierId,
            bankAccountId: supplierBankId,
            amount,
            purposeType: 'order',
            purposeId: order.id,
            reason: 'Thanh toán tiền hàng NCC đợt 1',
          });

      // The 4M refund leaves 56M to pay the supplier, above the dual approval threshold.
      const overLimit = await requestSupplierPayout(60_000_000).expect(409);
      expect(overLimit.body.code).toBe('PAYOUT_EXCEEDS_ORDER');
      const supPayout = await requestSupplierPayout(56_000_000).expect(201);
      const supPayoutId = supPayout.body.id as string;

      // Layer 1
      const supL1 = await api()
        .post(`/api/v1/admin/payouts/${supPayoutId}/approve`)
        .set(auth(finance1))
        .send({})
        .expect(200);
      expect(supL1.body.status).toBe('PENDING');
      expect(supL1.body.approvalCount).toBe(1);

      // Self-approve Layer 2 blocked
      const supSelf = await api()
        .post(`/api/v1/admin/payouts/${supPayoutId}/approve`)
        .set(auth(finance1))
        .send({});
      expect(supSelf.status).toBe(409);
      expect(supSelf.body.code).toBe('PAYOUT_SECOND_APPROVER_REQUIRED');

      // Layer 2 by finance2
      const supL2 = await api()
        .post(`/api/v1/admin/payouts/${supPayoutId}/approve`)
        .set(auth(finance2))
        .send({})
        .expect(200);
      expect(supL2.body.status).toBe('APPROVED');

      // Reusing refundProofFileId or refundTxRef on supplier payout is blocked!
      const reuseImg = await api()
        .post(`/api/v1/admin/payouts/${supPayoutId}/mark-paid`)
        .set(auth(finance1))
        .send({
          fileObjectId: refundProofFileId,
          transactionRef: `UNC-SUP-${randomUUID().slice(0, 8)}`,
        });
      expect(reuseImg.status).toBe(409);
      expect(reuseImg.body.code).toBe('DUPLICATE_PROOF_IMAGE');

      const supProofFileId = await uploadRealDisbursementProof(finance2, 'payout_proof', 43);
      const reuseRef = await api()
        .post(`/api/v1/admin/payouts/${supPayoutId}/mark-paid`)
        .set(auth(finance2))
        .send({
          fileObjectId: supProofFileId,
          transactionRef: refundTxRef,
        });
      expect(reuseRef.status).toBe(409);
      expect(reuseRef.body.code).toBe('DUPLICATE_TRANSACTION_REF');

      const supTxRef = `UNC-SUP-${randomUUID().slice(0, 8).toUpperCase()}`;
      await api()
        .post(`/api/v1/admin/payouts/${supPayoutId}/mark-paid`)
        .set(auth(finance2))
        .send({ fileObjectId: supProofFileId, transactionRef: supTxRef })
        .expect(200);

      // Supplier downloads disbursement proof from both /payouts/:id/proof and /me/payouts/:id/proof!
      const supProof1 = await api()
        .get(`/api/v1/payouts/${supPayoutId}/proof`)
        .set(auth(supplierUser))
        .expect(200);
      expect(supProof1.body.url).toContain('http');

      const supProof2 = await api()
        .get(`/api/v1/me/payouts/${supPayoutId}/proof`)
        .set(auth(supplierUser))
        .expect(200);
      expect(supProof2.body.url).toContain('http');
    });

    it('serves campaign return disbursement proofs (/me/returns/:id/proof), withdrawal confirmation/auto-confirm, and overdue SLA reminders', async () => {
      // 1. Campaign 45-day return payout proof view + payee confirmation
      const category = await prisma.category.create({
        data: {
          name: `Danh mục P513 ${Date.now()}`,
          slug: `p513-cat-${Date.now()}`,
        },
      });
      const product = await prisma.product.create({
        data: {
          categoryId: category.id,
          sku: `P513-SKU-${Date.now()}`,
          name: 'Sản phẩm hoàn 45 ngày P513',
          status: 'PUBLISHED',
          publishedAt: new Date(),
        },
      });
      const store = await prisma.store.create({
        data: {
          code: `P513-STR-${Date.now()}`,
          name: 'Kho nhận hoàn P513',
          address: '123 Nguyễn Huệ, TP.HCM',
          isActive: true,
        },
      });
      const campaign = await prisma.campaign.create({
        data: {
          name: `P513 Return Lot ${Date.now()}`,
          stage: 'DISTRIBUTION',
          status: 'ACTIVE',
          capacity: 10,
          deadline: new Date(Date.now() + 30 * 86_400_000),
          createdById: finance1.id,
          costPrice: 500_000,
          retailPrice: 650_000,
          participantShareRate: 0.2,
          retailerShareRate: 0.1,
          cvcFeeRate: 0.1,
          currency: 'VND',
        },
      });
      const participation = await prisma.participation.create({
        data: {
          campaignId: campaign.id,
          userId: participantUser.id,
          unitsBought: 2,
          amountPaid: 1_000_000,
          currency: 'VND',
          status: 'ACTIVE',
          paidAt: new Date(Date.now() - 50 * 86_400_000),
        },
      });
      // Seed ledger credit for participantUser so conservation remains balanced when return completes
      await prisma.$transaction((tx) =>
        walletService.credit(tx, {
          userId: participantUser.id,
          amount: 1_000_000,
          createdById: finance1.id,
          refType: 'p513_seed',
          refId: `p513-par-${randomUUID()}`,
          note: 'Seed participant liability',
        }),
      );

      const lot = await prisma.inventoryLot.create({
        data: {
          productId: product.id,
          campaignId: campaign.id,
          lotNo: `LOT-P513-${Date.now()}`,
        },
      });
      await prisma.inventoryBalance.create({
        data: {
          lotId: lot.id,
          storeId: store.id,
          quantity: 2,
        },
      });

      const returnReq = await prisma.returnRequest.create({
        data: {
          campaignId: campaign.id,
          participationId: participation.id,
          userId: participantUser.id,
          storeId: store.id,
          source: 'USER',
          status: 'APPROVED',
          quantity: 2,
          goodsValue: 1_000_000,
          bonusAmount: 30_000,
          shippingFee: 0,
          refundAmount: 1_030_000,
          currency: 'VND',
          inspectionNote: 'Hàng nguyên tem',
          inspectedAt: new Date(),
          decidedAt: new Date(),
          lines: {
            create: [{ productId: product.id, quantity: 2, unitPrice: 500_000, amount: 1_000_000 }],
          },
        },
      });

      const retProofFileId = await uploadRealDisbursementProof(finance1, 'payout_proof', 61);
      const retTxRef = `UNC-RET-${randomUUID().slice(0, 8).toUpperCase()}`;

      const completedReturn = await api()
        .post(`/api/v1/admin/returns/${returnReq.id}/complete`)
        .set(auth(finance1))
        .set('Idempotency-Key', randomUUID())
        .send({
          fileObjectId: retProofFileId,
          transactionRef: retTxRef,
          bankAccountId: participantBankId,
          note: 'Hoàn 45 ngày + 3%',
        })
        .expect(200);

      const returnPayoutId = completedReturn.body.payoutId as string;
      expect(returnPayoutId).toBeTruthy();

      // Participant downloads disbursement proof via /me/returns/:id/proof AND /me/payouts/:payoutId/proof
      const retProof = await api()
        .get(`/api/v1/me/returns/${returnReq.id}/proof`)
        .set(auth(participantUser))
        .expect(200);
      expect(retProof.body.url).toContain('http');
      expect(retProof.body.transactionRef).toBe(retTxRef);

      // Outsider blocked from return proof (404)
      await api()
        .get(`/api/v1/me/returns/${returnReq.id}/proof`)
        .set(auth(outsiderBuyer))
        .expect(404);

      // Payout starts unconfirmed so participant can confirm receipt (or cron auto-confirms)
      const beforeConfirm = await prisma.payout.findUniqueOrThrow({
        where: { id: returnPayoutId },
      });
      expect(beforeConfirm.confirmedAt).toBeNull();

      await api()
        .post(`/api/v1/me/payouts/${returnPayoutId}/confirm-received`)
        .set(auth(participantUser))
        .send({ note: 'Đã nhận tiền hoàn 45 ngày' })
        .expect(200);

      // 2. Wallet withdrawal confirm-received + autoConfirm
      await prisma.$transaction((tx) =>
        walletService.credit(tx, {
          userId: verifiedBuyer.id,
          amount: 1_500_000,
          createdById: finance1.id,
          refType: 'p513_wd_seed',
          refId: `p513-wd-${randomUUID()}`,
          note: 'Seed wallet for withdrawal',
        }),
      );

      const wdReq = await api()
        .post('/api/v1/me/withdrawals')
        .set(auth(verifiedBuyer))
        .send({ amount: 600_000, bankAccountId: buyerValidBankId })
        .expect(201);
      const wdId = wdReq.body.id as string;

      await api()
        .post(`/api/v1/admin/withdrawals/${wdId}/approve`)
        .set(auth(finance1))
        .send({})
        .expect(200);
      const wdProofFileId = await uploadRealDisbursementProof(finance1, 'withdrawal_proof', 77);
      await api()
        .post(`/api/v1/admin/withdrawals/${wdId}/mark-paid`)
        .set(auth(finance1))
        .send({
          fileObjectId: wdProofFileId,
          transactionRef: `UNC-WD-${randomUUID().slice(0, 8).toUpperCase()}`,
        })
        .expect(200);

      const wdProof = await api()
        .get(`/api/v1/me/withdrawals/${wdId}/proof`)
        .set(auth(verifiedBuyer))
        .expect(200);
      expect(wdProof.body.url).toContain('http');

      // Test auto-confirm after payouts.autoConfirmDays
      await prisma.withdrawal.update({
        where: { id: wdId },
        data: { paidAt: new Date(Date.now() - 10 * 86_400_000) },
      });
      const autoWd = await withdrawalsService.autoConfirm();
      expect(autoWd.confirmed).toBeGreaterThanOrEqual(1);
      const wdReloaded = await prisma.withdrawal.findUniqueOrThrow({ where: { id: wdId } });
      expect(wdReloaded.confirmedById).toBe('SYSTEM');

      // 3. Overdue disbursement SLA & reminder sweep
      const overduePayout = await api()
        .post('/api/v1/admin/payouts')
        .set(auth(finance1))
        .send({
          payeeType: 'supplier',
          payeeId: supplierId,
          bankAccountId: supplierBankId,
          amount: 2_000_000,
          purposeType: 'settlement',
          purposeId: `stl-${randomUUID()}`,
          reason: 'Tất toán kỳ đối soát',
        })
        .expect(201);

      await prisma.payout.update({
        where: { id: overduePayout.body.id },
        data: { createdAt: new Date(Date.now() - 30 * 3_600_000) },
      });

      const adminPayoutQueue = await api()
        .get('/api/v1/admin/payouts?overdueOnly=true')
        .set(auth(finance1))
        .expect(200);
      const overdueItem = adminPayoutQueue.body.items.find(
        (item: { id: string }) => item.id === overduePayout.body.id,
      );
      expect(overdueItem).toBeTruthy();
      expect(overdueItem.sla.isOverdue).toBe(true);
      expect(overdueItem.sla.highlight).toBe('danger');

      const remind1 = await payoutsService.remindOverdue();
      expect(remind1.reminded).toBeGreaterThanOrEqual(1);
      const remind2 = await payoutsService.remindOverdue();
      expect(remind2.reminded).toBe(0);
      expect(depositAccountId).toBeTruthy();
    });
  },
);
