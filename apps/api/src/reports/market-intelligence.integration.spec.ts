import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P4.48 integration — intelligence/forecast must be derived from real sale
// rows only (no reversed originals, no reversal rows) and must return an
// explicit empty state instead of invented numbers. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = 'p4r48-test-';
const SKU_PREFIX = 'CVC-P4R48-';
const STORE_PREFIX = 'P4R48-';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  accessToken: string;
}

let admin: TestUser;
let sales: TestUser;
let buyer: TestUser;
let categoryId: string;
let productAId: string;
let productBId: string;
let skuA: string;
let skuB: string;
let storeAId: string;
let storeBId: string;

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());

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

async function createSale(input: {
  storeId: string;
  soldAt: Date;
  status?: 'COMPLETED' | 'REVERSED';
  kind?: 'SALE' | 'REVERSAL';
  lines: Array<{ productId: string; quantity: number; unitPrice: number }>;
}): Promise<void> {
  const total = input.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  await prisma.sale.create({
    data: {
      storeId: input.storeId,
      soldAt: input.soldAt,
      totalAmount: total,
      currency: 'VND',
      status: input.status ?? 'COMPLETED',
      kind: input.kind ?? 'SALE',
      lines: { create: input.lines },
    },
  });
}

describeDb('Market intelligence and demand forecast (P4.48)', () => {
  let periodFrom: Date;
  let periodTo: Date;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);

    admin = await createUser(['admin', 'admin_super']);
    sales = await createUser(['sales']);
    buyer = await createUser(['buyer']);

    const category = await prisma.category.create({
      data: { name: `P4R48 Category ${RUN}`, slug: `p4r48-${RUN}-${Date.now()}` },
    });
    categoryId = category.id;

    skuA = `${SKU_PREFIX}${RUN.slice(-4)}-A`;
    skuB = `${SKU_PREFIX}${RUN.slice(-4)}-B`;
    const productA = await prisma.product.create({
      data: { categoryId, sku: skuA, name: `P4R48 Product A ${RUN}` },
    });
    const productB = await prisma.product.create({
      data: { categoryId, sku: skuB, name: `P4R48 Product B ${RUN}` },
    });
    productAId = productA.id;
    productBId = productB.id;

    const storeA = await prisma.store.create({
      data: {
        name: `P4R48 Store A ${RUN}`,
        code: `${STORE_PREFIX}${RUN}-A`,
        province: 'Hà Nội',
        isActive: true,
      },
    });
    const storeB = await prisma.store.create({
      data: {
        name: `P4R48 Store B ${RUN}`,
        code: `${STORE_PREFIX}${RUN}-B`,
        province: 'Đà Nẵng',
        isActive: true,
      },
    });
    storeAId = storeA.id;
    storeBId = storeB.id;

    periodFrom = new Date(Date.now() - 10 * 86_400_000);
    periodTo = new Date();

    // Real sales: 10 + 4 units in Hà Nội, 6 units in Đà Nẵng.
    await createSale({
      storeId: storeAId,
      soldAt: new Date(Date.now() - 5 * 86_400_000),
      lines: [
        { productId: productAId, quantity: 10, unitPrice: 100 },
        { productId: productBId, quantity: 4, unitPrice: 200 },
      ],
    });
    await createSale({
      storeId: storeBId,
      soldAt: new Date(Date.now() - 2 * 86_400_000),
      lines: [{ productId: productAId, quantity: 6, unitPrice: 100 }],
    });

    // Must be ignored: a reversed original and the reversal row itself.
    await createSale({
      storeId: storeAId,
      soldAt: new Date(Date.now() - 3 * 86_400_000),
      status: 'REVERSED',
      lines: [{ productId: productAId, quantity: 1000, unitPrice: 100 }],
    });
    await createSale({
      storeId: storeAId,
      soldAt: new Date(Date.now() - 3 * 86_400_000),
      kind: 'REVERSAL',
      lines: [{ productId: productAId, quantity: 1000, unitPrice: 100 }],
    });

    // Stock: 20 central + 5 in transit for A; 2 at store A for B.
    const lotA = await prisma.inventoryLot.create({
      data: { productId: productAId, lotNo: `P4R48-${RUN}-A` },
    });
    await prisma.inventoryBalance.createMany({
      data: [
        { lotId: lotA.id, storeId: '', quantity: 20 },
        { lotId: lotA.id, storeId: '__transit__', quantity: 5 },
      ],
    });
    const lotB = await prisma.inventoryLot.create({
      data: { productId: productBId, lotNo: `P4R48-${RUN}-B` },
    });
    await prisma.inventoryBalance.create({
      data: { lotId: lotB.id, storeId: storeAId, quantity: 2 },
    });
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
    const products = await prisma.product.findMany({
      where: { sku: { startsWith: SKU_PREFIX } },
      select: { id: true },
    });
    const productIds = products.map((row) => row.id);
    const lots = await prisma.inventoryLot.findMany({
      where: { productId: { in: productIds } },
      select: { id: true },
    });
    const lotIds = lots.map((row) => row.id);

    const sales = await prisma.sale.findMany({
      where: { storeId: { in: storeIds } },
      select: { id: true },
    });
    const saleIds = sales.map((row) => row.id);
    if (saleIds.length > 0) {
      await prisma.sale.updateMany({
        where: { id: { in: saleIds } },
        data: { reversalOfId: null, reversedById: null },
      });
      await prisma.sale.deleteMany({ where: { id: { in: saleIds } } });
    }
    await prisma.inventoryBalance.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryLot.deleteMany({ where: { id: { in: lotIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
  }

  it('aggregates real sales by SKU, region and store', async () => {
    const res = await api()
      .get('/api/v1/reports/intelligence')
      .query({ from: periodFrom.toISOString(), to: periodTo.toISOString() })
      .set(auth(sales))
      .expect(200);

    expect(res.body.hasData).toBe(true);
    expect(res.body.emptyState).toBeNull();
    expect(res.body.disclaimer).toContain('không phải cam kết');
    // The period is shared with seeded/other suites' sales, so global totals are
    // only asserted as a lower bound. Per-SKU rows are exact because the SKU
    // codes are unique to this run.
    expect(res.body.totals.unitsSold).toBeGreaterThanOrEqual(20);
    expect(res.body.totals.sales).toBeGreaterThanOrEqual(2);
    expect(res.body.totals.skuCount).toBeGreaterThanOrEqual(2);
    expect(res.body.totals.storeCount).toBeGreaterThanOrEqual(2);
    expect(res.body.totals.regionCount).toBeGreaterThanOrEqual(2);
    expect(res.body.totals.dailyVelocity).toBeGreaterThan(0);
    expect(res.body.totals.revenue).toMatch(/^\d+\.\d{2}$/);

    const skuAReport = res.body.bySku.find((row: { sku: string }) => row.sku === skuA);
    expect(skuAReport).toMatchObject({
      unitsSold: 16,
      revenue: '1600.00',
      sales: 2,
      dailyVelocity: 1.6,
      storeCount: 2,
      regionCount: 2,
    });
    const skuBReport = res.body.bySku.find((row: { sku: string }) => row.sku === skuB);
    expect(skuBReport).toMatchObject({ unitsSold: 4, revenue: '800.00' });

    // Region/store breakdowns are exact when scoped to this run's SKU, so
    // other suites' sales cannot bleed into the assertions.
    const scoped = await api()
      .get('/api/v1/reports/intelligence')
      .query({ sku: skuA, from: periodFrom.toISOString(), to: periodTo.toISOString() })
      .set(auth(sales))
      .expect(200);
    expect(scoped.body.totals).toMatchObject({
      unitsSold: 16,
      revenue: '1600.00',
      sales: 2,
      skuCount: 1,
      storeCount: 2,
      regionCount: 2,
    });

    const hanoi = scoped.body.byRegion.find((row: { region: string }) => row.region === 'Hà Nội');
    expect(hanoi).toMatchObject({ unitsSold: 10, revenue: '1000.00', storeCount: 1 });
    const daNang = scoped.body.byRegion.find((row: { region: string }) => row.region === 'Đà Nẵng');
    expect(daNang).toMatchObject({ unitsSold: 6, revenue: '600.00', storeCount: 1 });

    const storeA = scoped.body.byStore.find((row: { storeId: string }) => row.storeId === storeAId);
    expect(storeA).toMatchObject({ unitsSold: 10, revenue: '1000.00' });
    const storeB = scoped.body.byStore.find((row: { storeId: string }) => row.storeId === storeBId);
    expect(storeB).toMatchObject({ unitsSold: 6, revenue: '600.00' });
  });

  it('filters by SKU', async () => {
    const res = await api()
      .get('/api/v1/reports/intelligence')
      .query({ sku: skuA, from: periodFrom.toISOString(), to: periodTo.toISOString() })
      .set(auth(admin))
      .expect(200);
    expect(res.body.totals.unitsSold).toBe(16);
    expect(res.body.bySku).toHaveLength(1);
    expect(res.body.bySku[0].sku).toBe(skuA);
  });

  it('returns an explicit empty state without inventing numbers', async () => {
    const res = await api()
      .get('/api/v1/reports/intelligence')
      .query({ from: '2020-01-01T00:00:00.000Z', to: '2020-01-02T00:00:00.000Z' })
      .set(auth(sales))
      .expect(200);
    expect(res.body.hasData).toBe(false);
    expect(res.body.emptyState.code).toBe('NO_SALES_DATA');
    expect(res.body.totals).toBeNull();
    expect(res.body.bySku).toEqual([]);
    expect(res.body.byRegion).toEqual([]);
    expect(res.body.byStore).toEqual([]);
  });

  it('forecasts demand and suggests the next lot quantity', async () => {
    const res = await api()
      .get('/api/v1/reports/forecast')
      .query({ from: periodFrom.toISOString(), to: periodTo.toISOString() })
      .set(auth(sales))
      .expect(200);

    expect(res.body.hasData).toBe(true);
    expect(res.body.emptyState).toBeNull();
    expect(res.body.disclaimer).toContain('không phải cam kết');
    expect(res.body.settings).toEqual({ horizonDays: 30, leadDays: 25 });

    const itemA = res.body.items.find((row: { sku: string }) => row.sku === skuA);
    // daily = 16 / 10 = 1.6; demand = ceil(1.6 * (30 + 25)) = 88.
    expect(itemA).toMatchObject({
      unitsSold: 16,
      dailyVelocity: 1.6,
      available: 20,
      incoming: 5,
      demand: 88,
      reorderQuantity: 63,
      daysOfCover: 12.5,
    });

    const itemB = res.body.items.find((row: { sku: string }) => row.sku === skuB);
    // daily = 4 / 10 = 0.4; demand = ceil(0.4 * 55) = 22; 2 on hand.
    expect(itemB).toMatchObject({
      unitsSold: 4,
      dailyVelocity: 0.4,
      available: 2,
      incoming: 0,
      demand: 22,
      reorderQuantity: 20,
      daysOfCover: 5,
    });
  });

  it('returns an empty forecast when the period has no sales', async () => {
    const res = await api()
      .get('/api/v1/reports/forecast')
      .query({ from: '2020-01-01T00:00:00.000Z', to: '2020-01-02T00:00:00.000Z' })
      .set(auth(admin))
      .expect(200);
    expect(res.body.hasData).toBe(false);
    expect(res.body.emptyState.code).toBe('NO_SALES_DATA');
    expect(res.body.items).toEqual([]);
  });

  it('rejects an invalid period and non-staff roles', async () => {
    await api()
      .get('/api/v1/reports/forecast')
      .query({ from: '2026-02-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' })
      .set(auth(sales))
      .expect(400);

    await api().get('/api/v1/reports/intelligence').set(auth(buyer)).expect(403);
  });
});
