import { randomUUID } from 'node:crypto';

import { orderStageIndex } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P4.21 integration — ENABLE_SIMULATION=true: setAuto/pump advance production,
// shipment stops and claim proposals, and never move money. P4.38 adds
// simulateDay, which writes counter sales for a distributed lot. The disabled /
// production 404 behaviour is covered in simulation.service.spec.ts.
// RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4s-test-';
const ORDER_PREFIX = 'P4S-';
const SIM_LOT_PREFIX = 'P4S Sim Lot ';
const SIM_STORE_NAME = 'P4S Sim Counter';
const SIM_SKU = 'CVC-P4S-SIM';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let buyer: TestUser;
let otherBuyer: TestUser;
let supplierUser: TestUser;
let admin: TestUser;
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

async function cleanup(): Promise<void> {
  const campaigns = await prisma.campaign.findMany({
    where: { name: { startsWith: SIM_LOT_PREFIX } },
    select: { id: true },
  });
  const campaignIds = campaigns.map((row) => row.id);
  const lots = await prisma.inventoryLot.findMany({
    where: { campaignId: { in: campaignIds } },
    select: { id: true },
  });
  const lotIds = lots.map((row) => row.id);
  await prisma.saleLine.deleteMany({ where: { sale: { campaignId: { in: campaignIds } } } });
  await prisma.sale.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.resaleListing.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.inventoryBalance.deleteMany({ where: { lotId: { in: lotIds } } });
  await prisma.inventoryMovement.deleteMany({ where: { lotId: { in: lotIds } } });
  await prisma.inventoryLot.deleteMany({ where: { id: { in: lotIds } } });
  await prisma.campaignLine.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
  await prisma.store.deleteMany({ where: { name: SIM_STORE_NAME } });
  await prisma.product.deleteMany({ where: { sku: SIM_SKU } });
  await prisma.category.deleteMany({ where: { name: { startsWith: 'P4S Sim Category' } } });
  const orders = await prisma.order.findMany({
    where: { orderNo: { startsWith: ORDER_PREFIX } },
    select: { id: true },
  });
  await prisma.order.deleteMany({ where: { id: { in: orders.map((row) => row.id) } } });
  const suppliers = await prisma.supplier.findMany({
    where: { name: { startsWith: 'P4S Supplier ' } },
    select: { id: true },
  });
  await prisma.supplierAccount.deleteMany({
    where: { supplierId: { in: suppliers.map((row) => row.id) } },
  });
  await prisma.supplier.deleteMany({ where: { id: { in: suppliers.map((row) => row.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
}

describeDb('Simulation automation (P4.21, P4.38)', () => {
  beforeAll(async () => {
    // Set the environment before importing AppModule: ConfigModule.forRoot
    // validates and caches env when the module is defined.
    process.env.ENABLE_SIMULATION = 'true';
    const { AppModule } = await import('../app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    await cleanup();

    buyer = await createUser(['buyer']);
    otherBuyer = await createUser(['buyer']);
    supplierUser = await createUser(['supplier']);
    admin = await createUser(['admin', 'admin_ops']);

    const supplier = await prisma.supplier.create({
      data: {
        name: `P4S Supplier ${Date.now()}`,
        contactName: `P4S Supplier ${Date.now()}`,
        status: 'ACTIVE',
      },
    });
    supplierId = supplier.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true },
    });
  }, 90_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
    delete process.env.ENABLE_SIMULATION;
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function createOrder(status: 'PRODUCTION' | 'SHIPPING'): Promise<string> {
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}${randomUUID().slice(0, 12)}`,
        buyerId: buyer.id,
        supplierId,
        status,
        stageIndex: orderStageIndex(status),
        totalAmount: 26_000,
        depositAmount: 0,
        currency: 'VND',
      },
    });
    return order.id;
  }

  it('pump advances production, shipment and claim proposal without money moves', async () => {
    const productionOrderId = await createOrder('PRODUCTION');
    const shippingOrderId = await createOrder('SHIPPING');
    const shipment = await prisma.shipment.create({
      data: {
        orderId: shippingOrderId,
        carrier: 'DEMO',
        trackingNo: 'P4S-SHIP-1',
        status: 'PREPARING',
        shippedAt: new Date(),
      },
    });
    const claim = await prisma.claim.create({
      data: {
        claimNo: `CVC-CLM-${randomUUID().slice(0, 12).toUpperCase()}`,
        orderId: productionOrderId,
        type: 'QUALITY',
        reason: 'Mô phỏng khiếu nại',
        status: 'OPEN',
        filedById: buyer.id,
      },
    });

    const auto = await api()
      .post(`/api/v1/simulation/orders/${productionOrderId}/auto`)
      .set(auth(buyer))
      .send({ enabled: true });
    expect(auto.status).toBe(200);
    expect(auto.body.enabled).toBe(true);

    expect(
      (
        await api()
          .post(`/api/v1/simulation/orders/${shippingOrderId}/auto`)
          .set(auth(admin))
          .send({ enabled: true })
      ).status,
    ).toBe(200);

    // A different buyer cannot automate somebody else's order.
    const stranger = await api()
      .post(`/api/v1/simulation/orders/${productionOrderId}/auto`)
      .set(auth(otherBuyer))
      .send({ enabled: true });
    expect(stranger.status).toBe(404);

    const pumped = await api().post('/api/v1/simulation/pump').set(auth(admin)).send({});
    expect(pumped.status).toBe(200);
    expect(pumped.body.orders).toHaveLength(2);

    const production = await prisma.order.findUniqueOrThrow({ where: { id: productionOrderId } });
    expect(production.status).toBe('QC');
    const claimAfter = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    expect(claimAfter.status).toBe('PROPOSED');
    // No claim refund and no payment/payout rows were created by the pump.
    expect(await prisma.refund.count({ where: { claimId: claim.id } })).toBe(0);

    const shipmentAfter = await prisma.shipment.findUniqueOrThrow({
      where: { id: shipment.id },
    });
    expect(shipmentAfter.status).toBe('DELIVERED');
    expect(shipmentAfter.deliveredAt).toBeTruthy();

    const status = await api()
      .get(`/api/v1/simulation/orders/${productionOrderId}`)
      .set(auth(admin));
    expect(status.status).toBe(200);
    expect(status.body.enabled).toBe(true);
    expect(status.body.lastPumpedAt).toBeTruthy();
  });

  it('simulateDay sells from the shelf and never moves money', async () => {
    const category = await prisma.category.create({
      data: { name: `P4S Sim Category ${Date.now()}`, slug: `p4s-sim-${Date.now()}` },
    });
    const product = await prisma.product.create({
      data: { categoryId: category.id, sku: SIM_SKU, name: 'P4S sim product' },
    });
    const store = await prisma.store.create({ data: { name: SIM_STORE_NAME } });
    const base = {
      capacity: 10,
      createdById: admin.id,
      costPrice: 100_000,
      retailPrice: 120_000,
      participantShareRate: 0.2,
      retailerShareRate: 0.1,
      cvcFeeRate: 0.1,
      lines: { create: [{ productId: product.id, plannedQty: 10 }] },
    };
    const lot = await prisma.campaign.create({
      data: { ...base, name: `${SIM_LOT_PREFIX}${Date.now()}`, stage: 'DISTRIBUTION' },
    });
    const draft = await prisma.campaign.create({
      data: { ...base, name: `${SIM_LOT_PREFIX}draft ${Date.now()}` },
    });
    const inventoryLot = await prisma.inventoryLot.create({
      data: { productId: product.id, campaignId: lot.id },
    });
    await prisma.inventoryBalance.create({
      data: { lotId: inventoryLot.id, storeId: store.id, quantity: 10 },
    });
    const listing = await prisma.resaleListing.create({
      data: {
        campaignId: lot.id,
        productId: product.id,
        lotId: inventoryLot.id,
        storeId: store.id,
        salePrice: 120_000,
        quantityRemaining: 10,
        isActive: true,
      },
    });

    const blocked = await api()
      .post(`/api/v1/simulation/campaigns/${draft.id}/simulate-day`)
      .set(auth(admin))
      .send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('SIM_LOT_NOT_DISTRIBUTING');

    await api()
      .post(`/api/v1/simulation/campaigns/${lot.id}/simulate-day`)
      .set(auth(buyer))
      .send({})
      .expect(403);

    const day = await api()
      .post(`/api/v1/simulation/campaigns/${lot.id}/simulate-day`)
      .set(auth(admin))
      .send({ units: 4 });
    expect(day.status).toBe(200);
    expect(day.body).toMatchObject({
      campaignId: lot.id,
      units: 4,
      revenue: 480_000,
      leftOnShelf: 6,
      sales: [{ storeId: store.id, amount: 480_000 }],
    });

    const sale = await prisma.sale.findFirstOrThrow({
      where: { campaignId: lot.id },
      include: { lines: true },
    });
    expect(Number(sale.totalAmount)).toBe(480_000);
    expect(sale.soldById).toBe(admin.id);
    expect(sale.lines).toHaveLength(1);
    expect(sale.lines[0]).toMatchObject({ productId: product.id, quantity: 4 });
    expect(Number(sale.lines[0].unitPrice)).toBe(120_000);
    expect(
      await prisma.resaleListing.findUniqueOrThrow({
        where: { id: listing.id },
        select: { quantityRemaining: true },
      }),
    ).toEqual({ quantityRemaining: 6 });

    // The counter stock leaves with the sale row it belongs to.
    const movement = await prisma.inventoryMovement.findFirstOrThrow({
      where: { lotId: inventoryLot.id, type: 'ISSUE' },
    });
    expect(movement).toMatchObject({
      storeId: store.id,
      quantity: -4,
      referenceType: 'sale',
      referenceId: sale.id,
    });
    expect(
      await prisma.inventoryBalance.findFirstOrThrow({
        where: { lotId: inventoryLot.id, storeId: store.id },
        select: { quantity: true },
      }),
    ).toEqual({ quantity: 6 });
    expect(
      await prisma.ledgerTransaction.count({
        where: { refType: { in: ['sale', 'settlement'] }, refId: sale.id },
      }),
    ).toBe(0);

    // Without units the day takes about a third, and never more than the shelf.
    const auto = await api()
      .post(`/api/v1/simulation/campaigns/${lot.id}/simulate-day`)
      .set(auth(admin))
      .send({});
    expect(auto.body).toMatchObject({ units: 3, revenue: 360_000, leftOnShelf: 3 });
    const over = await api()
      .post(`/api/v1/simulation/campaigns/${lot.id}/simulate-day`)
      .set(auth(admin))
      .send({ units: 500 });
    expect(over.body).toMatchObject({ units: 3, leftOnShelf: 0 });
    const empty = await api()
      .post(`/api/v1/simulation/campaigns/${lot.id}/simulate-day`)
      .set(auth(admin))
      .send({});
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ units: 0, revenue: 0, sales: [] });
    const dayTotals = await prisma.sale.aggregate({
      where: { campaignId: lot.id },
      _sum: { totalAmount: true },
    });
    expect(Number(dayTotals._sum.totalAmount)).toBe(1_200_000);
  });
});
