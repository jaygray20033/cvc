import { createHash, randomUUID } from 'node:crypto';

import { orderStageIndex, parseVietQrPayload } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { type OrderStatus, Prisma, PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { encryptAesGcm } from '../common/utils/encryption';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { deleteFixturePayments } from './proof-cleanup-integration-fixture';

// P5.10 + P5.11 integration — unique payment references (CVC-ORD-...-C1),
// server-side VietQR (JSON/SVG/PNG), configurable expiry & invalidation,
// real S3 upload validation (real MIME, min dimensions, oversize, compression),
// 1..N proof submission, global SHA-256 dedupe, append-only additional proofs,
// DB immutability triggers, and scoped downloads. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p510-test-';
const ORDER_PREFIX = 'CVC-ORD-P510';
const HOLDER_PREFIX = 'CVC P510 ';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let settings: SystemSettingsService;
let encryptionKey: string;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let buyer: TestUser;
let otherBuyer: TestUser;
let supplierUser: TestUser;
let financeAdmin: TestUser;
let superAdmin: TestUser;
let supplierId: string;
let depositAccountId: string;
const ACCOUNT_NO = '1012345678';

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

async function withUnlock<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  // MySQL session variables outlive transactions. Never return a maintenance
  // connection to the application pool, even if fixture cleanup throws.
  const maintenance = new PrismaClient();
  try {
    return await maintenance.$transaction(async (tx) => {
      await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
      try {
        return await fn(tx);
      } finally {
        await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
      }
    });
  } finally {
    await maintenance.$disconnect();
  }
}

async function makePngBuffer(width: number, height: number, seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i += 3) {
    const px = i / 3;
    const x = px % width;
    const y = Math.floor(px / width);
    const val = (x + y + seed) % 32 < 8 ? 30 : 245;
    raw[i] = val;
    raw[i + 1] = (val + seed) % 256;
    raw[i + 2] = val;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png({ compressionLevel: 0 })
    .toBuffer();
}

