import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { LedgerService } from '../common/ledger/ledger.service';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from '../wallet/wallet.service';
import { ReconciliationService } from './reconciliation.service';

// P4.27 integration - bank statement import, matching suggestions, every
// discrepancy kind, assign/ignore/refund-excess/reverse, CSV report, finance
// gate and the daily reminder. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4r-test-';
const FILE_PREFIX = 'p4r/';
const ACCOUNT_PREFIX = 'p4r-';
const STATEMENT_PREFIX = 'p4r-test-';
const WHEN = new Date('2031-06-15T10:00:00.000Z');

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let wallet: WalletService;
let ledger: LedgerService;
let reconciliation: ReconciliationService;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let buyer: TestUser;
let finance: TestUser;
let opsAdmin: TestUser;

let receivingAccountId: string;
let importId: string;
let statementContent: string;
let runId: string;
let paymentA: string;
let paymentB: string;
let paymentC: string;
let paymentE: string;
let paymentF: string;
let paymentG: string;
let paymentH: string;
let paymentR: string;
let withdrawalW: string;

function makeEmail(): string {
  return `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
}

function ref(prefix: 'PAY' | 'WD' | 'PO'): string {
  return `${prefix}${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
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
    const result = await fn(tx);
    await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
    return result;
  });
}

async function cleanup(): Promise<void> {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: EMAIL_PREFIX } },
    select: { id: true },
  });
  const userIds = users.map((row) => row.id);

  const imports = await prisma.bankStatementImport.findMany({
    where: { fileName: { startsWith: STATEMENT_PREFIX } },
    select: { id: true },
  });
  const importIds = imports.map((row) => row.id);
  const runs = await prisma.reconciliationRun.findMany({
    where: { OR: [{ importId: { in: importIds } }, { ranById: { in: userIds } }] },
    select: { id: true },
  });
  const runIds = runs.map((row) => row.id);
  const items = await prisma.reconciliationItem.findMany({
    where: { runId: { in: runIds } },
    select: { id: true },
  });
  const itemIds = items.map((row) => row.id);

  const payments = await prisma.payment.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const paymentIds = payments.map((row) => row.id);
  const wallets = await prisma.wallet.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const walletIds = wallets.map((row) => row.id);
  const withdrawals = await prisma.withdrawal.findMany({
    where: { walletId: { in: walletIds } },
    select: { id: true },
  });
  const withdrawalIds = withdrawals.map((row) => row.id);

  const originals = await prisma.ledgerTransaction.findMany({
    where: {
      OR: [
        { refType: 'payment', refId: { in: paymentIds } },
        { refType: 'withdrawal', refId: { in: withdrawalIds } },
      ],
    },
    select: { id: true },
  });
  const originalIds = originals.map((row) => row.id);
  const transactions = await prisma.ledgerTransaction.findMany({
    where: {
      OR: [
        { id: { in: originalIds } },
        { refType: 'reversal', refId: { in: originalIds } },
        { refType: 'reconciliation_excess', refId: { in: itemIds } },
        { refType: 'test_deposit', refId: { startsWith: ACCOUNT_PREFIX } },
      ],
    },
    select: { id: true },
  });
  const transactionIds = transactions.map((row) => row.id);
  await withUnlock(async (tx) => {
    await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: transactionIds } } });
    await tx.ledgerTransaction.deleteMany({ where: { id: { in: transactionIds } } });
  });

  await prisma.reconciliationItem.deleteMany({ where: { id: { in: itemIds } } });
  await prisma.reconciliationRun.deleteMany({ where: { id: { in: runIds } } });
  await prisma.bankStatementLine.deleteMany({ where: { importId: { in: importIds } } });
  await prisma.bankStatementImport.deleteMany({ where: { id: { in: importIds } } });
  await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  await prisma.withdrawal.deleteMany({ where: { id: { in: withdrawalIds } } });
  await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
  await prisma.ledgerAccount.deleteMany({
    where: { code: { in: userIds.map((id) => `CUS-${id}`) } },
  });
  await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
  await prisma.receivingAccount.deleteMany({
    where: { accountNoHash: { startsWith: ACCOUNT_PREFIX } },
  });
  await prisma.moneyConservationRun.deleteMany({
    where: { source: { startsWith: 'reconciliation' } },
  });
  await prisma.auditLog.deleteMany({
    where: {
      OR: [
        { actorId: { in: userIds } },
        {
          entityId: {
            in: [...importIds, ...runIds, ...itemIds, ...paymentIds, ...withdrawalIds],
          },
        },
      ],
    },
  });
  await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

