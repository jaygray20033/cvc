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

// P4.28 integration - cash-flow/payables/fee/held reports and per-user
// statements must equal the ledger totals they are derived from; CSV/XLSX/PDF
// exports work and the endpoints are finance-only. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4r28-test-';
const REF_PREFIX = 'p4r28-';
const ACCOUNT_PREFIX = 'p4r28-';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let ledger: LedgerService;
let wallet: WalletService;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let buyer: TestUser;
let finance: TestUser;
let opsAdmin: TestUser;
let supplierCode: string;
let revenueCode: string;
let expenseCode: string;
let periodFrom: string;
let periodTo: string;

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
  const wallets = await prisma.wallet.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  const walletIds = wallets.map((row) => row.id);

  const transactions = await prisma.ledgerTransaction.findMany({
    where: { refType: 'report_test' },
    select: { id: true },
  });
  const transactionIds = transactions.map((row) => row.id);
  await withUnlock(async (tx) => {
    await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: transactionIds } } });
    await tx.ledgerTransaction.deleteMany({ where: { id: { in: transactionIds } } });
  });

  await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
  await prisma.ledgerAccount.deleteMany({
    where: {
      OR: [
        { code: { in: userIds.map((id) => `CUS-${id}`) } },
        { code: { startsWith: ACCOUNT_PREFIX } },
      ],
    },
  });
  await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

