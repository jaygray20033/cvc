import { randomUUID } from 'node:crypto';

import { campaignUnitEconomics } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from './reports.service';

// P4.53 integration — role reports must reconcile with the rows they are built
// from (Order/Payment/Refund, Sale/SaleLine, InventoryMovement, Settlement,
// ledger) and exports must respect ownership. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

// Short tag for columns with a 32-char limit (orderNo, paymentNo, sku...).
const TAG = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const EMAIL_PREFIX = 'p4r53-test-';
const ORDER_PREFIX = 'P4R53-ORD-';
const PAY_PREFIX = 'P4R53-PAY-';
const SKU_PREFIX = 'P4R53-';
const STORE_PREFIX = 'P4R53-';
const NAME_PREFIX = 'P4R53 ';
const BANK_PREFIX = 'P4R53 Bank ';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let buyer: TestUser;
let orderBuyer: TestUser;
let participant: TestUser;
let retailer: TestUser;
let supplierUser: TestUser;
let financeAdmin: TestUser;
let opsAdmin: TestUser;
let supportAdmin: TestUser;

let periodFrom: Date;
let periodTo: Date;

let categoryId: string;
let productId: string;
let campaignId: string;
let storeId: string;
let supplierId: string;
let receivingAccountId: string;
let participationId: string;
let lotId: string;
let supplierOrderId: string;
let supplierOrderNo: string;

const campaignEconomics = {
  costPrice: 100_000,
  retailPrice: 120_000,
  logisticsCost: 0,
  storageCost: 0,
  otherCost: 0,
  participantShareRate: 0.2,
  retailerShareRate: 0.1,
  cvcFeeRate: 0.1,
};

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

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());
const periodQuery = (extra = '') =>
  `from=${periodFrom.toISOString()}&to=${periodTo.toISOString()}${extra}`;

