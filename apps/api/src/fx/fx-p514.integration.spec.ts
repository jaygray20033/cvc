import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { ConservationService } from '../common/ledger/conservation.service';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';

// P5.14 integration — Manual international / CNY settlements & two-person approved exchange rates (D6).
// Verifies:
// 1. Two-person manual ExchangeRate entry + approval (records who entered & when, who approved & when;
//    blocks self-approval and unapproved rate usage; role/group gates).
// 2. Real S3 voucher upload (PNG + PDF), quote amount math verification, anti-duplicate ref & sha256,
//    5-item manual reconciliation checklist, 2-person reconciliation above threshold, immutable voucher
//    DB triggers, and balanced multi-currency ledger postings (CNY and VND balanced independently).
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p514-test-';
const EXT_REF_PREFIX = 'FX-P514-';

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let filesService: FilesService;
let conservationService: ConservationService;

let finance1: TestUser;
let finance2: TestUser;
let opsAdmin: TestUser;
let buyer: TestUser;
let supplierId: string;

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
    const val = (x + y + seed) % 20 < 5 ? 25 : 235;
    raw[i] = val;
    raw[i + 1] = (val + seed) % 256;
    raw[i + 2] = val;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

function makePdfBuffer(tag: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n% voucher-${tag}\n%%EOF\n`,
    'utf8',
  );
}

async function cleanup(): Promise<void> {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: EMAIL_PREFIX } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);

  const suppliers = await prisma.supplier.findMany({
    where: { name: { startsWith: 'P514 Guangzhou Supplier ' } },
    select: { id: true },
  });
  const supplierIds = suppliers.map((s) => s.id);

  const settlements = await prisma.internationalSettlement.findMany({
    where: {
      OR: [{ externalRef: { startsWith: EXT_REF_PREFIX } }, { createdById: { in: userIds } }],
    },
    select: { id: true },
  });
  const settlementIds = settlements.map((s) => s.id);

  const ledgerTxs = await prisma.ledgerTransaction.findMany({
    where: {
      refType: { in: ['fx_settlement_base', 'fx_settlement_quote'] },
      refId: { in: settlementIds },
    },
    select: { id: true },
  });
  const ledgerTxIds = ledgerTxs.map((t) => t.id);

  await withUnlock(async (tx) => {
    if (ledgerTxIds.length > 0) {
      await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: ledgerTxIds } } });
      await tx.ledgerTransaction.deleteMany({ where: { id: { in: ledgerTxIds } } });
    }
    if (settlementIds.length > 0) {
      await tx.internationalSettlementFile.deleteMany({
        where: { settlementId: { in: settlementIds } },
      });
      await tx.internationalSettlement.deleteMany({ where: { id: { in: settlementIds } } });
    }
  });

  if (supplierIds.length > 0) {
    await prisma.ledgerAccount.deleteMany({
      where: { code: { in: supplierIds.map((id) => `SUP-CNY-${id}`) } },
    });
    await prisma.supplier.deleteMany({ where: { id: { in: supplierIds } } });
  }

  if (userIds.length > 0) {
    await prisma.exchangeRate.deleteMany({ where: { createdById: { in: userIds } } });
    await prisma.fileObject.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

describeDb('Manual international / CNY settlements & two-person FX rates (P5.14)', () => {
  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    filesService = app.get(FilesService);
    conservationService = app.get(ConservationService);

    await cleanup();
    await prisma.moneyConservationRun.deleteMany({});

    finance1 = await createUser(['admin', 'admin_finance']);
    finance2 = await createUser(['admin', 'admin_finance']);
    opsAdmin = await createUser(['admin', 'admin_ops']);
    buyer = await createUser(['buyer']);

    const supplier = await prisma.supplier.create({
      data: {
        name: `P514 Guangzhou Supplier ${Date.now()}`,
        contactName: 'Guangzhou Textile Co., Ltd.',
        status: 'ACTIVE',
      },
    });
    supplierId = supplier.id;
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function uploadVoucher(
    uploader: TestUser,
    kind: 'png' | 'pdf',
    seed: number,
  ): Promise<string> {
    const buffer =
      kind === 'png' ? await makePngBuffer(seed) : makePdfBuffer(`${seed}-${randomUUID()}`);
    const mime = kind === 'png' ? 'image/png' : 'application/pdf';
    const presign = await api()
      .post('/api/v1/files/presign')
      .set(auth(uploader))
      .send({ purpose: 'fx_voucher', mime, sizeBytes: buffer.length })
      .expect(200);

    const putRes = await fetch(presign.body.uploadUrl as string, {
      method: 'PUT',
      headers: { 'Content-Type': mime },
      body: new Uint8Array(buffer),
    });
    expect(putRes.ok).toBe(true);

    const fileId = presign.body.fileId as string;
    await api().post(`/api/v1/files/${fileId}/confirm`).set(auth(uploader)).expect(200);
    await filesService.postProcessById(fileId);
    return fileId;
  }

  let approvedRateId: string;
  let pendingRateId: string;

  it('enforces two-person manual ExchangeRate entry & approval and role gates', async () => {
    // Non-finance roles cannot propose or list admin FX rates
    await api()
      .post('/api/v1/admin/fx-rates')
      .set(auth(opsAdmin))
      .send({ baseCode: 'CNY', quoteCode: 'VND', rate: 3580 })
      .expect(403);
    await api().get('/api/v1/admin/fx-rates').set(auth(buyer)).expect(403);

    // Finance #1 enters locked CNY/VND rate
    const effectiveAt = new Date(Date.now() - 60_000).toISOString();
    const proposed = await api()
      .post('/api/v1/admin/fx-rates')
      .set(auth(finance1))
      .send({
        baseCode: 'CNY',
        quoteCode: 'VND',
        rate: 3585.5,
        effectiveAt,
        note: 'Tỷ giá chốt thanh toán lô vải Quảng Châu',
      })
      .expect(201);

    expect(proposed.body.status).toBe('PENDING');
    expect(proposed.body.createdById).toBe(finance1.id);
    expect(proposed.body.enteredAt).toBeTruthy();
    expect(proposed.body.approvedById).toBeNull();
    approvedRateId = proposed.body.id as string;

    const duplicate = await api()
      .post('/api/v1/admin/fx-rates')
      .set(auth(finance1))
      .send({ baseCode: 'CNY', quoteCode: 'VND', rate: 3600, effectiveAt })
      .expect(409);
    expect(duplicate.body.code).toBe('DUPLICATE_FX_EFFECTIVE_TIME');

    // Self-approval by the same admin is strictly rejected
    const selfApprove = await api()
      .post(`/api/v1/admin/fx-rates/${approvedRateId}/approve`)
      .set(auth(finance1))
      .send({ note: 'Tự duyệt' });
    expect(selfApprove.status).toBe(409);
    expect(selfApprove.body.code).toBe('FX_RATE_SECOND_APPROVER_REQUIRED');

    // Create a second rate that stays PENDING (and a third that gets REJECTED) to test guards
    const secondRate = await api()
      .post('/api/v1/admin/fx-rates')
      .set(auth(finance1))
      .send({
        baseCode: 'CNY',
        quoteCode: 'VND',
        rate: 3600,
        effectiveAt: new Date(Date.now() - 120_000).toISOString(),
      })
      .expect(201);
    pendingRateId = secondRate.body.id as string;

    const toReject = await api()
      .post('/api/v1/admin/fx-rates')
      .set(auth(finance1))
      .send({
        baseCode: 'CNY',
        quoteCode: 'VND',
        rate: 3999,
        effectiveAt: new Date(Date.now() - 180_000).toISOString(),
      })
      .expect(201);
    const rejected = await api()
      .post(`/api/v1/admin/fx-rates/${toReject.body.id}/reject`)
      .set(auth(finance2))
      .send({ reason: 'Nhập nhầm tỷ giá' })
      .expect(200);
    expect(rejected.body.status).toBe('REJECTED');
    expect(rejected.body.rejectedById).toBe(finance2.id);

    // Finance #2 approves the valid CNY/VND rate
    const approved = await api()
      .post(`/api/v1/admin/fx-rates/${approvedRateId}/approve`)
      .set(auth(finance2))
      .send({ note: 'Đã đối chiếu phiếu chốt tỷ giá' })
      .expect(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.createdById).toBe(finance1.id);
    expect(approved.body.approvedById).toBe(finance2.id);
    expect(approved.body.approvedAt).toBeTruthy();

    const filtered = await api()
      .get('/api/v1/admin/fx-rates')
      .query({ baseCode: 'CNY', quoteCode: 'VND', status: 'APPROVED' })
      .set(auth(finance2))
      .expect(200);
    expect(filtered.body.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: approvedRateId })]),
    );
    for (const action of ['approve', 'reject']) {
      await api()
        .post(`/api/v1/admin/fx-rates/${approvedRateId}/${action}`)
        .set(auth(finance2))
        .send({ reason: 'Kiểm tra tỷ giá đã duyệt' })
        .expect(409);
      await api()
        .post(`/api/v1/admin/fx-rates/nonexistent-rate/${action}`)
        .set(auth(finance2))
        .send({ reason: 'Tỷ giá không tồn tại' })
        .expect(404);
    }

    // Authenticated users can read the active approved rate
    const active = await api()
      .get('/api/v1/fx-rates/active?baseCode=CNY&quoteCode=VND')
      .set(auth(buyer))
      .expect(200);
    expect(active.body.id).toBe(approvedRateId);
    expect(active.body.rate).toBe('3585.5');
  });

  it('rejects foreign or missing vouchers and permits rejection before any ledger posting', async () => {
    const ownerVoucher = await uploadVoucher(finance1, 'png', 31);
    const anotherVoucher = await uploadVoucher(finance2, 'png', 32);
    const settlementInput = {
      direction: 'INBOUND',
      exchangeRateId: approvedRateId,
      foreignAmount: 100,
      externalRef: `${EXT_REF_PREFIX}${randomUUID().slice(0, 8)}-REJECT`,
      transferredAt: new Date().toISOString(),
      fileObjectIds: [ownerVoucher],
      supplierId,
    };
    const endpoint = '/api/v1/admin/fx-settlements';
    const missingId = 'c' + randomUUID().replaceAll('-', '').slice(0, 24);
    for (const [overrides, status] of [
      [{ exchangeRateId: missingId }, 404],
      [{ feeCurrency: 'USD', feeAmount: 10 }, 400],
      [{ fileObjectIds: [missingId] }, 404],
      [{ fileObjectIds: [anotherVoucher] }, 403],
    ] as const) {
      await api()
        .post(endpoint)
        .set(auth(finance1))
        .send({ ...settlementInput, ...overrides })
        .expect(status);
    }

    const created = await api()
      .post(endpoint)
      .set(auth(finance1))
      .send(settlementInput)
      .expect(201);
    const id: string = created.body.id;
    const listed = await api()
      .get(endpoint)
      .set(auth(finance2))
      .query({ status: 'PENDING_APPROVAL', baseCurrency: 'CNY', supplierId })
      .expect(200);
    expect(listed.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ id })]));
    await api()
      .get(`${endpoint}/${id}/files/${anotherVoucher}/download`)
      .set(auth(finance2))
      .expect(404);
    await api().get(`${endpoint}/nonexistent-settlement`).set(auth(finance2)).expect(404);

    const reject = () =>
      api()
        .post(`${endpoint}/${id}/reject`)
        .set(auth(finance2))
        .send({ reason: 'Nội dung chứng từ không khớp giao dịch' });
    const rejected = await reject().expect(200);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      baseLedgerTxId: null,
      quoteLedgerTxId: null,
    });
    await reject().expect(409);
  });

  it('records CNY + VND manual settlement with immutable vouchers and balances ledger per currency', async () => {
    const pngVoucherId = await uploadVoucher(finance1, 'png', 11);
    const pdfVoucherId = await uploadVoucher(finance1, 'pdf', 12);
    const extRef = `${EXT_REF_PREFIX}${randomUUID().slice(0, 8).toUpperCase()}`;

    // 1. Unapproved rate cannot be used
    const unapprovedRes = await api()
      .post('/api/v1/admin/fx-settlements')
      .set(auth(finance1))
      .send({
        direction: 'OUTBOUND',
        exchangeRateId: pendingRateId,
        foreignAmount: 10_000,
        externalRef: `${extRef}-UNAPP`,
        transferredAt: new Date().toISOString(),
        fileObjectIds: [pngVoucherId],
      });
    expect(unapprovedRes.status).toBe(409);
    expect(unapprovedRes.body.code).toBe('FX_RATE_NOT_APPROVED');

    // 2. Wrong quoteAmount math is rejected (10,000 * 3585.5 = 35,855,000, not 34,000,000)
    const wrongMath = await api()
      .post('/api/v1/admin/fx-settlements')
      .set(auth(finance1))
      .send({
        direction: 'OUTBOUND',
        exchangeRateId: approvedRateId,
        foreignAmount: 10_000,
        quoteAmount: 34_000_000,
        externalRef: `${extRef}-BADMATH`,
        transferredAt: new Date().toISOString(),
        fileObjectIds: [pngVoucherId],
      });
    expect(wrongMath.status).toBe(400);
    expect(wrongMath.body.code).toBe('FX_QUOTE_AMOUNT_MISMATCH');

    // 3. Valid CNY settlement creation (20,000 CNY @ 3,585.5 = 71,710,000 VND + 150,000 VND fee — above 50M dual-approval threshold)
    const created = await api()
      .post('/api/v1/admin/fx-settlements')
      .set(auth(finance1))
      .send({
        direction: 'OUTBOUND',
        exchangeRateId: approvedRateId,
        foreignAmount: 20_000,
        quoteAmount: 71_710_000,
        feeAmount: 150_000,
        feeCurrency: 'VND',
        externalRef: extRef,
        transferredAt: new Date().toISOString(),
        fileObjectIds: [pngVoucherId, pdfVoucherId],
        voucherKind: 'REMITTANCE_SLIP',
        supplierId,
        counterpartyName: 'Guangzhou Textile Co., Ltd.',
        note: 'Thanh toán đợt 1 hợp đồng vải dệt kim CNY',
      })
      .expect(201);

    const settlementId = created.body.id as string;
    expect(created.body.status).toBe('PENDING_APPROVAL');
    expect(created.body.baseCurrency).toBe('CNY');
    expect(created.body.quoteCurrency).toBe('VND');
    expect(created.body.foreignAmount).toBe('20000.00');
    expect(created.body.quoteAmount).toBe('71710000.00');
    expect(created.body.feeAmount).toBe('150000.00');
    expect(created.body.feeCurrency).toBe('VND');
    expect(created.body.lockedRate).toBe('3585.5');
    expect(created.body.files).toHaveLength(2);

    // 4. Duplicate externalRef or reusing the same voucher file is rejected
    const freshVoucherId = await uploadVoucher(finance1, 'png', 19);
    const dupRef = await api()
      .post('/api/v1/admin/fx-settlements')
      .set(auth(finance1))
      .send({
        direction: 'OUTBOUND',
        exchangeRateId: approvedRateId,
        foreignAmount: 1000,
        externalRef: extRef,
        transferredAt: new Date().toISOString(),
        fileObjectIds: [freshVoucherId],
      });
    expect(dupRef.status).toBe(409);
    expect(dupRef.body.code).toBe('DUPLICATE_FX_EXTERNAL_REF');

    const dupFile = await api()
      .post('/api/v1/admin/fx-settlements')
      .set(auth(finance1))
      .send({
        direction: 'OUTBOUND',
        exchangeRateId: approvedRateId,
        foreignAmount: 1000,
        externalRef: `${extRef}-DUPFILE`,
        transferredAt: new Date().toISOString(),
        fileObjectIds: [pngVoucherId],
      });
    expect(dupFile.status).toBe(409);
    expect(dupFile.body.code).toBe('DUPLICATE_VOUCHER_FILE');

    // 5. Detail & presigned voucher download work for finance admin
    const detail = await api()
      .get(`/api/v1/admin/fx-settlements/${settlementId}`)
      .set(auth(finance2))
      .expect(200);
    expect(detail.body.files[0].downloadUrl).toContain('http');

    const dl = await api()
      .get(`/api/v1/admin/fx-settlements/${settlementId}/files/${pdfVoucherId}/download`)
      .set(auth(finance2))
      .expect(200);
    expect(dl.body.url).toContain('http');

    // 6. Incomplete checklist rejected (400) & creator cannot self-reconcile above 20M threshold (409)
    const badChecklist = await api()
      .post(`/api/v1/admin/fx-settlements/${settlementId}/reconcile`)
      .set(auth(finance2))
      .send({
        checklist: {
          matchedVoucher: true,
          matchedLockedRate: true,
          matchedForeignAmount: false,
          matchedQuoteAmount: true,
          matchedCounterparty: true,
        },
      });
    expect(badChecklist.status).toBe(400);
    expect(badChecklist.body.code).toBe('FX_CHECKLIST_INCOMPLETE');

    const fullChecklist = {
      matchedVoucher: true,
      matchedLockedRate: true,
      matchedForeignAmount: true,
      matchedQuoteAmount: true,
      matchedCounterparty: true,
    };
    const selfReconcile = await api()
      .post(`/api/v1/admin/fx-settlements/${settlementId}/reconcile`)
      .set(auth(finance1))
      .send({ checklist: fullChecklist });
    expect(selfReconcile.status).toBe(409);
    expect(selfReconcile.body.code).toBe('FX_SECOND_APPROVER_REQUIRED');

    // 7. Finance #2 reconciles -> posts balanced CNY transaction AND balanced VND transaction
    const reconciled = await api()
      .post(`/api/v1/admin/fx-settlements/${settlementId}/reconcile`)
      .set(auth(finance2))
      .send({ checklist: fullChecklist, note: 'Đã khớp chứng từ chuyển tiền quốc tế CNY' })
      .expect(200);

    expect(reconciled.body.status).toBe('RECONCILED');
    expect(reconciled.body.reconciledById).toBe(finance2.id);
    expect(reconciled.body.baseLedgerTxId).toBeTruthy();
    expect(reconciled.body.quoteLedgerTxId).toBeTruthy();

    const [baseTx, quoteTx] = await Promise.all([
      prisma.ledgerTransaction.findUniqueOrThrow({
        where: { id: reconciled.body.baseLedgerTxId as string },
        include: { entries: { include: { account: true } } },
      }),
      prisma.ledgerTransaction.findUniqueOrThrow({
        where: { id: reconciled.body.quoteLedgerTxId as string },
        include: { entries: { include: { account: true } } },
      }),
    ]);

    expect(baseTx.currency).toBe('CNY');
    const cnyDebit = baseTx.entries
      .filter((e) => e.side === 'DEBIT')
      .reduce((acc, e) => acc.plus(e.amount), new Prisma.Decimal(0));
    const cnyCredit = baseTx.entries
      .filter((e) => e.side === 'CREDIT')
      .reduce((acc, e) => acc.plus(e.amount), new Prisma.Decimal(0));
    expect(cnyDebit.toFixed(2)).toBe('20000.00');
    expect(cnyCredit.toFixed(2)).toBe('20000.00');

    expect(quoteTx.currency).toBe('VND');
    const vndDebit = quoteTx.entries
      .filter((e) => e.side === 'DEBIT')
      .reduce((acc, e) => acc.plus(e.amount), new Prisma.Decimal(0));
    const vndCredit = quoteTx.entries
      .filter((e) => e.side === 'CREDIT')
      .reduce((acc, e) => acc.plus(e.amount), new Prisma.Decimal(0));
    // 71,710,000 VND principal + 150,000 VND fee = 71,860,000 VND
    expect(vndDebit.toFixed(2)).toBe('71860000.00');
    expect(vndCredit.toFixed(2)).toBe('71860000.00');

    // 8. Trial balance endpoint & ConservationService confirm EVERY currency is balanced independently
    const tbAll = await api()
      .get('/api/v1/admin/ledger/trial-balance')
      .set(auth(finance1))
      .expect(200);
    expect(tbAll.body.balanced).toBe(true);
    const byCurrency = tbAll.body.byCurrency as Array<{
      currency: string;
      debitTotal: string;
      creditTotal: string;
      balanced: boolean;
    }>;
    const cnyRow = byCurrency.find((row) => row.currency === 'CNY');
    const vndRow = byCurrency.find((row) => row.currency === 'VND');
    expect(cnyRow).toBeDefined();
    expect(cnyRow?.balanced).toBe(true);
    expect(cnyRow?.debitTotal).toBe(cnyRow?.creditTotal);
    expect(vndRow).toBeDefined();
    expect(vndRow?.balanced).toBe(true);
    expect(vndRow?.debitTotal).toBe(vndRow?.creditTotal);

    const tbCnyOnly = await api()
      .get('/api/v1/admin/ledger/trial-balance?currency=CNY')
      .set(auth(finance1))
      .expect(200);
    expect(tbCnyOnly.body.balanced).toBe(true);
    expect(tbCnyOnly.body.byCurrency).toHaveLength(1);
    expect(tbCnyOnly.body.byCurrency[0].currency).toBe('CNY');

    const conservation = await conservationService.run({ source: 'p514-test' });
    expect(conservation.status).toBe('OK');

    // 9. DB trigger prevents modifying or deleting stored FX voucher rows
    const voucherFileRow = await prisma.internationalSettlementFile.findFirstOrThrow({
      where: { settlementId },
    });
    await expect(
      prisma.internationalSettlementFile.delete({ where: { id: voucherFileRow.id } }),
    ).rejects.toThrow(/FX_VOUCHER_IMMUTABLE/);
  }, 60_000);
});