async function cleanup(): Promise<void> {
  const orders = await prisma.order.findMany({
    where: { orderNo: { startsWith: ORDER_PREFIX } },
    select: { id: true },
  });
  const orderIds = orders.map((o) => o.id);
  const payments = await prisma.payment.findMany({
    where: { purposeType: 'order', purposeId: { in: orderIds } },
    select: { id: true },
  });
  const paymentIds = payments.map((p) => p.id);
  const ledger = await prisma.ledgerTransaction.findMany({
    where: { refType: 'payment', refId: { in: paymentIds } },
    select: { id: true },
  });
  const txIds = ledger.map((l) => l.id);

  await withUnlock(async (tx) => {
    await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: txIds } } });
    await tx.ledgerTransaction.deleteMany({ where: { id: { in: txIds } } });
  });
  await deleteFixturePayments(prisma, paymentIds);
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });

  const users = await prisma.user.findMany({
    where: { email: { startsWith: EMAIL_PREFIX } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);
  await prisma.fileObject.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.receivingAccount.deleteMany({
    where: { holderName: { startsWith: HOLDER_PREFIX } },
  });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: 'P510 Supplier ' } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

describeDb('Payment references, server-side VietQR & 1..N proof submission (P5.10 / P5.11)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    settings = app.get(SystemSettingsService);
    encryptionKey = app.get(ConfigService).get<string>('encryption.key', '');
    await cleanup();

    buyer = await createUser(['buyer']);
    otherBuyer = await createUser(['buyer']);
    supplierUser = await createUser(['supplier']);
    financeAdmin = await createUser(['admin', 'admin_finance']);
    superAdmin = await createUser(['admin', 'admin_super']);

    const supplier = await prisma.supplier.create({
      data: { name: `P510 Supplier ${Date.now()}`, status: 'ACTIVE' },
    });
    supplierId = supplier.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true },
    });

    const acc = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        bankCode: 'VCB',
        bankBin: '970436',
        holderName: `${HOLDER_PREFIX}DEPOSIT`,
        accountNoEnc: encryptAesGcm(ACCOUNT_NO, encryptionKey),
        accountNoLast4: ACCOUNT_NO.slice(-4),
        accountNoHash: `p510-${randomUUID()}`,
        purpose: 'DEPOSIT',
        isDefault: true,
        isActive: true,
        // The resolver uses the oldest default for a purpose.
        createdAt: new Date(0),
      },
    });
    depositAccountId = acc.id;
  }, 90_000);

  afterAll(async () => {
    await settings
      .set('payments.proofDueHours', 0, { sub: superAdmin.id, role: 'admin' })
      .catch(() => undefined);
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function createOrder(
    suffix: string,
    status: OrderStatus = 'CONTRACT',
  ): Promise<{ id: string; orderNo: string }> {
    const orderNo = `${ORDER_PREFIX}${suffix}`;
    const order = await prisma.order.create({
      data: {
        orderNo,
        buyerId: buyer.id,
        supplierId,
        status,
        stageIndex: orderStageIndex(status as 'CONTRACT'),
        totalAmount: 2_500_000,
        depositAmount: 1_000_000,
        currency: 'VND',
      },
    });
    return { id: order.id, orderNo: order.orderNo };
  }

  async function uploadProofFile(
    user: TestUser,
    mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf',
    bytes: Buffer,
    declaredSize?: number,
  ) {
    const presign = await api()
      .post('/api/v1/files/presign')
      .set(auth(user))
      .send({ purpose: 'payment_proof', mime, sizeBytes: declaredSize ?? bytes.length });
    if (presign.status !== 200) return { presign, confirm: null, fileId: null };

    const put = await fetch(presign.body.uploadUrl as string, {
      method: 'PUT',
      body: new Uint8Array(bytes),
      headers: { 'Content-Type': mime },
    });
    expect(put.status).toBe(200);

    const confirm = await api()
      .post(`/api/v1/files/${presign.body.fileId}/confirm`)
      .set(auth(user));
    return { presign, confirm, fileId: presign.body.fileId as string };
  }

  async function waitScanClean(fileId: string): Promise<void> {
    for (let i = 0; i < 20; i += 1) {
      const row = await prisma.fileObject.findUniqueOrThrow({ where: { id: fileId } });
      if (row.scanStatus === 'CLEAN') return;
      await new Promise((r) => setTimeout(r, 200));
    }
    // Fallback if worker queue is slow in test runner.
    await prisma.fileObject.update({
      where: { id: fileId },
      data: { scanStatus: 'CLEAN', scanAt: new Date() },
    });
  }

  it('P5.10: generates unique structured reference code, server-side VietQR (JSON/SVG/PNG), respects configurable deadline, and invalidates on expiry', async () => {
    // Configure 2-hour proof deadline via SystemSetting.
    await settings.set('payments.proofDueHours', 2, { sub: superAdmin.id, role: 'admin' });
    const beforeCreate = Date.now();
    const order = await createOrder('01');

    const created = await api()
      .post(`/api/v1/orders/${order.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' });
    expect(created.status).toBe(201);
    expect(created.body.referenceCode).toBe(`${order.orderNo}-C1`);
    expect(created.body.transferContent).toBe(`${order.orderNo}-C1`);
    expect(created.body.receivingAccount.id).toBe(depositAccountId);
    expect(created.body.receivingAccount.accountNo).toBe(ACCOUNT_NO);
    expect(created.body.transferInstructions).toMatchObject({
      bankName: 'Vietcombank',
      bankBin: '970436',
      accountNo: ACCOUNT_NO,
      amount: '1000000',
      currency: 'VND',
      transferContent: `${order.orderNo}-C1`,
      officialSourceOnly: true,
      expired: false,
    });
    expect((created.body.transferInstructions.warning as string).toLowerCase()).toContain(
      'không chuyển vào',
    );
    expect(created.body.requiresProof).toBe(true);
    expect(created.body.canMarkPaid).toBe(false);

    // Check configurable 2h deadline (~7200s ± 60s).
    const dueMs = new Date(created.body.dueAt as string).getTime() - beforeCreate;
    expect(dueMs).toBeGreaterThan(1.9 * 3_600_000);
    expect(dueMs).toBeLessThan(2.1 * 3_600_000);
    await settings.set('payments.proofDueHours', 0, { sub: superAdmin.id, role: 'admin' });

    // Server-side VietQR payload must parse to exact BIN, accountNo, amount & memo with valid CRC!
    const parsedQr = parseVietQrPayload(created.body.vietQr.payload as string);
    expect(parsedQr).toMatchObject({
      crcValid: true,
      bankBin: '970436',
      accountNo: ACCOUNT_NO,
      serviceCode: 'QRIBFTTA',
      currency: '704',
      amount: '1000000',
      countryCode: 'VN',
      content: `${order.orderNo}-C1`,
    });
    expect(created.body.vietQr.svg).toContain('<svg ');
    expect(created.body.vietQr.svgDataUrl).toMatch(/^data:image\/svg\+xml;base64,/);

    const paymentId = created.body.id as string;

    // Dedicated QR endpoint supports json, svg, and png.
    const qrJson = await api().get(`/api/v1/payments/${paymentId}/qr?format=json`).set(auth(buyer));
    expect(qrJson.status).toBe(200);
    expect(qrJson.body.vietQr.payload).toBe(created.body.vietQr.payload);

    const qrSvg = await api()
      .get(`/api/v1/payments/${paymentId}/qr?format=svg`)
      .set(auth(buyer))
      .buffer(true);
    expect(qrSvg.status).toBe(200);
    expect(qrSvg.headers['content-type']).toContain('image/svg+xml');
    const svgText = Buffer.isBuffer(qrSvg.body) ? qrSvg.body.toString('utf8') : String(qrSvg.text);
    expect(svgText).toContain('<svg ');

    const qrPng = await api()
      .get(`/api/v1/payments/${paymentId}/qr?format=png&size=320`)
      .set(auth(buyer))
      .buffer(true);
    expect(qrPng.status).toBe(200);
    expect(qrPng.headers['content-type']).toContain('image/png');
    const pngMeta = await sharp(qrPng.body as Buffer).metadata();
    expect(pngMeta.format).toBe('png');
    expect(pngMeta.width).toBe(320);

    // Supplier cannot view QR (403); another buyer gets 404 (IDOR).
    expect(
      (await api().get(`/api/v1/payments/${paymentId}/qr`).set(auth(supplierUser))).status,
    ).toBe(403);
    expect((await api().get(`/api/v1/payments/${paymentId}/qr`).set(auth(otherBuyer))).status).toBe(
      404,
    );

    // Expire payment -> becomes invalid: detail hides QR, QR endpoint & proof submit return 409 PAYMENT_EXPIRED.
    await prisma.payment.update({
      where: { id: paymentId },
      data: { dueAt: new Date(Date.now() - 60_000) },
    });
    const expiredQr = await api().get(`/api/v1/payments/${paymentId}/qr`).set(auth(buyer));
    expect(expiredQr.status).toBe(409);
    expect(expiredQr.body.code).toBe('PAYMENT_EXPIRED');

    const expiredDetail = await api().get(`/api/v1/payments/${paymentId}`).set(auth(buyer));
    expect(expiredDetail.status).toBe(200);
    expect(expiredDetail.body.status).toBe('EXPIRED');
    expect(expiredDetail.body.isExpired).toBe(true);
    expect(expiredDetail.body.vietQr).toBeNull();
    expect(expiredDetail.body.canSubmitProof).toBe(false);

    // Next request on the same order gets a DIFFERENT unique reference (-C2).
    const second = await api()
      .post(`/api/v1/orders/${order.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' });
    expect(second.status).toBe(201);
    expect(second.body.referenceCode).toBe(`${order.orderNo}-C2`);
    expect(second.body.referenceCode).not.toBe(created.body.referenceCode);
  }, 60_000);

  it('P5.11: rejects wrong format, too-small image, and oversized upload at presign and confirm', async () => {
    // 1. Oversized image at presign (> 25MB) -> 400 FILE_TOO_LARGE.
    const bigPresign = await api()
      .post('/api/v1/files/presign')
      .set(auth(buyer))
      .send({ purpose: 'payment_proof', mime: 'image/jpeg', sizeBytes: 26 * 1024 * 1024 });
    expect(bigPresign.status).toBe(400);
    expect(bigPresign.body.code).toBe('FILE_TOO_LARGE');

    // 2. Client lies at presign (declares 100 bytes) but actually PUTs > 25MB -> confirm rejects FILE_TOO_LARGE.
    const oversizeBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(25 * 1024 * 1024 + 1024, 0x42),
    ]);
    const liedUpload = await uploadProofFile(buyer, 'image/png', oversizeBuf, 100);
    expect(liedUpload.presign.status).toBe(200);
    expect(liedUpload.confirm?.status).toBe(400);
    expect(liedUpload.confirm?.body.code).toBe('FILE_TOO_LARGE');

    // 3. Wrong format: plain text pretending to be PNG -> confirm rejects FILE_MIME_MISMATCH.
    const fakePng = await uploadProofFile(
      buyer,
      'image/png',
      Buffer.from('not a real png receipt image'),
    );
    expect(fakePng.confirm?.status).toBe(400);
    expect(fakePng.confirm?.body.code).toBe('FILE_MIME_MISMATCH');

    // 4. Too small image (100x100 px < 300x300 min) -> confirm rejects PROOF_IMAGE_TOO_SMALL.
    const tinyPng = await makePngBuffer(100, 100, 7);
    const tinyUpload = await uploadProofFile(buyer, 'image/png', tinyPng);
    expect(tinyUpload.confirm?.status).toBe(400);
    expect(tinyUpload.confirm?.body.code).toBe('PROOF_IMAGE_TOO_SMALL');
  }, 60_000);

  it('P5.11: submits 1..N proofs with compression & dedupe, allows appending new proof records, blocks edits/deletes, and allows user review/download', async () => {
    const orderA = await createOrder('02');
    const payA = await api()
      .post(`/api/v1/orders/${orderA.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' });
    expect(payA.status).toBe(201);
    const paymentAId = payA.body.id as string;

    // Cannot submit proof without at least 1 file (no "paid" without image).
    const noFiles = await api()
      .post(`/api/v1/payments/${paymentAId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [],
        amount: 1_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `FT-NOFILE-${randomUUID().slice(0, 8)}`,
      });
    expect(noFiles.status).toBe(400);

    // Upload real readable PNG (uncompressed -> gets compressed losslessly) + real PDF.
    const receiptImg1 = await makePngBuffer(600, 800, 11);
    const receiptPdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
    const up1 = await uploadProofFile(buyer, 'image/png', receiptImg1);
    expect(up1.confirm?.status).toBe(200);
    expect(up1.confirm?.body.width).toBe(600);
    expect(up1.confirm?.body.height).toBe(800);
    expect(up1.confirm?.body.compressed).toBe(true);
    // SHA-256 is computed on the ORIGINAL uploaded bytes before compression.
    const expectedHash1 = createHash('sha256').update(receiptImg1).digest('hex');
    expect(up1.confirm?.body.sha256).toBe(expectedHash1);

    const upPdf = await uploadProofFile(buyer, 'application/pdf', receiptPdf);
    expect(upPdf.confirm?.status).toBe(200);

    const txRefA = `FT-P511-${randomUUID().slice(0, 8).toUpperCase()}`;

    // Submit 2 files in one proof submission.
    const submitted = await api()
      .post(`/api/v1/payments/${paymentAId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [up1.fileId, upPdf.fileId],
        amount: 1_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: txRefA,
        note: 'Ảnh chụp màn hình + biên lai PDF',
      });
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('PROOF_SUBMITTED');
    expect(submitted.body.hasProof).toBe(true);
    expect(submitted.body.proofCount).toBe(1);
    expect(submitted.body.proofs[0].files).toHaveLength(2);

    // Admin finance received notification.
    const adminNoti = await prisma.notification.findFirst({
      where: { userId: financeAdmin.id, event: 'payment.proof_submitted' },
      orderBy: { createdAt: 'desc' },
    });
    expect(adminNoti).toBeTruthy();

    // Appending an additional proof creates a NEW record without touching the first proof!
    const receiptImg2 = await makePngBuffer(620, 820, 29);
    const up2 = await uploadProofFile(buyer, 'image/png', receiptImg2);
    expect(up2.confirm?.status).toBe(200);

    const appended = await api()
      .post(`/api/v1/payments/${paymentAId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [up2.fileId],
        amount: 1_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: txRefA, // Same transfer on SAME payment is allowed when adding extra photo!
        note: 'Ảnh bổ sung rõ mã giao dịch',
      });
    expect(appended.status).toBe(200);
    expect(appended.body.proofCount).toBe(2);
    expect(appended.body.proofs).toHaveLength(2);

    // Re-uploading the EXACT SAME original image bytes and trying to submit on another payment is BLOCKED!
    const orderB = await createOrder('03');
    const payB = await api()
      .post(`/api/v1/orders/${orderB.id}/payments`)
      .set(auth(buyer))
      .send({ kind: 'DEPOSIT' });
    const paymentBId = payB.body.id as string;

    const dupImageUpload = await uploadProofFile(buyer, 'image/png', receiptImg1);
    expect(dupImageUpload.confirm?.status).toBe(200);
    const dupImageSubmit = await api()
      .post(`/api/v1/payments/${paymentBId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [dupImageUpload.fileId],
        amount: 1_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `FT-NEW-${randomUUID().slice(0, 8).toUpperCase()}`,
      });
    expect(dupImageSubmit.status).toBe(409);
    expect(dupImageSubmit.body.code).toBe('DUPLICATE_PROOF_IMAGE');

    // Using Payment A's transactionRef on Payment B is BLOCKED!
    const freshImg = await makePngBuffer(500, 500, 41);
    const upFresh = await uploadProofFile(buyer, 'image/png', freshImg);
    const dupRefSubmit = await api()
      .post(`/api/v1/payments/${paymentBId}/proofs`)
      .set(auth(buyer))
      .send({
        fileObjectIds: [upFresh.fileId],
        amount: 1_000_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: txRefA,
      });
    expect(dupRefSubmit.status).toBe(409);
    expect(dupRefSubmit.body.code).toBe('DUPLICATE_TRANSACTION_REF');

    // Immutability (DoD): NO HTTP edit/delete routes exist AND DB triggers block UPDATE/DELETE!
    const proofId = appended.body.proofs[0].id as string;
    const proofFileRow = await prisma.paymentProofFile.findFirstOrThrow({
      where: { proofId },
    });
    const evidence = () =>
      prisma.paymentProof.findMany({
        where: { paymentId: paymentAId },
        orderBy: { id: 'asc' },
        include: { files: { orderBy: { id: 'asc' } } },
      });
    const before = await evidence();
    expect(
      (await api().delete(`/api/v1/payments/${paymentAId}/proofs/${proofId}`).set(auth(buyer)))
        .status,
    ).toBe(404);
    await expect(
      prisma.paymentProof.update({ where: { id: proofId }, data: { note: 'tamper' } }),
    ).rejects.toThrow(/PAYMENT_PROOF_IMMUTABLE/);
    await expect(prisma.paymentProof.delete({ where: { id: proofId } })).rejects.toThrow(
      /PAYMENT_PROOF_IMMUTABLE/,
    );
    await expect(
      prisma.paymentProofFile.delete({ where: { id: proofFileRow.id } }),
    ).rejects.toThrow(/PAYMENT_PROOF_IMMUTABLE/);
    const immutable = /PAYMENT_PROOF_IMMUTABLE/;
    await expect(
      prisma.paymentProofFile.update({
        where: { id: proofFileRow.id },
        data: { mime: 'text/plain' },
      }),
    ).rejects.toThrow(immutable);
    await expect(
      prisma.paymentProofRef.delete({ where: { transactionRef: txRefA } }),
    ).rejects.toThrow(immutable);
    await expect(
      prisma.paymentProofRef.update({
        where: { transactionRef: txRefA },
        data: { paymentId: paymentBId },
      }),
    ).rejects.toThrow(immutable);
    await expect(prisma.payment.delete({ where: { id: paymentAId } })).rejects.toThrow(immutable);
    await expect(
      prisma.payment.update({ where: { id: paymentAId }, data: { id: randomUUID() } }),
    ).rejects.toThrow(immutable);
    await expect(
      prisma.fileObject.delete({ where: { id: proofFileRow.fileObjectId! } }),
    ).rejects.toThrow(immutable);
    await expect(
      prisma.fileObject.update({
        where: { id: proofFileRow.fileObjectId! },
        data: { s3Key: 'replaced' },
      }),
    ).rejects.toThrow(immutable);
    await expect(prisma.user.delete({ where: { id: buyer.id } })).rejects.toThrow(immutable);
    await expect(
      prisma.user.update({ where: { id: buyer.id }, data: { id: randomUUID() } }),
    ).rejects.toThrow(immutable);
    // Exercise independent connections after fixture cleanup. The old ledger
    // maintenance flag must not grant rights on any submitted evidence.
    await Promise.all(
      [0, 1, 2, 3].map(async (index) => {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
          try {
            const where = { id: proofId };
            const file = { id: proofFileRow.id };
            const operations = [
              () => tx.paymentProof.update({ where, data: { note: 'changed' } }),
              () => tx.paymentProof.delete({ where }),
              () => tx.paymentProofFile.update({ where: file, data: { sizeBytes: 1 } }),
              () => tx.paymentProofFile.delete({ where: file }),
            ];
            await expect(operations[index]()).rejects.toThrow(immutable);
          } finally {
            await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
          }
        });
      }),
    );
    expect(await prisma.paymentProof.count({ where: { paymentId: paymentAId } })).toBe(2);
    expect(await prisma.paymentProofFile.count({ where: { paymentId: paymentAId } })).toBe(3);
    expect(await evidence()).toEqual(before);

    // User reviews their submitted payments & downloads proof file cleanly (supplier 403, outsider 404).
    const myList = await api().get('/api/v1/me/payments?status=PROOF_SUBMITTED').set(auth(buyer));
    expect(myList.status).toBe(200);
    const myItem = (myList.body.items as Array<{ id: string; proofCount: number }>).find(
      (row) => row.id === paymentAId,
    );
    expect(myItem?.proofCount).toBe(2);

    await waitScanClean(up1.fileId as string);
    const dlBuyer = await api()
      .get(`/api/v1/payments/${paymentAId}/proof-files/${up1.fileId}/download`)
      .set(auth(buyer));
    expect(dlBuyer.status).toBe(200);
    expect(dlBuyer.body.url).toContain('X-Amz-');

    const dlFinance = await api()
      .get(`/api/v1/payments/${paymentAId}/proof-files/${up1.fileId}/download`)
      .set(auth(financeAdmin));
    expect(dlFinance.status).toBe(200);

    expect(
      (
        await api()
          .get(`/api/v1/payments/${paymentAId}/proof-files/${up1.fileId}/download`)
          .set(auth(supplierUser))
      ).status,
    ).toBe(403);
    expect(
      (
        await api()
          .get(`/api/v1/payments/${paymentAId}/proof-files/${up1.fileId}/download`)
          .set(auth(otherBuyer))
      ).status,
    ).toBe(404);
  }, 60_000);
});
