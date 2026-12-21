import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Prisma as PrismaTypes } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P4.43–P4.45 integration — stock counts/adjustments keep balance == movement
// total, restock creates an allocation, settlement figures reconcile with Sale
// and the ledger, and an approved store return updates both stock and the open
// settlement. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = 'p4d-settle-test-';
const SKU_PREFIX = 'CVC-P4D-SET-';
const NAME_PREFIX = 'P4D SETTLE ';
const STORE_PREFIX = 'P4D-SET-';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  accessToken: string;
}

let ops: TestUser;
let retailer: TestUser;
let otherRetailer: TestUser;
let categoryId: string;
let storeA: string;
let storeB: string;
let storeC: string;
let campaignId: string;
let campaignSeq = 0;
let productSeq = 0;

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

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());
const idempotency = () => ({ 'Idempotency-Key': randomUUID() });

async function makeCampaign(overrides: Record<string, unknown> = {}): Promise<string> {
  campaignSeq += 1;
  const campaign = await prisma.campaign.create({
    data: {
      name: `${NAME_PREFIX}${RUN} Campaign ${campaignSeq}`,
      capacity: 100,
      deadline: new Date('2027-12-31T00:00:00.000Z'),
      createdById: ops.id,
      status: 'ACTIVE',
      costPrice: 100_000,
      retailPrice: 120_000,
      participantShareRate: 0.2,
      retailerShareRate: 0.1,
      cvcFeeRate: 0.1,
      logisticsCost: 0,
      storageCost: 0,
      otherCost: 0,
      depositRate: 0.3,
      ...overrides,
    },
  });
  return campaign.id;
}

async function makeProduct(label: string): Promise<string> {
  productSeq += 1;
  const product = await prisma.product.create({
    data: {
      categoryId,
      sku: `${SKU_PREFIX}${RUN.slice(-4)}-${productSeq}`,
      name: `${NAME_PREFIX}${label} ${productSeq}`,
    },
  });
  return product.id;
}

// Seed a lot with a matching RECEIVE movement so stock == SUM(movements) from
// the first assertion onward.
async function seedStock(input: {
  productId: string;
  storeId: string;
  quantity: number;
  campaignId?: string | null;
}): Promise<string> {
  const lot = await prisma.inventoryLot.create({
    data: {
      productId: input.productId,
      campaignId: input.campaignId ?? null,
      lotNo: `LOT-${RUN}-${randomUUID().slice(0, 8)}`,
    },
  });
  await prisma.inventoryBalance.create({
    data: { lotId: lot.id, storeId: input.storeId, quantity: input.quantity },
  });
  await prisma.inventoryMovement.create({
    data: {
      lotId: lot.id,
      storeId: input.storeId === '' ? null : input.storeId,
      type: 'RECEIVE',
      quantity: input.quantity,
      referenceType: 'seed',
      referenceId: lot.id,
      note: 'Seed stock for P4D test',
      createdById: ops.id,
    },
  });
  return lot.id;
}

async function movementTotal(lotId: string, storeId: string): Promise<number> {
  const agg = await prisma.inventoryMovement.aggregate({
    where: { lotId, storeId: storeId === '' ? null : storeId },
    _sum: { quantity: true },
  });
  return agg._sum.quantity ?? 0;
}

async function balanceAt(lotId: string, storeId: string): Promise<number> {
  const row = await prisma.inventoryBalance.findUnique({
    where: { lotId_storeId: { lotId, storeId } },
  });
  return row?.quantity ?? 0;
}

function createSale(actor: TestUser, body: Record<string, unknown>) {
  return api().post('/api/v1/retail/sales').set(auth(actor)).set(idempotency()).send(body);
}

function generateSettlement(actor: TestUser, body: Record<string, unknown>) {
  return api()
    .post('/api/v1/admin/settlements/generate')
    .set(auth(actor))
    .set(idempotency())
    .send(body);
}

async function withUnlock<T>(fn: (tx: PrismaTypes.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
    const result = await fn(tx);
    await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
    return result;
  });
}