describeDb('Finance reports (P4.28)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    ledger = app.get(LedgerService);
    wallet = app.get(WalletService);

    await cleanup();
    await prisma.moneyConservationRun.deleteMany({});

    buyer = await createUser(['buyer']);
    finance = await createUser(['admin', 'admin_finance']);
    opsAdmin = await createUser(['admin', 'admin_ops']);

    supplierCode = `${ACCOUNT_PREFIX}supplier-${randomUUID().slice(0, 8)}`;
    revenueCode = `${ACCOUNT_PREFIX}fee-${randomUUID().slice(0, 8)}`;
    expenseCode = `${ACCOUNT_PREFIX}expense-${randomUUID().slice(0, 8)}`;

    await prisma.wallet.create({ data: { userId: buyer.id } });

    const post = (
      type: 'DEPOSIT' | 'PAYOUT' | 'FEE' | 'REFUND' | 'OTHER',
      lines: Array<{
        code: string;
        name: string;
        accountType: 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE';
        side: 'DEBIT' | 'CREDIT';
        amount: number;
      }>,
    ) =>
      prisma.$transaction((tx) =>
        ledger.post(tx, {
          type,
          refType: 'report_test',
          refId: `${REF_PREFIX}${randomUUID()}`,
          currency: 'VND',
          createdById: finance.id,
          note: 'P4.28 report fixture',
          lines: lines.map((line) => ({
            accountCode: line.code,
            accountName: line.name,
            accountType: line.accountType,
            side: line.side,
            amount: line.amount,
          })),
        }),
      );

    const bank = (side: 'DEBIT' | 'CREDIT', amount: number) => ({
      code: 'CVC-BANK',
      name: 'Tiền gửi ngân hàng CVC',
      accountType: 'ASSET' as const,
      side,
      amount,
    });
    const customer = (side: 'DEBIT' | 'CREDIT', amount: number) => ({
      code: `CUS-${buyer.id}`,
      name: 'Ví người dùng',
      accountType: 'LIABILITY' as const,
      side,
      amount,
    });
    const supplier = (side: 'DEBIT' | 'CREDIT', amount: number) => ({
      code: supplierCode,
      name: 'Phải trả nhà cung cấp test',
      accountType: 'LIABILITY' as const,
      side,
      amount,
    });
    const revenue = (side: 'DEBIT' | 'CREDIT', amount: number) => ({
      code: revenueCode,
      name: 'Doanh thu phí test',
      accountType: 'REVENUE' as const,
      side,
      amount,
    });
    const expense = (side: 'DEBIT' | 'CREDIT', amount: number) => ({
      code: expenseCode,
      name: 'Chi phí test',
      accountType: 'EXPENSE' as const,
      side,
      amount,
    });

    await post('DEPOSIT', [bank('DEBIT', 10_000_000), customer('CREDIT', 10_000_000)]);
    await post('OTHER', [expense('DEBIT', 3_000_000), supplier('CREDIT', 3_000_000)]);
    await post('PAYOUT', [supplier('DEBIT', 1_000_000), bank('CREDIT', 1_000_000)]);
    await post('FEE', [bank('DEBIT', 500_000), revenue('CREDIT', 500_000)]);
    await post('REFUND', [customer('DEBIT', 1_000_000), bank('CREDIT', 1_000_000)]);

    await wallet.syncCache(buyer.id);
    await prisma.wallet.update({
      where: { userId: buyer.id },
      data: { heldBalance: new Prisma.Decimal(500_000) },
    });

    const from = new Date(Date.now() - 3600_000);
    const to = new Date(Date.now() + 3600_000);
    periodFrom = from.toISOString();
    periodTo = to.toISOString();
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());
  const query = () => `from=${encodeURIComponent(periodFrom)}&to=${encodeURIComponent(periodTo)}`;

  async function expectedTotals() {
    const bank = await prisma.ledgerEntry.findMany({
      where: {
        account: { code: 'CVC-BANK' },
        createdAt: { gte: new Date(periodFrom), lte: new Date(periodTo) },
      },
      select: { side: true, amount: true },
    });
    let moneyIn = new Prisma.Decimal(0);
    let moneyOut = new Prisma.Decimal(0);
    for (const entry of bank) {
      if (entry.side === 'DEBIT') moneyIn = moneyIn.plus(entry.amount);
      else moneyOut = moneyOut.plus(entry.amount);
    }
    const revenue = await prisma.ledgerEntry.findMany({
      where: {
        account: { type: 'REVENUE' },
        createdAt: { gte: new Date(periodFrom), lte: new Date(periodTo) },
      },
      select: { side: true, amount: true },
    });
    let fee = new Prisma.Decimal(0);
    for (const entry of revenue) {
      fee = entry.side === 'CREDIT' ? fee.plus(entry.amount) : fee.minus(entry.amount);
    }
    const payable = await prisma.ledgerEntry.groupBy({
      by: ['side'],
      where: { account: { code: { startsWith: 'SUP-' } } },
      _sum: { amount: true },
    });
    let payableTotal = new Prisma.Decimal(0);
    for (const row of payable) {
      const amount = row._sum.amount ?? new Prisma.Decimal(0);
      payableTotal = row.side === 'CREDIT' ? payableTotal.plus(amount) : payableTotal.minus(amount);
    }
    const held = await prisma.wallet.aggregate({ _sum: { heldBalance: true } });
    const liabilities = await prisma.ledgerEntry.groupBy({
      by: ['side'],
      where: { account: { code: { startsWith: 'CUS-' } } },
      _sum: { amount: true },
    });
    let liabilityTotal = new Prisma.Decimal(0);
    for (const row of liabilities) {
      const amount = row._sum.amount ?? new Prisma.Decimal(0);
      liabilityTotal =
        row.side === 'CREDIT' ? liabilityTotal.plus(amount) : liabilityTotal.minus(amount);
    }
    return {
      moneyIn: moneyIn.toFixed(2),
      moneyOut: moneyOut.toFixed(2),
      net: moneyIn.minus(moneyOut).toFixed(2),
      fee: fee.toFixed(2),
      payable: payableTotal.toFixed(2),
      held: (held._sum.heldBalance ?? new Prisma.Decimal(0)).toFixed(2),
      liabilities: liabilityTotal.toFixed(2),
    };
  }

  it('matches cash-flow, fee, payable and held totals to the ledger', async () => {
    const expected = await expectedTotals();
    const res = await api().get(`/api/v1/admin/reports/cashflow?${query()}`).set(auth(finance));
    expect(res.status).toBe(200);
    expect(res.body.cashflow.moneyIn).toBe(expected.moneyIn);
    expect(res.body.cashflow.moneyOut).toBe(expected.moneyOut);
    expect(res.body.cashflow.net).toBe(expected.net);
    expect(res.body.feeRevenue.total).toBe(expected.fee);
    expect(res.body.supplierPayables.total).toBe(expected.payable);
    expect(res.body.heldMoney.total).toBe(expected.held);
    expect(res.body.userLiabilities.total).toBe(expected.liabilities);

    const byTypeIn = res.body.cashflow.byType.reduce(
      (sum: number, row: { moneyIn: string }) => sum + Number(row.moneyIn),
      0,
    );
    const byTypeOut = res.body.cashflow.byType.reduce(
      (sum: number, row: { moneyOut: string }) => sum + Number(row.moneyOut),
      0,
    );
    expect(byTypeIn.toFixed(2)).toBe(expected.moneyIn);
    expect(byTypeOut.toFixed(2)).toBe(expected.moneyOut);

    const payables = await api()
      .get(`/api/v1/admin/reports/payables?${query()}`)
      .set(auth(finance));
    expect(payables.status).toBe(200);
    expect(payables.body.supplierPayables.total).toBe(expected.payable);
    expect(payables.body.heldMoney.total).toBe(expected.held);
  });

  it('builds a per-user statement from wallet ledger entries', async () => {
    const res = await api()
      .get(`/api/v1/admin/reports/user-statement/${buyer.id}?${query()}`)
      .set(auth(finance));
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(buyer.id);
    expect(res.body.openingBalance).toBe('0.00');
    expect(res.body.totalIn).toBe('10000000.00');
    expect(res.body.totalOut).toBe('1000000.00');
    expect(res.body.closingBalance).toBe('9000000.00');
    expect(res.body.held).toBe('500000.00');
    expect(res.body.available).toBe('8500000.00');
    expect(res.body.rows).toHaveLength(2);

    const ledgerRows = await prisma.ledgerEntry.findMany({
      where: {
        account: { code: `CUS-${buyer.id}` },
        createdAt: { gte: new Date(periodFrom), lte: new Date(periodTo) },
      },
      select: { side: true, amount: true },
    });
    const inTotal = ledgerRows
      .filter((row) => row.side === 'CREDIT')
      .reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
    const outTotal = ledgerRows
      .filter((row) => row.side === 'DEBIT')
      .reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
    expect(res.body.totalIn).toBe(inTotal.toFixed(2));
    expect(res.body.totalOut).toBe(outTotal.toFixed(2));
    expect(res.body.closingBalance).toBe(inTotal.minus(outTotal).toFixed(2));
  });

  it('exports CSV, Excel and PDF and rejects non-finance roles', async () => {
    const csv = await api()
      .get(`/api/v1/admin/reports/cashflow?${query()}&format=csv`)
      .set(auth(finance));
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Tiền vào');
    expect(csv.text).toContain('Công nợ nhà cung cấp');

    // Binary exports have no JSON parser, so collect the raw bytes ourselves.
    const xlsx = await api()
      .get(`/api/v1/admin/reports/cashflow?${query()}&format=xlsx`)
      .set(auth(finance))
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(Buffer.isBuffer(xlsx.body)).toBe(true);
    expect((xlsx.body as Buffer).subarray(0, 2).toString('utf8')).toBe('PK');

    const pdf = await api()
      .get(`/api/v1/admin/reports/cashflow?${query()}&format=pdf`)
      .set(auth(finance))
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const statement = await api()
      .get(`/api/v1/admin/reports/user-statement/${buyer.id}?${query()}&format=csv`)
      .set(auth(finance));
    expect(statement.status).toBe(200);
    expect(statement.text).toContain(buyer.email);
    expect(statement.text).toContain('9000000.00');

    expect(
      (await api().get(`/api/v1/admin/reports/cashflow?${query()}`).set(auth(opsAdmin))).status,
    ).toBe(403);
    expect(
      (await api().get(`/api/v1/admin/reports/cashflow?${query()}`).set(auth(buyer))).status,
    ).toBe(403);
    expect(
      (
        await api()
          .get('/api/v1/admin/reports/cashflow?from=2032-01-02&to=2032-01-01')
          .set(auth(finance))
      ).status,
    ).toBe(400);
  });
});