describeDb('Bank statement reconciliation (P4.27)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    wallet = app.get(WalletService);
    ledger = app.get(LedgerService);
    reconciliation = app.get(ReconciliationService);

    await cleanup();
    // Stale MISMATCH runs would block withdrawal flows in other specs.
    await prisma.moneyConservationRun.deleteMany({});

    buyer = await createUser(['buyer']);
    finance = await createUser(['admin', 'admin_finance']);
    opsAdmin = await createUser(['admin', 'admin_ops']);

    const account = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        holderName: 'CVC',
        accountNoEnc: 'enc',
        accountNoLast4: '9999',
        accountNoHash: `${ACCOUNT_PREFIX}${randomUUID()}`,
        isDefault: true,
      },
    });
    receivingAccountId = account.id;

    await prisma.wallet.create({ data: { userId: buyer.id } });

    const makePayment = async (amount: number, code: string, status: 'APPROVED' | 'PARTIAL') => {
      const row = await prisma.payment.create({
        data: {
          paymentNo: `CVC-PAY-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`,
          userId: buyer.id,
          purposeType: 'order',
          purposeId: `${ACCOUNT_PREFIX}${randomUUID()}`,
          receivingAccountId,
          amount: new Prisma.Decimal(amount),
          status,
          referenceCode: code,
          confirmedAt: WHEN,
          confirmedById: finance.id,
        },
      });
      return row.id;
    };

    paymentA = await makePayment(5_000_000, ref('PAY'), 'APPROVED');
    paymentB = await makePayment(7_000_000, ref('PAY'), 'APPROVED');
    paymentC = await makePayment(3_000_000, ref('PAY'), 'PARTIAL');
    paymentE = await makePayment(4_000_000, ref('PAY'), 'APPROVED');
    paymentF = await makePayment(2_500_000, ref('PAY'), 'APPROVED');
    paymentG = await makePayment(2_000_000, ref('PAY'), 'APPROVED');
    paymentH = await makePayment(1_234_567, ref('PAY'), 'APPROVED');
    paymentR = await makePayment(5_000_000, ref('PAY'), 'APPROVED');

    const codes = await prisma.payment.findMany({
      where: {
        id: {
          in: [paymentA, paymentB, paymentC, paymentE, paymentF, paymentG, paymentH, paymentR],
        },
      },
      select: { id: true, referenceCode: true },
    });
    const codeOf = (id: string) => codes.find((row) => row.id === id)?.referenceCode as string;

    // Ledger entries for the two payments used by reverse/refund-excess.
    const postPayment = async (paymentId: string, amount: number) =>
      prisma.$transaction((tx) =>
        ledger.post(tx, {
          type: 'PAYMENT',
          refType: 'payment',
          refId: paymentId,
          currency: 'VND',
          createdById: finance.id,
          note: 'P4.27 test payment',
          lines: [
            {
              accountCode: 'CVC-BANK',
              accountName: 'Tiền gửi ngân hàng CVC',
              accountType: 'ASSET',
              side: 'DEBIT',
              amount,
            },
            {
              accountCode: `CUS-${buyer.id}`,
              accountName: 'Ví người dùng',
              accountType: 'LIABILITY',
              side: 'CREDIT',
              amount,
            },
          ],
        }),
      );
    await postPayment(paymentC, 3_000_000);
    await postPayment(paymentR, 5_000_000);
    await wallet.syncCache(buyer.id);

    const file = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId: buyer.id,
        bucket: 'p4r',
        s3Key: `${FILE_PREFIX}${randomUUID()}`,
        purpose: 'withdrawal_proof',
        declaredMime: 'image/png',
        detectedMime: 'image/png',
        sizeBytes: 10,
        status: 'READY',
        scanStatus: 'CLEAN',
        sha256: `sha-${randomUUID()}`,
      },
    });
    const withdrawalCode = ref('WD');
    const withdrawal = await prisma.withdrawal.create({
      data: {
        withdrawalNo: `CVC-WD-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`,
        walletId: (await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } })).id,
        amount: new Prisma.Decimal(1_000_000),
        currency: 'VND',
        status: 'COMPLETED',
        referenceCode: withdrawalCode,
        paidById: finance.id,
        paidAt: WHEN,
        transactionRef: `${ACCOUNT_PREFIX}${randomUUID()}`,
        proofFileObjectId: file.id,
        proofSha256: file.sha256,
      },
    });
    withdrawalW = withdrawal.id;

    const rows = [
      ['2031-06-15', 'CK CVC thanh toan', codeOf(paymentA), '5000000'],
      ['2031-06-15', 'CK CVC thanh toan', codeOf(paymentC), '3500000'],
      ['2031-06-15', 'CK CVC thanh toan', codeOf(paymentE), '4000000'],
      ['2031-06-15', 'CK CVC thanh toan lan 2', codeOf(paymentE), '4000000'],
      ['2031-06-15', 'Chuyen khoan khong ro', '', '1234567'],
      ['2031-06-15', 'CK CVC thanh toan', codeOf(paymentR), '5500000'],
      ['2031-06-15', 'CK CVC thanh toan', codeOf(paymentF), '2000000'],
      ['2031-06-15', 'Rut tien vi', withdrawalCode, '-1000000'],
    ];
    const content = [
      'Ngày,Diễn giải,Mã tham chiếu,Số tiền',
      ...rows.map((row) => row.join(',')),
    ].join('\r\n');
    statementContent = content;

    const imported = await request(app.getHttpServer())
      .post('/api/v1/admin/bank-statements')
      .set({ Authorization: `Bearer ${finance.accessToken}` })
      .send({ fileName: `${STATEMENT_PREFIX}${randomUUID()}.csv`, content });
    expect(imported.status).toBe(201);
    expect(imported.body.totalLines).toBe(rows.length);
    importId = imported.body.id;

    const run = await request(app.getHttpServer())
      .post('/api/v1/admin/reconciliation/runs')
      .set({ Authorization: `Bearer ${finance.accessToken}` })
      .send({ importId });
    expect(run.status).toBe(201);
    runId = run.body.id;
  }, 180_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  it('classifies every discrepancy kind against the statement', async () => {
    const run = await api().get(`/api/v1/admin/reconciliation/runs/${runId}`).set(auth(finance));
    expect(run.status).toBe(200);
    expect(run.body.status).toBe('COMPLETED');
    expect(run.body.summary).toMatchObject({ matched: 3, checkedLines: 8 });
    expect(run.body.counts).toMatchObject({
      MISSING: 3,
      MISMATCH: 2,
      DUPLICATE: 1,
      UNMATCHED: 1,
      WRONG_REFERENCE: 1,
    });

    const items = run.body.items as Array<{
      id: string;
      kind: string;
      refType: string;
      refId: string;
      detail: Record<string, unknown>;
    }>;
    const mismatchC = items.find((item) => item.kind === 'MISMATCH' && item.refId === paymentC);
    expect(mismatchC?.detail).toMatchObject({ reason: 'AMOUNT_MISMATCH' });
    const mismatchR = items.find((item) => item.kind === 'MISMATCH' && item.refId === paymentR);
    expect(mismatchR?.detail).toMatchObject({ reason: 'AMOUNT_MISMATCH' });

    const wrong = items.find((item) => item.kind === 'WRONG_REFERENCE');
    expect(wrong?.detail).toMatchObject({ reason: 'MEMO_NAMES_ANOTHER_DOCUMENT' });
    expect(
      (wrong?.detail.suggestions as Array<{ id: string }>).some(
        (suggestion) => suggestion.id === paymentG,
      ),
    ).toBe(true);

    const missingB = items.find((item) => item.kind === 'MISSING' && item.refId === paymentB);
    expect(missingB?.detail).toMatchObject({ reason: 'APPROVED_WITHOUT_BANK_LINE' });

    // Three lines matched automatically (payment A/E + withdrawal W).
    const lines = await prisma.bankStatementLine.findMany({
      where: { importId, status: 'MATCHED' },
      select: { amount: true, matchedPaymentId: true, matchedWithdrawalId: true },
    });
    expect(lines).toHaveLength(3);
    expect(lines.some((line) => line.matchedWithdrawalId === withdrawalW)).toBe(true);
  });

  it('assigns an unmatched bank line, ignores a missing document, and is finance-only', async () => {
    const run = await api().get(`/api/v1/admin/reconciliation/runs/${runId}`).set(auth(finance));
    const items = run.body.items as Array<{
      id: string;
      kind: string;
      refId: string;
      detail: Record<string, unknown>;
    }>;
    const unmatched = items.find((item) => item.kind === 'UNMATCHED');
    expect(unmatched).toBeTruthy();

    const assigned = await api()
      .post(`/api/v1/admin/reconciliation/items/${unmatched?.id}/assign`)
      .set(auth(finance))
      .send({
        bankLineId: unmatched?.detail.bankLineId,
        targetType: 'payment',
        targetId: paymentH,
        note: 'Khớp tay theo nội dung',
      });
    expect(assigned.status).toBe(200);
    expect(assigned.body.status).toBe('RESOLVED');
    expect(assigned.body.detail.resolution).toMatchObject({ action: 'assign' });

    const line = await prisma.bankStatementLine.findUniqueOrThrow({
      where: { id: String(unmatched?.detail.bankLineId) },
    });
    expect(line.status).toBe('MATCHED');
    expect(line.matchedPaymentId).toBe(paymentH);
    // The MISSING item for the same payment is resolved by the assignment.
    expect(
      await prisma.reconciliationItem.count({
        where: { runId, refId: paymentH, status: 'OPEN' },
      }),
    ).toBe(0);

    const missingB = items.find((item) => item.kind === 'MISSING' && item.refId === paymentB);
    const ignored = await api()
      .post(`/api/v1/admin/reconciliation/items/${missingB?.id}/ignore`)
      .set(auth(finance))
      .send({ reason: 'Khách báo chuyển khoản tuần sau' });
    expect(ignored.status).toBe(200);
    expect(ignored.body.status).toBe('IGNORED');

    expect((await api().get('/api/v1/admin/reconciliation/runs').set(auth(opsAdmin))).status).toBe(
      403,
    );
    expect((await api().get('/api/v1/admin/reconciliation/runs').set(auth(buyer))).status).toBe(
      403,
    );
    expect((await api().get('/api/v1/admin/bank-statements').set(auth(opsAdmin))).status).toBe(403);
  });

  it('refunds an overpayment to the payer wallet', async () => {
    const run = await api().get(`/api/v1/admin/reconciliation/runs/${runId}`).set(auth(finance));
    const items = run.body.items as Array<{ id: string; kind: string; refId: string }>;
    const mismatch = items.find((item) => item.kind === 'MISMATCH' && item.refId === paymentC);
    expect(mismatch).toBeTruthy();

    const before = await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } });
    const refunded = await api()
      .post(`/api/v1/admin/reconciliation/items/${mismatch?.id}/refund-excess`)
      .set(auth(finance))
      .send({ reason: 'Hoàn phần chuyển thừa' });
    expect(refunded.status).toBe(200);
    expect(refunded.body.status).toBe('RESOLVED');
    expect(refunded.body.detail.resolution).toMatchObject({
      action: 'refund_excess',
      excess: '500000.00',
    });

    const after = await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } });
    expect(Number(after.balance) - Number(before.balance)).toBe(500_000);

    const excess = await prisma.ledgerTransaction.findFirstOrThrow({
      where: { refType: 'reconciliation_excess', refId: mismatch?.id },
      include: { entries: { include: { account: { select: { code: true } } } } },
    });
    expect(excess.entries).toHaveLength(2);
    const debit = excess.entries.find((entry) => entry.side === 'DEBIT');
    const credit = excess.entries.find((entry) => entry.side === 'CREDIT');
    expect(debit?.account.code).toBe('CVC-BANK');
    expect(credit?.account.code).toBe(`CUS-${buyer.id}`);
    expect(Number(credit?.amount)).toBe(500_000);
  });

  it('reverses a wrong approval with a mirrored ledger transaction', async () => {
    const run = await api().get(`/api/v1/admin/reconciliation/runs/${runId}`).set(auth(finance));
    const items = run.body.items as Array<{ id: string; kind: string; refId: string }>;
    const mismatch = items.find((item) => item.kind === 'MISMATCH' && item.refId === paymentR);
    expect(mismatch).toBeTruthy();

    const before = await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } });
    const original = await prisma.ledgerTransaction.findFirstOrThrow({
      where: { refType: 'payment', refId: paymentR },
      include: { entries: { include: { account: { select: { code: true } } } } },
    });

    const reversed = await api()
      .post(`/api/v1/admin/reconciliation/items/${mismatch?.id}/reverse`)
      .set(auth(finance))
      .send({ reason: 'Duyệt nhầm, tiền chưa về' });
    expect(reversed.status).toBe(200);
    expect(reversed.body.status).toBe('RESOLVED');
    expect(reversed.body.detail.resolution).toMatchObject({ action: 'reverse' });
    const reversalId = reversed.body.reversalTransactionId as string;
    expect(reversalId).toBeTruthy();

    const reversal = await prisma.ledgerTransaction.findUniqueOrThrow({
      where: { id: reversalId },
      include: { entries: { include: { account: { select: { code: true } } } } },
    });
    expect(reversal.refType).toBe('reversal');
    expect(reversal.refId).toBe(original.id);
    expect(reversal.entries).toHaveLength(2);
    const debit = reversal.entries.find((entry) => entry.side === 'DEBIT');
    const credit = reversal.entries.find((entry) => entry.side === 'CREDIT');
    expect(debit?.account.code).toBe(`CUS-${buyer.id}`);
    expect(credit?.account.code).toBe('CVC-BANK');
    expect(Number(debit?.amount)).toBe(5_000_000);

    // The original entries are untouched and the document is closed.
    const untouched = await prisma.ledgerEntry.findMany({
      where: { transactionId: original.id },
    });
    expect(untouched).toHaveLength(2);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentR } });
    expect(payment.status).toBe('REJECTED');

    const after = await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } });
    expect(Number(before.balance) - Number(after.balance)).toBe(5_000_000);
  });

  it('exports the reconciliation report and reminds finance daily', async () => {
    const csv = await api()
      .get(`/api/v1/admin/reconciliation/runs/${runId}/report?format=csv`)
      .set(auth(finance));
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('cvc-reconciliation-');
    expect(csv.text).toContain('Loại lệch');
    expect(csv.text).toContain('MISMATCH');
    expect(csv.text).toContain('APPROVED_WITHOUT_BANK_LINE');

    const json = await api()
      .get(`/api/v1/admin/reconciliation/runs/${runId}/report?format=json`)
      .set(auth(finance));
    expect(json.status).toBe(200);
    expect(json.body.items.length).toBeGreaterThan(0);

    const reminder = await reconciliation.dailyReminder();
    expect(reminder.openItems).toBeGreaterThan(0);
    expect(reminder.sent).toBeGreaterThan(0);
    expect(
      await prisma.notification.count({
        where: { userId: finance.id, event: 'reconciliation.daily_reminder' },
      }),
    ).toBeGreaterThan(0);
  });

  it('rejects re-importing the same statement file', async () => {
    const statement = await prisma.bankStatementImport.findUniqueOrThrow({
      where: { id: importId },
      select: { fileName: true },
    });
    const duplicate = await api()
      .post('/api/v1/admin/bank-statements')
      .set(auth(finance))
      .send({ fileName: statement.fileName, content: statementContent });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('BANK_STATEMENT_DUPLICATE');
  });
});