describeDb('Inventory ops + settlements + store returns (P4.43–P4.45)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);

    ops = await createUser(['admin', 'admin_ops']);
    retailer = await createUser(['retailer']);
    otherRetailer = await createUser(['retailer']);

    const category = await prisma.category.create({
      data: { name: `P4D SET Category ${RUN}`, slug: `p4d-set-${RUN}-${Date.now()}` },
    });
    categoryId = category.id;
    campaignId = await makeCampaign();

    storeA = (
      await prisma.store.create({
        data: {
          ownerId: retailer.id,
          name: `P4D SET Store A ${RUN}`,
          code: `${STORE_PREFIX}${RUN}-A`,
          isActive: true,
        },
      })
    ).id;
    storeB = (
      await prisma.store.create({
        data: {
          ownerId: otherRetailer.id,
          name: `P4D SET Store B ${RUN}`,
          code: `${STORE_PREFIX}${RUN}-B`,
          isActive: true,
        },
      })
    ).id;
    storeC = (
      await prisma.store.create({
        data: {
          ownerId: retailer.id,
          name: `P4D SET Store C ${RUN}`,
          code: `${STORE_PREFIX}${RUN}-C`,
          isActive: true,
        },
      })
    ).id;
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
    const stores = await prisma.store.findMany({
      where: { code: { startsWith: STORE_PREFIX } },
      select: { id: true },
    });
    const storeIds = stores.map((row) => row.id);
    const campaigns = await prisma.campaign.findMany({
      where: { name: { startsWith: NAME_PREFIX } },
      select: { id: true },
    });
    const campaignIds = campaigns.map((row) => row.id);
    const products = await prisma.product.findMany({
      where: { sku: { startsWith: SKU_PREFIX } },
      select: { id: true },
    });
    const productIds = products.map((row) => row.id);
    const lots = await prisma.inventoryLot.findMany({
      where: { OR: [{ productId: { in: productIds } }, { campaignId: { in: campaignIds } }] },
      select: { id: true },
    });
    const lotIds = lots.map((row) => row.id);
    const settlements = await prisma.settlement.findMany({
      where: { storeId: { in: storeIds } },
      select: { id: true },
    });
    const settlementIds = settlements.map((row) => row.id);
    const returns = await prisma.retailReturn.findMany({
      where: { storeId: { in: storeIds } },
      select: { id: true },
    });
    const returnIds = returns.map((row) => row.id);

    const ledgerTx = await prisma.ledgerTransaction.findMany({
      where: {
        OR: [
          { refType: { in: ['settlement', 'settlement_payment'] }, refId: { in: settlementIds } },
          { refType: 'retail_return', refId: { in: returnIds } },
        ],
      },
      select: { id: true },
    });
    const ledgerTxIds = ledgerTx.map((row) => row.id);
    if (ledgerTxIds.length > 0) {
      await withUnlock(async (tx) => {
        await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: ledgerTxIds } } });
        await tx.ledgerTransaction.deleteMany({ where: { id: { in: ledgerTxIds } } });
      });
    }

    await prisma.retailReturn.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.settlement.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.inventoryAdjustment.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.stockCount.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.restockRequest.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.sale.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.allocation.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.inventoryMovement.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryBalance.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryLot.deleteMany({ where: { id: { in: lotIds } } });

    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.idempotencyKey.deleteMany({
      where: {
        OR: [
          { scope: { startsWith: '/api/v1/inventory' } },
          { scope: { startsWith: '/api/v1/admin/inventory' } },
          { scope: { startsWith: '/api/v1/admin/settlements' } },
          { scope: { startsWith: '/api/v1/retail/settlements' } },
          { scope: { startsWith: '/api/v1/retail/returns' } },
          { scope: { startsWith: '/api/v1/admin/retail-returns' } },
          { scope: { startsWith: '/api/v1/retail/sales' } },
        ],
      },
    });
  }

  it('writes a reasoned adjustment on approval and keeps stock == movement total', async () => {
    const productId = await makeProduct('adjust');
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 10 });
    expect(await balanceAt(lotId, storeA)).toBe(10);
    expect(await movementTotal(lotId, storeA)).toBe(10);

    const requested = await api()
      .post('/api/v1/inventory/adjustments')
      .set(auth(retailer))
      .set(idempotency())
      .send({ storeId: storeA, lotId, countedQuantity: 7, reason: 'Kiểm kê thấy thiếu 3' })
      .expect(201);
    expect(requested.body).toMatchObject({ status: 'PENDING', quantity: -3 });
    // Request alone does not move stock.
    expect(await balanceAt(lotId, storeA)).toBe(10);

    const approved = await api()
      .post(`/api/v1/admin/inventory/adjustments/${requested.body.id}/approve`)
      .set(auth(ops))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(await balanceAt(lotId, storeA)).toBe(7);
    expect(await movementTotal(lotId, storeA)).toBe(7);

    const movements = await prisma.inventoryMovement.count({ where: { lotId } });
    // Seed + adjustment; nothing was rewritten or deleted.
    expect(movements).toBe(2);

    const inventory = await api()
      .get(`/api/v1/inventory?store=${storeA}&sku=${encodeURIComponent('CVC-P4D-SET')}`)
      .set(auth(retailer))
      .expect(200);
    const row = (inventory.body.items as Array<{ lotId: string; quantity: number }>).find(
      (item) => item.lotId === lotId,
    );
    expect(row?.quantity).toBe(7);
  });

  it('creates an allocation when a restock request is approved', async () => {
    const productId = await makeProduct('restock');
    const centralLot = await seedStock({
      productId,
      storeId: '',
      quantity: 20,
      campaignId,
    });

    const created = await api()
      .post('/api/v1/inventory/restock-requests')
      .set(auth(retailer))
      .set(idempotency())
      .send({
        storeId: storeA,
        productId,
        quantity: 5,
        sourceCampaignId: campaignId,
        reason: 'Sắp hết hàng',
      })
      .expect(201);
    expect(created.body.status).toBe('OPEN');

    const approved = await api()
      .post(`/api/v1/admin/inventory/restock-requests/${created.body.id}/approve`)
      .set(auth(ops))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.allocationId).toBeTruthy();

    // Allocation moves the units from central to transit.
    expect(await balanceAt(centralLot, '')).toBe(15);
    expect(await balanceAt(centralLot, '__transit__')).toBe(5);
  });

  it('reconciles settlement figures with Sale and posts balanced ledger entries', async () => {
    const productId = await makeProduct('settle');
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 10, campaignId });

    const sale = await createSale(retailer, {
      storeId: storeA,
      campaignId,
      lines: [{ productId, quantity: 2, unitPrice: 120_000 }],
    }).expect(201);
    expect(await balanceAt(lotId, storeA)).toBe(8);

    const periodStart = new Date(Date.now() - 86_400_000).toISOString();
    const periodEnd = new Date(Date.now() + 86_400_000).toISOString();
    const generated = await generateSettlement(ops, {
      storeId: storeA,
      periodStart,
      periodEnd,
      periodType: 'WEEKLY',
    }).expect(201);
    expect(generated.body).toMatchObject({
      status: 'DRAFT',
      saleCount: 1,
      salesRevenue: 240_000,
      retailerEarning: 3_600,
      amountDue: 236_400,
      debtAmount: 236_400,
    });
    // Matches the Sale row exactly.
    const saleRow = await prisma.sale.findUniqueOrThrow({ where: { id: sale.body.id } });
    expect(Number(saleRow.totalAmount)).toBe(generated.body.salesRevenue);

    const confirmed = await api()
      .post(`/api/v1/retail/settlements/${generated.body.id}/confirm`)
      .set(auth(retailer))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(confirmed.body.status).toBe('CONFIRMED_BY_RETAILER');

    const approved = await api()
      .post(`/api/v1/admin/settlements/${generated.body.id}/approve`)
      .set(auth(ops))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.ledgerTransactionId).toBeTruthy();

    const ledger = await prisma.ledgerTransaction.findUniqueOrThrow({
      where: { id: approved.body.ledgerTransactionId },
      include: { entries: true },
    });
    const debit = ledger.entries
      .filter((entry) => entry.side === 'DEBIT')
      .reduce((sum, entry) => sum + Number(entry.amount), 0);
    const credit = ledger.entries
      .filter((entry) => entry.side === 'CREDIT')
      .reduce((sum, entry) => sum + Number(entry.amount), 0);
    expect(debit).toBe(240_000);
    expect(credit).toBe(240_000);

    const paid = await api()
      .post(`/api/v1/admin/settlements/${generated.body.id}/pay`)
      .set(auth(ops))
      .set(idempotency())
      .send({ transactionRef: `BANK-${RUN}-SETTLE` })
      .expect(200);
    expect(paid.body).toMatchObject({
      status: 'PAID',
      debtAmount: 0,
      paymentTransactionRef: `BANK-${RUN}-SETTLE`,
    });
    expect(paid.body.paymentLedgerTransactionId).toBeTruthy();
    const late = await api()
      .post('/api/v1/retail/returns')
      .set(auth(retailer))
      .set(idempotency())
      .send({
        storeId: storeA,
        saleId: sale.body.id,
        reason: 'Trả sau khi nộp',
        photos: ['file-late'],
        lines: [{ productId, quantity: 1 }],
      })
      .expect(201);
    await approveReturn(late.body.id).expect(200);
    const correction = await prisma.ledgerTransaction.findFirstOrThrow({
      where: { refType: 'retail_return', refId: late.body.id },
      include: { entries: true },
    });
    expect(correction.entries.map((e) => [e.side, e.amount.toFixed(2)]).sort()).toEqual([
      ['CREDIT', '120000.00'],
      ['DEBIT', '120000.00'],
    ]);
    expect(
      (
        await api()
          .get('/api/v1/retail/settlements/' + generated.body.id)
          .set(auth(retailer))
          .expect(200)
      ).body,
    ).toMatchObject({
      status: 'PAID',
      salesRevenue: 240_000,
      retailerEarning: 3600,
      debtAmount: 0,
    });
  });

  it('opens a dispute with a reason', async () => {
    const productId = await makeProduct('dispute');
    await seedStock({ productId, storeId: storeB, quantity: 5, campaignId });
    await createSale(otherRetailer, {
      storeId: storeB,
      campaignId,
      lines: [{ productId, quantity: 1, unitPrice: 120_000 }],
    }).expect(201);

    const generated = await generateSettlement(ops, {
      storeId: storeB,
      periodStart: new Date(Date.now() - 86_400_000).toISOString(),
      periodEnd: new Date(Date.now() + 86_400_000).toISOString(),
    }).expect(201);

    const disputed = await api()
      .post(`/api/v1/retail/settlements/${generated.body.id}/dispute`)
      .set(auth(otherRetailer))
      .set(idempotency())
      .send({ reason: 'Số liệu doanh thu chưa khớp' })
      .expect(200);
    expect(disputed.body).toMatchObject({
      status: 'DISPUTED',
      disputeReason: 'Số liệu doanh thu chưa khớp',
    });
  });

  function approveReturn(id: string) {
    return api()
      .post('/api/v1/admin/retail-returns/' + id + '/approve')
      .set(auth(ops))
      .set(idempotency())
      .send({ resolution: 'RESTOCK' });
  }

  it('restocks an approved return and recomputes the open settlement', async () => {
    // storeC keeps this scenario isolated from the settlement already created
    // for storeA (periods must not overlap per store).
    const productId = await makeProduct('return');
    const lotId = await seedStock({ productId, storeId: storeC, quantity: 5, campaignId });
    const sale = await createSale(retailer, {
      storeId: storeC,
      campaignId,
      lines: [{ productId, quantity: 2, unitPrice: 120_000 }],
    }).expect(201);
    expect(await balanceAt(lotId, storeC)).toBe(3);

    const settlement = await generateSettlement(ops, {
      storeId: storeC,
      periodStart: new Date(Date.now() - 86_400_000).toISOString(),
      periodEnd: new Date(Date.now() + 86_400_000).toISOString(),
    }).expect(201);

    const requested = await api()
      .post('/api/v1/retail/returns')
      .set(auth(retailer))
      .set(idempotency())
      .send({
        storeId: storeC,
        saleId: sale.body.id,
        reason: 'Khách trả 1 hộp bị móp',
        photos: ['file-p4d-return-1'],
        lines: [{ productId, quantity: 1 }],
      })
      .expect(201);
    expect(requested.body).toMatchObject({
      status: 'REQUESTED',
      refundAmount: 120_000,
      totalQuantity: 1,
    });

    const approved = await api()
      .post(`/api/v1/admin/retail-returns/${requested.body.id}/approve`)
      .set(auth(ops))
      .set(idempotency())
      .send({ resolution: 'RESTOCK', note: 'Hàng còn bán được' })
      .expect(200);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      resolution: 'RESTOCK',
      refundAmount: 120_000,
    });
    expect(await balanceAt(lotId, storeC)).toBe(4);
    expect(await movementTotal(lotId, storeC)).toBe(4);

    const after = await api()
      .get(`/api/v1/retail/settlements/${settlement.body.id}`)
      .set(auth(retailer))
      .expect(200);
    expect(after.body).toMatchObject({
      salesRevenue: 120_000,
      returnAmount: 120_000,
      retailerEarning: 1_800,
      amountDue: 118_200,
    });
  });

  it('uses invoice prices, actual lot costs and sale period across returns and concurrent requests', async () => {
    const productId = await makeProduct('multi');
    const extra = await makeProduct('loss');
    const second = await makeCampaign({
      retailerShareRate: 0.25,
      logisticsCost: 2000,
      storageCost: 1000,
      otherCost: 1000,
    });
    const lotId = await seedStock({ productId, storeId: storeC, quantity: 3, campaignId: second });
    await seedStock({ productId: extra, storeId: storeC, quantity: 2, campaignId });
    const soldAt = new Date(Date.now() - 7 * 86400000).toISOString();
    const sale = await createSale(retailer, {
      storeId: storeC,
      soldAt,
      lines: [
        { productId, quantity: 2, unitPrice: 124000 },
        { productId: extra, quantity: 1, unitPrice: 95000 },
      ],
    }).expect(201);
    const period = {
      storeId: storeC,
      periodStart: new Date(Date.now() - 8 * 86400000).toISOString(),
      periodEnd: new Date(Date.now() - 6 * 86400000).toISOString(),
    };
    const generated = await generateSettlement(ops, period).expect(201);
    expect(generated.body).toMatchObject({
      salesRevenue: 343000,
      retailerEarning: 9000,
      amountDue: 334000,
    });
    const submit = (qty: number, price?: number, saleId: string | null = sale.body.id) =>
      api()
        .post('/api/v1/retail/returns')
        .set(auth(retailer))
        .set(idempotency())
        .send({
          storeId: storeC,
          saleId: saleId ?? undefined,
          reason: 'Trả hàng sau kỳ bán',
          photos: ['file-return'],
          lines: [{ productId, quantity: qty, unitPrice: price }],
        });
    await submit(1, undefined, null).expect(400);
    await submit(1, 150000).expect(400);
    const first = await submit(1).expect(201);
    await submit(2).expect(409);
    const approvals = await Promise.all([
      approveReturn(first.body.id),
      approveReturn(first.body.id),
    ]);
    expect(approvals.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await balanceAt(lotId, storeC)).toBe(2);
    const after = await api()
      .get('/api/v1/retail/settlements/' + generated.body.id)
      .set(auth(retailer))
      .expect(200);
    expect(after.body).toMatchObject({
      salesRevenue: 219000,
      returnAmount: 124000,
      retailerEarning: 4500,
      amountDue: 214500,
    });
    const attempts = await Promise.all([submit(1), submit(1)]);
    expect(attempts.map((r) => r.status).sort()).toEqual([201, 409]);
    await api()
      .post('/api/v1/retail/sales/' + sale.body.id + '/reverse')
      .set(auth(retailer))
      .set(idempotency())
      .send({ reason: 'Đã có phiếu trả' })
      .expect(409);
  });

  it('rejects a return without touching stock', async () => {
    const productId = await makeProduct('return-reject');
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 5, campaignId });
    const sale = await createSale(retailer, {
      storeId: storeA,
      campaignId,
      lines: [{ productId, quantity: 1, unitPrice: 120_000 }],
    }).expect(201);
    expect(await balanceAt(lotId, storeA)).toBe(4);

    const requested = await api()
      .post('/api/v1/retail/returns')
      .set(auth(retailer))
      .set(idempotency())
      .send({
        storeId: storeA,
        saleId: sale.body.id,
        reason: 'Khách đổi ý',
        photos: ['file-p4d-return-2'],
        lines: [{ productId, quantity: 1 }],
      })
      .expect(201);

    const rejected = await api()
      .post(`/api/v1/admin/retail-returns/${requested.body.id}/reject`)
      .set(auth(ops))
      .set(idempotency())
      .send({ reason: 'Không đủ điều kiện trả hàng' })
      .expect(200);
    expect(rejected.body.status).toBe('REJECTED');
    expect(await balanceAt(lotId, storeA)).toBe(4);
  });
});
