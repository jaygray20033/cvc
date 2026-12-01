import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { DISCREPANCY_LOCATION, TRANSIT_LOCATION } from './retail-stock';

// P4.41/P4.42 integration — allocation + transfer stock conservation, short
// receipt to discrepancy with a warning, POS sale oversell/duplicate guards,
// CSV import preview/partial/atomic behaviour and reversal as the cancel path.
// RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = 'p4d-pos-test-';
const SKU_PREFIX = 'CVC-P4D-POS-';
const NAME_PREFIX = 'P4D POS ';
const STORE_PREFIX = 'P4D-POS-';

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
let outsider: TestUser;
let categoryId: string;
let storeA: string;
let storeB: string;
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
      // products.sku is VARCHAR(32); keep the run tag short.
      sku: `${SKU_PREFIX}${RUN.slice(-4)}-${productSeq}`,
      name: `${NAME_PREFIX}${label} ${productSeq}`,
    },
  });
  return product.id;
}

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
  return lot.id;
}

// Total units of a lot across every location, including the virtual transit and
// discrepancy buckets — this is what a transfer must keep constant.
async function lotTotal(lotId: string): Promise<number> {
  const agg = await prisma.inventoryBalance.aggregate({
    where: { lotId },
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

function allocate(
  actor: TestUser,
  campaignId: string,
  storeId: string,
  productId: string,
  quantity: number,
) {
  return api()
    .post('/api/v1/admin/allocations')
    .set(auth(actor))
    .set(idempotency())
    .send({ campaignId, storeId, lines: [{ productId, quantity }] });
}

function advanceAllocation(actor: TestUser, id: string) {
  return api().post(`/api/v1/allocations/${id}/next`).set(auth(actor)).set(idempotency()).send({});
}

function createTransfer(
  actor: TestUser,
  input: {
    fromStoreId: string;
    toStoreId: string;
    productId: string;
    lotId?: string;
    campaignId?: string;
    quantity: number;
  },
) {
  return api().post('/api/v1/transfers').set(auth(actor)).set(idempotency()).send(input);
}

function receiveTransfer(
  actor: TestUser,
  id: string,
  receivedQuantity: number,
  extra: Record<string, unknown> = {},
) {
  return api()
    .post(`/api/v1/transfers/${id}/receive`)
    .set(auth(actor))
    .set(idempotency())
    .send({ receivedQuantity, ...extra });
}

function createSale(actor: TestUser, body: Record<string, unknown>) {
  return api().post('/api/v1/retail/sales').set(auth(actor)).set(idempotency()).send(body);
}

function importCsv(actor: TestUser, body: Record<string, unknown>) {
  return api().post('/api/v1/retail/sales/import').set(auth(actor)).set(idempotency()).send(body);
}

function scanSale(actor: TestUser, body: Record<string, unknown>) {
  return api().post('/api/v1/retail/sales/scan').set(auth(actor)).set(idempotency()).send(body);
}

function posSync(actor: TestUser, body: Record<string, unknown>) {
  return api().post('/api/v1/retail/sales/pos-sync').set(auth(actor)).set(idempotency()).send(body);
}

function reverseSale(actor: TestUser, id: string, reason = 'Khách trả hàng') {
  return api()
    .post(`/api/v1/retail/sales/${id}/reverse`)
    .set(auth(actor))
    .set(idempotency())
    .send({ reason });
}

describeDb('Allocations, transfers and POS sales (P4.41, P4.42)', () => {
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
    outsider = await createUser(['retailer']);

    const category = await prisma.category.create({
      data: { name: `P4D POS Category ${RUN}`, slug: `p4d-pos-${RUN}-${Date.now()}` },
    });
    categoryId = category.id;

    const storeRowA = await prisma.store.create({
      data: {
        ownerId: retailer.id,
        name: `P4D POS Store A ${RUN}`,
        code: `${STORE_PREFIX}${RUN}-A`,
        isActive: true,
      },
    });
    storeA = storeRowA.id;
    const storeRowB = await prisma.store.create({
      data: {
        ownerId: otherRetailer.id,
        name: `P4D POS Store B ${RUN}`,
        code: `${STORE_PREFIX}${RUN}-B`,
        isActive: true,
      },
    });
    storeB = storeRowB.id;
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
      where: {
        OR: [{ productId: { in: productIds } }, { campaignId: { in: campaignIds } }],
      },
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
    await prisma.saleImport.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.transfer.deleteMany({
      where: { OR: [{ fromStoreId: { in: storeIds } }, { toStoreId: { in: storeIds } }] },
    });
    await prisma.allocation.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.inventoryMovement.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryBalance.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryLot.deleteMany({ where: { id: { in: lotIds } } });

    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.idempotencyKey.deleteMany({
      where: {
        OR: [
          { scope: { startsWith: '/api/v1/admin/allocations' } },
          { scope: { startsWith: '/api/v1/allocations' } },
          { scope: { startsWith: '/api/v1/transfers' } },
          { scope: { startsWith: '/api/v1/retail/sales' } },
        ],
      },
    });
  }

  it('keeps total stock constant through a full transfer receipt (DoD)', async () => {
    const productId = await makeProduct('transfer-full');
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 10 });
    const before = await lotTotal(lotId);
    expect(before).toBe(10);

    const created = await createTransfer(retailer, {
      fromStoreId: storeA,
      toStoreId: storeB,
      productId,
      lotId,
      quantity: 4,
    }).expect(201);
    expect(created.body).toMatchObject({ status: 'IN_TRANSIT', quantity: 4 });
    const transferId = created.body.id as string;

    // Dispatch moves the units out of store A into the transit bucket.
    expect(await balanceAt(lotId, storeA)).toBe(6);
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(4);
    expect(await balanceAt(lotId, storeB)).toBe(0);
    expect(await lotTotal(lotId)).toBe(before);

    // An outsider cannot confirm receipt.
    await receiveTransfer(outsider, transferId, 4).expect(403);

    const received = await receiveTransfer(otherRetailer, transferId, 4).expect(200);
    expect(received.body).toMatchObject({
      status: 'RECEIVED',
      receivedQuantity: 4,
      discrepancyQuantity: 0,
    });
    expect(await balanceAt(lotId, storeA)).toBe(6);
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(0);
    expect(await balanceAt(lotId, storeB)).toBe(4);
    expect(await lotTotal(lotId)).toBe(before);

    // A second receipt is refused and changes nothing.
    const again = await receiveTransfer(otherRetailer, transferId, 4).expect(409);
    expect(again.body.code).toBe('INVALID_TRANSFER_STATE');
    expect(await lotTotal(lotId)).toBe(before);
  }, 90_000);

  it('records a short receipt as DISCREPANCY and warns (DoD)', async () => {
    const productId = await makeProduct('transfer-short');
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 8 });
    const before = await lotTotal(lotId);

    const created = await createTransfer(retailer, {
      fromStoreId: storeA,
      toStoreId: storeB,
      productId,
      quantity: 8,
    }).expect(201);
    const transferId = created.body.id as string;

    const received = await receiveTransfer(otherRetailer, transferId, 5, {
      discrepancyReason: 'Rách bao bì',
    }).expect(200);
    expect(received.body).toMatchObject({
      status: 'DISCREPANCY',
      receivedQuantity: 5,
      discrepancyQuantity: 3,
      discrepancyReason: 'Rách bao bì',
    });

    // Missing units go to the discrepancy bucket so the total is conserved.
    expect(await balanceAt(lotId, storeA)).toBe(0);
    expect(await balanceAt(lotId, storeB)).toBe(5);
    expect(await balanceAt(lotId, DISCREPANCY_LOCATION)).toBe(3);
    expect(await lotTotal(lotId)).toBe(before);

    // The sender and ops are warned (mandatory discrepancy event).
    expect(
      await prisma.notification.count({
        where: { userId: retailer.id, event: 'retail.transfer_discrepancy' },
      }),
    ).toBeGreaterThanOrEqual(1);
    expect(
      await prisma.notification.count({
        where: { userId: ops.id, event: 'retail.transfer_discrepancy' },
      }),
    ).toBeGreaterThanOrEqual(1);

    // Over-receipt is rejected outright.
    const fresh = await createTransfer(retailer, {
      fromStoreId: storeA,
      toStoreId: storeB,
      productId,
      quantity: 1,
    }).expect(409);
    expect(fresh.body.code).toBe('TRANSFER_STOCK_SHORT');
  }, 90_000);

  it('moves an allocation through allocated -> in_transit -> received', async () => {
    const campaignId = await makeCampaign();
    const productId = await makeProduct('allocation');
    const lotId = await seedStock({ productId, storeId: '', quantity: 10, campaignId });
    const before = await lotTotal(lotId);

    const created = await allocate(ops, campaignId, storeA, productId, 4).expect(201);
    expect(created.body).toMatchObject({ status: 'ALLOCATED', totalQuantity: 4 });
    const allocationId = created.body.id as string;
    expect(await balanceAt(lotId, '')).toBe(6);
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(4);

    // The store owner acknowledges transit, then receipt.
    const transit = await advanceAllocation(retailer, allocationId).expect(200);
    expect(transit.body.status).toBe('IN_TRANSIT');
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(4);
    expect(await balanceAt(lotId, storeA)).toBe(0);

    const received = await advanceAllocation(retailer, allocationId).expect(200);
    expect(received.body.status).toBe('RECEIVED');
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(0);
    expect(await balanceAt(lotId, storeA)).toBe(4);
    expect(await lotTotal(lotId)).toBe(before);

    // No further transition from RECEIVED.
    const done = await advanceAllocation(retailer, allocationId).expect(409);
    expect(done.body.code).toBe('INVALID_ALLOCATION_STATE');

    // An unrelated retailer cannot see the allocation (404, no existence leak).
    await api().get(`/api/v1/allocations/${allocationId}`).set(auth(outsider)).expect(404);
  }, 90_000);

  it('refuses an allocation larger than the central stock', async () => {
    const campaignId = await makeCampaign();
    const productId = await makeProduct('allocation-short');
    await seedStock({ productId, storeId: '', quantity: 2, campaignId });

    const res = await allocate(ops, campaignId, storeA, productId, 5).expect(409);
    expect(res.body.code).toBe('ALLOCATION_STOCK_SHORT');
    expect(
      await prisma.inventoryBalance.aggregate({
        where: { lot: { productId } },
        _sum: { quantity: true },
      }),
    ).toMatchObject({ _sum: { quantity: 2 } });
  }, 60_000);

  it('blocks selling more than the store has (DoD)', async () => {
    const productId = await makeProduct('oversell');
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 3 });

    const res = await createSale(retailer, {
      storeId: storeA,
      lines: [{ productId, quantity: 4, unitPrice: 120_000 }],
    }).expect(409);
    expect(res.body.code).toBe('SALE_STOCK_SHORT');
    expect(await balanceAt(lotId, storeA)).toBe(3);
    expect(await prisma.sale.count({ where: { storeId: storeA, kind: 'SALE' } })).toBe(0);
  }, 60_000);

  it('dedupes a manual sale by its transaction code', async () => {
    const productId = await makeProduct('dedupe');
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 5 });
    const clientRef = `TX-${RUN}-${randomUUID()}`;

    const first = await createSale(retailer, {
      storeId: storeA,
      clientRef,
      lines: [{ productId, quantity: 2, unitPrice: 120_000 }],
    }).expect(201);
    expect(first.body).toMatchObject({
      source: 'MANUAL',
      status: 'COMPLETED',
      totalAmount: 240_000,
    });
    expect(first.body.lines[0]).toMatchObject({
      quantity: 2,
      unitPrice: 120_000,
      lineTotal: 240_000,
    });
    expect(await balanceAt(lotId, storeA)).toBe(3);

    const duplicate = await createSale(retailer, {
      storeId: storeA,
      clientRef,
      lines: [{ productId, quantity: 2, unitPrice: 120_000 }],
    }).expect(409);
    expect(duplicate.body.code).toBe('SALE_DUPLICATE');
    expect(await balanceAt(lotId, storeA)).toBe(3);
  }, 60_000);

  it('previews, imports partially and dedupes the same CSV file (DoD)', async () => {
    const productId = await makeProduct('csv');
    const sku = (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).sku;
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 10 });

    const content = [
      'sku,quantity,unitPrice,soldAt',
      `${sku},2,120000,2026-12-01`,
      `UNKNOWN-${RUN},1,90000,2026-12-01`,
    ].join('\n');

    // Preview does not write a batch or a sale.
    const preview = await importCsv(retailer, {
      storeId: storeA,
      fileName: `p4d-${RUN}.csv`,
      content,
      onError: 'skip',
      dryRun: true,
    }).expect(201);
    expect(preview.body).toMatchObject({
      totalRows: 2,
      successRows: 1,
      failedRows: 1,
      status: 'PARTIAL',
    });
    expect(preview.body.importId).toBeUndefined();
    expect(preview.body.errors[0]).toMatchObject({ code: 'SALE_SKU_UNKNOWN' });
    expect(await prisma.saleImport.count({ where: { storeId: storeA } })).toBe(0);
    expect(await balanceAt(lotId, storeA)).toBe(10);

    // A real partial import writes the valid row and reports the bad one.
    const partial = await importCsv(retailer, {
      storeId: storeA,
      fileName: `p4d-${RUN}.csv`,
      content,
      onError: 'skip',
    }).expect(201);
    expect(partial.body).toMatchObject({ status: 'PARTIAL', successRows: 1, failedRows: 1 });
    const importId = partial.body.importId as string;
    expect(importId).toBeTruthy();
    expect(await prisma.sale.count({ where: { saleImportId: importId } })).toBe(1);
    expect(await balanceAt(lotId, storeA)).toBe(8);

    const result = await api()
      .get(`/api/v1/retail/sales/import/${importId}`)
      .set(auth(retailer))
      .expect(200);
    expect(result.body).toMatchObject({ status: 'PARTIAL', successRows: 1, failedRows: 1 });
    expect(result.body.sales).toHaveLength(1);

    // Re-uploading the same file content is rejected by the file hash.
    const duplicate = await importCsv(retailer, {
      storeId: storeA,
      fileName: `p4d-${RUN}-again.csv`,
      content,
      onError: 'skip',
    }).expect(409);
    expect(duplicate.body.code).toBe('SALE_IMPORT_DUPLICATE');
    expect(await balanceAt(lotId, storeA)).toBe(8);
  }, 90_000);

  it('cancels the whole file on a bad row when onError is abort', async () => {
    const productId = await makeProduct('csv-abort');
    const sku = (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).sku;
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 6 });

    const content = [
      'sku,quantity,unitPrice,soldAt',
      `${sku},2,120000,2026-12-01`,
      `${sku},-1,120000,2026-12-01`,
    ].join('\n');

    const res = await importCsv(retailer, {
      storeId: storeA,
      fileName: `p4d-${RUN}-abort.csv`,
      content,
      onError: 'abort',
    }).expect(201);
    expect(res.body).toMatchObject({ status: 'FAILED', successRows: 0, failedRows: 1 });
    const importId = res.body.importId as string;
    expect(await prisma.sale.count({ where: { saleImportId: importId } })).toBe(0);
    expect(await balanceAt(lotId, storeA)).toBe(6);

    const batch = await prisma.saleImport.findUniqueOrThrow({ where: { id: importId } });
    expect(batch.status).toBe('FAILED');
  }, 60_000);

  it('reverses a sale instead of deleting it and restores the stock (DoD)', async () => {
    const productId = await makeProduct('reverse');
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 5 });

    const sale = await createSale(retailer, {
      storeId: storeA,
      lines: [{ productId, quantity: 2, unitPrice: 120_000 }],
    }).expect(201);
    const saleId = sale.body.id as string;
    expect(await balanceAt(lotId, storeA)).toBe(3);

    const reversed = await reverseSale(retailer, saleId).expect(200);
    expect(reversed.body.originalSaleId).toBe(saleId);
    expect(reversed.body.reversal).toMatchObject({ kind: 'REVERSAL', reversalOfId: saleId });

    const original = await prisma.sale.findUniqueOrThrow({ where: { id: saleId } });
    expect(original.status).toBe('REVERSED');
    expect(original.reversalReason).toBe('Khách trả hàng');
    expect(await balanceAt(lotId, storeA)).toBe(5);

    // The original row still exists (never deleted) and cannot be reversed twice.
    expect(await prisma.sale.count({ where: { id: saleId } })).toBe(1);
    const twice = await reverseSale(retailer, saleId).expect(409);
    expect(twice.body.code).toBe('SALE_ALREADY_REVERSED');
  }, 60_000);

  it('records a scan by SKU and dedupes a POS sync batch', async () => {
    const productId = await makeProduct('scan');
    const sku = (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).sku;
    const lotId = await seedStock({ productId, storeId: storeA, quantity: 10 });

    const scanned = await scanSale(retailer, {
      storeId: storeA,
      code: sku,
      quantity: 1,
      unitPrice: 120_000,
    }).expect(200);
    expect(scanned.body).toMatchObject({ source: 'SCAN', status: 'COMPLETED' });
    expect(scanned.body.lines[0]).toMatchObject({ sku, quantity: 1, unitPrice: 120_000 });
    expect(await balanceAt(lotId, storeA)).toBe(9);

    const externalId = `POS-${RUN}-${randomUUID()}`;
    const firstSync = await posSync(retailer, {
      storeId: storeA,
      transactions: [
        {
          externalId,
          lines: [{ productId, quantity: 2, unitPrice: 120_000 }],
        },
      ],
    }).expect(200);
    expect(firstSync.body).toMatchObject({ created: 1, skipped: 0, failed: 0 });
    expect(await balanceAt(lotId, storeA)).toBe(7);

    // Replaying the same batch skips the already-recorded transaction.
    const secondSync = await posSync(retailer, {
      storeId: storeA,
      transactions: [
        {
          externalId,
          lines: [{ productId, quantity: 2, unitPrice: 120_000 }],
        },
      ],
    }).expect(200);
    expect(secondSync.body).toMatchObject({ created: 0, skipped: 1, failed: 0 });
    expect(await balanceAt(lotId, storeA)).toBe(7);
  }, 60_000);

  it('serves the CSV template', async () => {
    const res = await api()
      .get('/api/v1/retail/sales/import/template')
      .set(auth(retailer))
      .expect(200);
    expect(res.text).toContain('sku,quantity,unitPrice,soldAt');
  }, 30_000);
});