function report(user: TestUser, type: string, extra = '') {
  return api()
    .get(`/api/v1/reports/${type}?${periodQuery(extra)}`)
    .set(auth(user));
}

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
    where: { productId: { in: productIds } },
    select: { id: true },
  });
  const lotIds = lots.map((row) => row.id);
  const orders = await prisma.order.findMany({
    where: { orderNo: { startsWith: ORDER_PREFIX } },
    select: { id: true },
  });
  const orderIds = orders.map((row) => row.id);

  await prisma.reportExport.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.refund.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.payment.deleteMany({ where: { paymentNo: { startsWith: PAY_PREFIX } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await prisma.returnRequest.deleteMany({
    where: { participationId: { in: [participationId].filter(Boolean) } },
  });
  await prisma.resaleListing.deleteMany({
    where: {
      OR: [
        { participationId: { in: [participationId].filter(Boolean) } },
        { storeId: { in: storeIds } },
      ],
    },
  });
  await prisma.sale.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.inventoryMovement.deleteMany({ where: { lotId: { in: lotIds } } });
  await prisma.inventoryBalance.deleteMany({ where: { lotId: { in: lotIds } } });
  await prisma.participation.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.inventoryLot.deleteMany({ where: { id: { in: lotIds } } });
  await prisma.settlement.deleteMany({ where: { ownerId: { in: userIds } } });
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
  await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  if (categoryId) await prisma.category.deleteMany({ where: { id: categoryId } });
  await prisma.supplierAccount.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: NAME_PREFIX } } });
  await prisma.receivingAccount.deleteMany({ where: { bankName: { startsWith: BANK_PREFIX } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describeDb('Role reports and background exports (P4.53)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);

    await cleanup();

    buyer = await createUser(['buyer']);
    orderBuyer = await createUser(['buyer']);
    participant = await createUser(['participant']);
    retailer = await createUser(['retailer']);
    supplierUser = await createUser(['supplier']);
    financeAdmin = await createUser(['admin', 'admin_finance']);
    opsAdmin = await createUser(['admin', 'admin_ops']);
    supportAdmin = await createUser(['admin', 'admin_support']);

    periodTo = new Date();
    periodFrom = new Date(periodTo.getTime() - 86_400_000);
    const inside = new Date(periodTo.getTime() - 3_600_000);

    const category = await prisma.category.create({
      data: { name: `P4R53 Category ${TAG}`, slug: `p4r53-${TAG}` },
    });
    categoryId = category.id;

    const product = await prisma.product.create({
      data: {
        categoryId,
        sku: `${SKU_PREFIX}${TAG}`,
        name: `P4R53 Product ${TAG}`,
        status: 'PUBLISHED',
        priceRef: 120_000,
      },
    });
    productId = product.id;

    const campaign = await prisma.campaign.create({
      data: {
        name: `${NAME_PREFIX}Campaign ${TAG}`,
        capacity: 100,
        deadline: new Date(periodTo.getTime() + 30 * 86_400_000),
        createdById: opsAdmin.id,
        status: 'ACTIVE',
        ...campaignEconomics,
        depositRate: 0.3,
      },
    });
    campaignId = campaign.id;

    storeId = (
      await prisma.store.create({
        data: {
          ownerId: retailer.id,
          name: `P4R53 Store ${TAG}`,
          code: `${STORE_PREFIX}${TAG}`,
          isActive: true,
        },
      })
    ).id;

    const supplier = await prisma.supplier.create({
      data: { name: `${NAME_PREFIX}Supplier ${TAG}`, country: 'CN', status: 'ACTIVE' },
    });
    supplierId = supplier.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true, status: 'ACTIVE' },
    });
    // A different supplier for the customer order so the supplier report only
    // sees its own order.
    const customerSupplier = await prisma.supplier.create({
      data: { name: `${NAME_PREFIX}CustomerSupplier ${TAG}`, country: 'CN', status: 'ACTIVE' },
    });

    receivingAccountId = (
      await prisma.receivingAccount.create({
        data: {
          bankName: `${BANK_PREFIX}${TAG}`,
          holderName: 'CVC P4R53',
          accountNoEnc: 'x',
          accountNoLast4: '4242',
          accountNoHash: `p4r53-${randomUUID()}`,
          isDefault: true,
        },
      })
    ).id;

    // Customer: one order, one confirmed payment, one refund => net 80,000.
    const customerOrder = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}${TAG}-C1`,
        buyerId: buyer.id,
        supplierId: customerSupplier.id,
        totalAmount: 300_000,
        status: 'DEPOSIT',
        createdAt: inside,
      },
    });
    await prisma.payment.create({
      data: {
        paymentNo: `${PAY_PREFIX}${TAG}-C1`,
        userId: buyer.id,
        purposeType: 'order',
        purposeId: customerOrder.id,
        receivingAccountId,
        amount: 100_000,
        status: 'CONFIRMED',
        confirmedAt: inside,
        createdAt: inside,
      },
    });
    await prisma.payment.create({
      data: {
        paymentNo: `${PAY_PREFIX}${TAG}-C2`,
        userId: buyer.id,
        purposeType: 'order',
        purposeId: customerOrder.id,
        receivingAccountId,
        amount: 50_000,
        status: 'PENDING',
        createdAt: inside,
      },
    });
    await prisma.refund.create({
      data: {
        orderId: customerOrder.id,
        amount: 20_000,
        method: 'BANK_TRANSFER',
        status: 'COMPLETED',
        completedAt: inside,
        createdAt: inside,
      },
    });

    // Supplier: an order paid 200,000 in the period.
    const supplierOrder = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}${TAG}-S1`,
        buyerId: orderBuyer.id,
        supplierId,
        totalAmount: 500_000,
        status: 'PRODUCTION',
        createdAt: inside,
      },
    });
    supplierOrderId = supplierOrder.id;
    supplierOrderNo = supplierOrder.orderNo;
    await prisma.payment.create({
      data: {
        paymentNo: `${PAY_PREFIX}${TAG}-S1`,
        userId: orderBuyer.id,
        purposeType: 'order',
        purposeId: supplierOrder.id,
        receivingAccountId,
        amount: 200_000,
        status: 'CONFIRMED',
        confirmedAt: inside,
        createdAt: inside,
      },
    });

    // Participant: one lot, goods consigned to the retailer store, 4 units sold.
    const participation = await prisma.participation.create({
      data: {
        campaignId,
        userId: participant.id,
        amountPaid: 12_000_000,
        unitsBought: 100,
        status: 'PAID',
        paidAt: inside,
        joinedAt: inside,
      },
    });
    participationId = participation.id;
    await prisma.resaleListing.create({
      data: {
        campaignId,
        productId,
        storeId,
        participationId,
        salePrice: 120_000,
        quantityRemaining: 0,
      },
    });
    const participantSale = await prisma.sale.create({
      data: {
        storeId,
        campaignId,
        soldAt: inside,
        totalAmount: 480_000,
        status: 'COMPLETED',
        kind: 'SALE',
        source: 'MANUAL',
        lines: { create: [{ productId, quantity: 4, unitPrice: 120_000 }] },
      },
    });

    // One refunded return of 1 unit for the participant report.
    await prisma.returnRequest.create({
      data: {
        campaignId,
        participationId,
        userId: participant.id,
        quantity: 1,
        status: 'REFUNDED',
        goodsValue: 120_000,
        bonusAmount: 3_600,
        shippingFee: 0,
        refundAmount: 123_600,
        refundedAt: inside,
        createdAt: inside,
      },
    });

    // Retailer: an extra plain sale (100,000) and a reversed pair (net 0).
    await prisma.sale.create({
      data: {
        storeId,
        soldAt: inside,
        totalAmount: 100_000,
        status: 'COMPLETED',
        kind: 'SALE',
        source: 'MANUAL',
        lines: { create: [{ productId, quantity: 1, unitPrice: 100_000 }] },
      },
    });
    const reversedOriginal = await prisma.sale.create({
      data: {
        storeId,
        soldAt: inside,
        totalAmount: 70_000,
        status: 'REVERSED',
        kind: 'SALE',
        source: 'MANUAL',
        lines: { create: [{ productId, quantity: 1, unitPrice: 70_000 }] },
      },
    });
    await prisma.sale.create({
      data: {
        storeId,
        soldAt: inside,
        totalAmount: 70_000,
        status: 'COMPLETED',
        kind: 'REVERSAL',
        source: 'MANUAL',
        reversalOfId: reversedOriginal.id,
        lines: { create: [{ productId, quantity: 1, unitPrice: 70_000 }] },
      },
    });

    // Stock: +10 then -3 => 7 units at the retailer store.
    const lot = await prisma.inventoryLot.create({
      data: { productId, campaignId, lotNo: `LOT-${TAG}` },
    });
    lotId = lot.id;
    await prisma.inventoryMovement.create({
      data: {
        lotId,
        storeId,
        type: 'RECEIVE',
        quantity: 10,
        referenceType: 'seed',
        referenceId: `p4r53-${TAG}`,
        createdById: opsAdmin.id,
        createdAt: inside,
      },
    });
    await prisma.inventoryMovement.create({
      data: {
        lotId,
        storeId,
        type: 'ISSUE',
        quantity: -3,
        referenceType: 'seed',
        referenceId: `p4r53-${TAG}`,
        createdById: opsAdmin.id,
        createdAt: inside,
      },
    });
    await prisma.inventoryBalance.create({
      data: { lotId, storeId, quantity: 7 },
    });

    void participantSale;
  }, 180_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('builds the customer report from Order/Payment/Refund', async () => {
    const response = await report(buyer, 'customer').expect(200);
    const body = response.body;
    expect(body.report).toBe('customer');
    expect(body.period.from).toBe(periodFrom.toISOString());

    const summary = Object.fromEntries(
      body.summary.map((row: { key: string; value: unknown }) => [row.key, row.value]),
    );
    expect(summary.orderCount).toBe(1);
    expect(summary.orderValue).toBe('300000.00');
    expect(summary.paid).toBe('100000.00'); // pending payment ignored
    expect(summary.refunded).toBe('20000.00');
    expect(summary.netSpend).toBe('80000.00');

    const orders = body.sections.find((row: { key: string }) => row.key === 'orders');
    expect(orders.rows).toHaveLength(1);
    expect(orders.rows[0].orderNo).toBe(`${ORDER_PREFIX}${TAG}-C1`);
  });

  it('builds the participant report from SaleLine and campaign economics', async () => {
    const response = await report(participant, 'buyer').expect(200);
    const body = response.body;
    const summary = Object.fromEntries(
      body.summary.map((row: { key: string; value: unknown }) => [row.key, row.value]),
    );

    const unit = campaignUnitEconomics(campaignEconomics);
    expect(summary.slots).toBe(1);
    expect(summary.unitsBought).toBe(100);
    expect(summary.soldUnits).toBe(4);
    expect(summary.soldRevenue).toBe('480000.00');
    expect(summary.profitShare).toBe((unit.participantShare * 4).toFixed(2));
    expect(summary.refunded).toBe('123600.00');
  });

  it('builds the retailer report net of reversals and from InventoryMovement', async () => {
    const response = await report(retailer, 'retailer').expect(200);
    const body = response.body;
    const summary = Object.fromEntries(
      body.summary.map((row: { key: string; value: unknown }) => [row.key, row.value]),
    );
    // 480,000 + 100,000 + 70,000 - 70,000 = 580,000.
    expect(summary.netSales).toBe('580000.00');
    expect(summary.stockUnits).toBe(7);

    const stock = body.sections.find((row: { key: string }) => row.key === 'stock');
    expect(stock.rows).toEqual([
      { sku: `${SKU_PREFIX}${TAG}`, name: `P4R53 Product ${TAG}`, quantity: 7 },
    ]);
  });

  it('builds the supplier report from orders and confirmed payments', async () => {
    const response = await report(supplierUser, 'supplier').expect(200);
    const body = response.body;
    const summary = Object.fromEntries(
      body.summary.map((row: { key: string; value: unknown }) => [row.key, row.value]),
    );
    expect(summary.orders).toBe(1);
    expect(summary.orderValue).toBe('500000.00');
    expect(summary.revenue).toBe('200000.00');

    const orders = body.sections.find((row: { key: string }) => row.key === 'orders');
    expect(orders.rows[0].orderNo).toBe(supplierOrderNo);
    expect(supplierOrderId).toBeTruthy();
  });

  it('reconciles admin overview and operations with the database', async () => {
    const range = { gte: periodFrom, lte: periodTo };
    const [saleAgg, reversalAgg] = await Promise.all([
      prisma.sale.aggregate({
        where: { soldAt: range, kind: 'SALE' },
        _sum: { totalAmount: true },
      }),
      prisma.sale.aggregate({
        where: { soldAt: range, kind: 'REVERSAL' },
        _sum: { totalAmount: true },
      }),
    ]);
    const expectedNet = (saleAgg._sum.totalAmount ?? new Prisma.Decimal(0)).minus(
      reversalAgg._sum.totalAmount ?? new Prisma.Decimal(0),
    );

    const overview = await report(opsAdmin, 'admin-overview').expect(200);
    const overviewSummary = Object.fromEntries(
      overview.body.summary.map((row: { key: string; value: unknown }) => [row.key, row.value]),
    );
    expect(overviewSummary.netSales).toBe(expectedNet.toFixed(2));

    const movementAgg = await prisma.inventoryMovement.aggregate({
      where: { createdAt: { lte: periodTo } },
      _sum: { quantity: true },
    });
    const operations = await report(opsAdmin, 'admin-operations').expect(200);
    const operationSummary = Object.fromEntries(
      operations.body.summary.map((row: { key: string; value: unknown }) => [row.key, row.value]),
    );
    expect(operationSummary.stockUnits).toBe(movementAgg._sum.quantity ?? 0);

    const ledgerSummary = await app
      .get(ReportsService)
      .cashflow({ from: periodFrom, to: periodTo });
    const finance = await report(financeAdmin, 'admin-finance').expect(200);
    const financeSummary = Object.fromEntries(
      finance.body.summary.map((row: { key: string; value: unknown }) => [row.key, row.value]),
    );
    expect(financeSummary.moneyIn).toBe(ledgerSummary.cashflow.moneyIn);
    expect(financeSummary.moneyOut).toBe(ledgerSummary.cashflow.moneyOut);
    expect(financeSummary.feeRevenue).toBe(ledgerSummary.feeRevenue.total);
  });

  it('enforces the role and admin group of every report type', async () => {
    await api().get(`/api/v1/reports/customer?${periodQuery()}`).expect(401);
    await report(buyer, 'buyer').expect(403);
    await report(retailer, 'buyer').expect(403);
    await report(participant, 'retailer').expect(403);
    await report(buyer, 'supplier').expect(403);

    // Admin reports reject non-admins.
    await report(buyer, 'admin-overview').expect(403);
    await report(financeAdmin, 'admin-overview').expect(403);
    await report(opsAdmin, 'admin-finance').expect(403);
    await report(supportAdmin, 'admin-operations').expect(403);
  });

  it('caches a report and refresh=true bypasses the cache', async () => {
    const before = await report(retailer, 'retailer').expect(200);
    const beforeNet = before.body.summary.find(
      (row: { key: string }) => row.key === 'netSales',
    ).value;

    await prisma.sale.create({
      data: {
        storeId,
        soldAt: new Date(periodTo.getTime() - 60_000),
        totalAmount: 55_000,
        status: 'COMPLETED',
        kind: 'SALE',
        source: 'MANUAL',
        lines: { create: [{ productId, quantity: 1, unitPrice: 55_000 }] },
      },
    });

    const cached = await report(retailer, 'retailer').expect(200);
    expect(cached.body.summary.find((row: { key: string }) => row.key === 'netSales').value).toBe(
      beforeNet,
    );

    const fresh = await report(retailer, 'retailer', '&refresh=true').expect(200);
    expect(fresh.body.summary.find((row: { key: string }) => row.key === 'netSales').value).toBe(
      new Prisma.Decimal(beforeNet).plus(55_000).toFixed(2),
    );
  });

  it('renders Excel/PDF exports in the background and scopes the download to its owner', async () => {
    const excel = await api()
      .post(`/api/v1/reports/retailer/export?${periodQuery()}`)
      .set(auth(retailer))
      .send({ format: 'xlsx' })
      .expect(202);
    expect(excel.body.status).toBe('QUEUED');
    expect(excel.body.downloadUrl).toBeNull();

    let ready: { status: string; downloadUrl: string | null } | null = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const status = await api()
        .get(`/api/v1/reports/exports/${excel.body.id}`)
        .set(auth(retailer))
        .expect(200);
      if (status.body.status === 'READY' || status.body.status === 'FAILED') {
        ready = status.body;
        break;
      }
      await wait(100);
    }
    expect(ready?.status).toBe('READY');
    expect(ready?.downloadUrl).toBe(`/api/v1/reports/exports/${excel.body.id}/download`);

    const file = await api()
      .get(`/api/v1/reports/exports/${excel.body.id}/download`)
      .set(auth(retailer))
      .expect(200);
    expect(file.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const storedExcel = await prisma.reportExport.findUnique({
      where: { id: excel.body.id },
      select: { body: true },
    });
    expect(
      Buffer.from(storedExcel?.body ?? [])
        .subarray(0, 2)
        .toString(),
    ).toBe('PK');

    // Another user cannot see or download the export (404, not 403, to hide it).
    await api().get(`/api/v1/reports/exports/${excel.body.id}`).set(auth(buyer)).expect(404);
    await api()
      .get(`/api/v1/reports/exports/${excel.body.id}/download`)
      .set(auth(buyer))
      .expect(404);

    // PDF path as well.
    const pdf = await api()
      .post(`/api/v1/reports/customer/export?${periodQuery()}`)
      .set(auth(buyer))
      .send({ format: 'pdf' })
      .expect(202);
    let pdfReady = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const status = await api()
        .get(`/api/v1/reports/exports/${pdf.body.id}`)
        .set(auth(buyer))
        .expect(200);
      if (status.body.status === 'READY') {
        pdfReady = true;
        break;
      }
      if (status.body.status === 'FAILED') break;
      await wait(100);
    }
    expect(pdfReady).toBe(true);
    const pdfFile = await api()
      .get(`/api/v1/reports/exports/${pdf.body.id}/download`)
      .set(auth(buyer))
      .expect(200);
    expect(pdfFile.headers['content-type']).toContain('application/pdf');
    const storedPdf = await prisma.reportExport.findUnique({
      where: { id: pdf.body.id },
      select: { body: true },
    });
    expect(
      Buffer.from(storedPdf?.body ?? [])
        .subarray(0, 4)
        .toString(),
    ).toBe('%PDF');

    const list = await api().get('/api/v1/reports/exports').set(auth(buyer)).expect(200);
    expect(list.body.map((row: { id: string }) => row.id)).toContain(pdf.body.id);
  });
});
