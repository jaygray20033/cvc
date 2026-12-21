import { randomBytes, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContractType, type Prisma as PrismaTypes } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { deleteFixturePayments } from '../payments/proof-cleanup-integration-fixture';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { TRANSIT_LOCATION } from './retail-stock';

// Phase 4D DoD end-to-end — one retailer runs the whole consignment lifecycle
// through the public API:
//   đăng ký → ký + đặt cọc → nhận hàng (allocation) → bán (nhập tay + CSV)
//   → chuyển hàng → kiểm đếm → đối soát → nhận tiền (settlement pay).
// Every step asserts the stored rows (stock, Sale, Settlement, ledger) so a
// green test means the modules agree with each other, not just with themselves.
// RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e5).toString(36)}`
  .toUpperCase()
  .slice(-10);
const EMAIL_PREFIX = 'p4d-e2e-test-';
const SKU_PREFIX = 'CVC-P4D-E2E-';
const NAME_PREFIX = 'P4D E2E ';
const STORE_PREFIX = 'P4D-E2E-';
const BANK_PREFIX = 'P4D E2E Bank ';
const FILE_PREFIX = 'p4d-e2e/';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let redis: RedisService;

interface TestUser {
  id: string;
  email: string;
  accessToken: string;
}

let ops: TestUser;
let finance: TestUser;
let retailer: TestUser;

let categoryId: string;
let productId: string;
let campaignId: string;
let storeA: string;
let storeB: string;
let listingId: string;
let lotId: string;
let registrationId: string;
let flowStart: Date;
let flowEnd: Date;

let depositPaymentId: string;
let allocationId: string;
let transferId: string;
let adjustmentId: string;
let settlementId: string;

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

async function createVerifiedUser(roles: string[] = ['retailer']): Promise<TestUser> {
  const user = await createUser(roles);
  await prisma.kycSubmission.create({ data: { userId: user.id, status: 'APPROVED' } });
  return user;
}

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());
const idempotency = () => ({ 'Idempotency-Key': randomUUID() });

async function balanceAt(lot: string, store: string): Promise<number> {
  const row = await prisma.inventoryBalance.findUnique({
    where: { lotId_storeId: { lotId: lot, storeId: store } },
  });
  return row?.quantity ?? 0;
}

async function lotTotal(lot: string): Promise<number> {
  const agg = await prisma.inventoryBalance.aggregate({
    where: { lotId: lot },
    _sum: { quantity: true },
  });
  return agg._sum.quantity ?? 0;
}

async function withUnlock<T>(fn: (tx: PrismaTypes.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
    const result = await fn(tx);
    await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
    return result;
  });
}

async function makeProofFile(ownerId: string): Promise<string> {
  const file = await prisma.fileObject.create({
    data: {
      ownerType: 'user',
      ownerId,
      bucket: 'p4d-e2e',
      s3Key: `${FILE_PREFIX}${randomUUID()}`,
      purpose: 'payment_proof',
      declaredMime: 'image/png',
      detectedMime: 'image/png',
      sizeBytes: 10,
      status: 'READY',
      scanStatus: 'CLEAN',
      sha256: randomBytes(32).toString('hex'),
    },
  });
  return file.id;
}

async function ledgerBalance(transactionId: string): Promise<{ debit: number; credit: number }> {
  const transaction = await prisma.ledgerTransaction.findUniqueOrThrow({
    where: { id: transactionId },
    include: { entries: true },
  });
  const debit = transaction.entries
    .filter((entry) => entry.side === 'DEBIT')
    .reduce((sum, entry) => sum + Number(entry.amount), 0);
  const credit = transaction.entries
    .filter((entry) => entry.side === 'CREDIT')
    .reduce((sum, entry) => sum + Number(entry.amount), 0);
  return { debit, credit };
}

describeDb('Phase 4D end-to-end consignment flow', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    redis = app.get(RedisService);

    await cleanup();

    ops = await createUser(['admin', 'admin_ops']);
    finance = await createUser(['admin', 'admin_finance']);
    retailer = await createVerifiedUser();

    const category = await prisma.category.create({
      data: { name: `P4D E2E Category ${RUN}`, slug: `p4d-e2e-${RUN}-${Date.now()}` },
    });
    categoryId = category.id;

    const product = await prisma.product.create({
      data: {
        categoryId,
        sku: `${SKU_PREFIX}${RUN}`,
        name: `${NAME_PREFIX}Product ${RUN}`,
        status: 'PUBLISHED',
        priceRef: 120_000,
      },
    });
    productId = product.id;

    const campaign = await prisma.campaign.create({
      data: {
        name: `${NAME_PREFIX}Campaign ${RUN}`,
        capacity: 100,
        deadline: new Date(Date.now() + 30 * 86_400_000),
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
      },
    });
    campaignId = campaign.id;

    storeA = (
      await prisma.store.create({
        data: {
          ownerId: retailer.id,
          name: `${NAME_PREFIX}Store A ${RUN}`,
          code: `${STORE_PREFIX}${RUN}-A`,
          isActive: true,
        },
      })
    ).id;
    storeB = (
      await prisma.store.create({
        data: {
          ownerId: retailer.id,
          name: `${NAME_PREFIX}Store B ${RUN}`,
          code: `${STORE_PREFIX}${RUN}-B`,
          isActive: true,
        },
      })
    ).id;

    listingId = (
      await prisma.resaleListing.create({
        data: {
          campaignId,
          productId,
          storeId: storeA,
          title: `${NAME_PREFIX}Listing ${RUN}`,
          salePrice: 120_000,
          retailerShareAmount: 1_800,
          currency: 'VND',
          quantityRemaining: 8,
          isActive: true,
        },
      })
    ).id;

    // Central warehouse stock: 20 units of the campaign lot.
    const lot = await prisma.inventoryLot.create({
      data: { productId, campaignId, lotNo: `LOT-${RUN}` },
    });
    lotId = lot.id;
    await prisma.inventoryBalance.create({
      data: { lotId, storeId: '', quantity: 20 },
    });
    await prisma.inventoryMovement.create({
      data: {
        lotId,
        storeId: null,
        type: 'RECEIVE',
        quantity: 20,
        referenceType: 'seed',
        referenceId: lotId,
        createdById: ops.id,
      },
    });

    await prisma.receivingAccount.create({
      data: {
        bankName: `${BANK_PREFIX}${RUN}`,
        holderName: 'CVC P4D E2E',
        accountNoEnc: 'x',
        accountNoLast4: '4242',
        accountNoHash: `p4d-e2e-${randomUUID()}`,
        isDefault: true,
        isActive: true,
      },
    });

    // The migration seeds the retail template; recreate a minimal copy if the
    // dev database was reset without it.
    await prisma.contractTemplate.upsert({
      where: { type_version: { type: ContractType.RETAIL, version: 1 } },
      create: {
        id: 'ctpl_retail_v1',
        type: ContractType.RETAIL,
        version: 1,
        title: 'Thỏa thuận hợp tác nhận bán',
        content:
          'THỎA THUẬN NHẬN BÁN {{contractNo}} — {{retailerName}} nhận {{quantity}} đơn vị {{productName}} tại {{storeName}}, giá bán {{salePrice}} {{currency}}, khoản được hưởng {{unitRetailerShare}}/đơn vị (tổng {{totalRetailerShare}}). {{depositClause}} Hoàn hàng {{returnAfterDays}} ngày.',
        isActive: true,
      },
      update: {},
    });
    await prisma.systemSetting.deleteMany({ where: { key: 'retail.depositRate' } });
    await redis.del('setting:retail.depositRate');

    flowStart = new Date(Date.now() - 3_600_000);
    flowEnd = new Date(Date.now() + 3_600_000);
  }, 180_000);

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
    const registrations = await prisma.retailRegistration.findMany({
      where: { userId: { in: userIds } },
      select: { id: true },
    });
    const registrationIds = registrations.map((row) => row.id);
    const payments = await prisma.payment.findMany({
      where: {
        purposeType: 'retail_registration',
        purposeId: { in: registrationIds },
      },
      select: { id: true },
    });
    const paymentIds = payments.map((row) => row.id);
    const settlements = await prisma.settlement.findMany({
      where: { storeId: { in: storeIds } },
      select: { id: true },
    });
    const settlementIds = settlements.map((row) => row.id);
    const ledgerRows = await prisma.ledgerTransaction.findMany({
      where: {
        OR: [
          { refType: 'retail_deposit', refId: { in: paymentIds } },
          { refType: { in: ['settlement', 'settlement_payment'] }, refId: { in: settlementIds } },
        ],
      },
      select: { id: true },
    });
    const ledgerIds = ledgerRows.map((row) => row.id);

    await withUnlock(async (tx) => {
      await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: ledgerIds } } });
      await tx.ledgerTransaction.deleteMany({ where: { id: { in: ledgerIds } } });
    });

    await prisma.reportExport.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.sale.updateMany({
      where: { storeId: { in: storeIds } },
      data: { reversalOfId: null, reversedById: null },
    });
    await prisma.sale.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.saleImport.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.inventoryAdjustment.deleteMany({
      where: { OR: [{ lotId: { in: lotIds } }, { storeId: { in: storeIds } }] },
    });
    await prisma.stockCount.deleteMany({
      where: { OR: [{ lotId: { in: lotIds } }, { storeId: { in: storeIds } }] },
    });
    await prisma.transfer.deleteMany({
      where: { OR: [{ fromStoreId: { in: storeIds } }, { toStoreId: { in: storeIds } }] },
    });
    await prisma.allocation.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.inventoryMovement.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryBalance.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryLot.deleteMany({ where: { id: { in: lotIds } } });
    await prisma.settlement.deleteMany({ where: { id: { in: settlementIds } } });
    await prisma.contract.deleteMany({
      where: { ownerType: 'retail_registration', ownerId: { in: registrationIds } },
    });
    await deleteFixturePayments(prisma, paymentIds);
    await prisma.retailRegistration.deleteMany({ where: { id: { in: registrationIds } } });
    await prisma.resaleListing.deleteMany({
      where: { OR: [{ campaignId: { in: campaignIds } }, { storeId: { in: storeIds } }] },
    });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.receivingAccount.deleteMany({
      where: { bankName: { startsWith: BANK_PREFIX } },
    });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (categoryId) await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.idempotencyKey.deleteMany({
      where: {
        OR: [
          { scope: { startsWith: '/api/v1/retail' } },
          { scope: { startsWith: '/api/v1/admin/retail' } },
          { scope: { startsWith: '/api/v1/admin/allocations' } },
          { scope: { startsWith: '/api/v1/allocations' } },
          { scope: { startsWith: '/api/v1/transfers' } },
          { scope: { startsWith: '/api/v1/inventory' } },
          { scope: { startsWith: '/api/v1/admin/inventory' } },
          { scope: { startsWith: '/api/v1/admin/settlements' } },
          { scope: { startsWith: '/api/v1/retail/settlements' } },
          { scope: { startsWith: '/api/v1/reports' } },
        ],
      },
    });

    const accounts = await prisma.ledgerAccount.findMany({
      where: {
        code: {
          in: [...userIds.map((id) => `CUS-${id}`), ...storeIds.map((id) => `CVC-SETTLE-${id}`)],
        },
      },
      select: { id: true, entries: { select: { id: true }, take: 1 } },
    });
    await prisma.ledgerAccount.deleteMany({
      where: {
        id: { in: accounts.filter((row) => row.entries.length === 0).map((row) => row.id) },
      },
    });
    await prisma.systemSetting.deleteMany({ where: { key: 'retail.depositRate' } });
    await redis.del('setting:retail.depositRate');
  }

  it('1. đăng ký nhận bán giữ đúng số lượng và yêu cầu đặt cọc', async () => {
    const created = await api()
      .post('/api/v1/retail/registrations')
      .set(auth(retailer))
      .set(idempotency())
      .send({ listingId, storeId: storeA, quantity: 8 })
      .expect(201);

    registrationId = created.body.id as string;
    expect(created.body).toMatchObject({
      status: 'REGISTERED',
      quantity: 8,
      depositRequired: true,
      depositAmount: 240_000,
    });
    expect(created.body.registrationNo).toMatch(/^CVC-RR-/);

    const listing = await prisma.resaleListing.findUniqueOrThrow({ where: { id: listingId } });
    expect(listing.quantityRemaining).toBe(0);
  }, 60_000);

  it('2. ký thỏa thuận và duyệt đặt cọc để kích hoạt đăng ký', async () => {
    const approved = await api()
      .post(`/api/v1/admin/retail/registrations/${registrationId}/approve`)
      .set(auth(ops))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(approved.body.status).toBe('PENDING_SIGN');

    const signed = await api()
      .post(`/api/v1/retail/registrations/${registrationId}/sign`)
      .set(auth(retailer))
      .set(idempotency())
      .send({ method: 'MANUAL' })
      .expect(200);
    expect(signed.body).toMatchObject({
      status: 'PENDING_DEPOSIT',
      depositRequired: true,
      depositAmount: '240000',
    });

    const request = await api()
      .post(`/api/v1/retail/registrations/${registrationId}/deposit`)
      .set(auth(retailer))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(request.body).toMatchObject({
      depositAmount: '240000',
      payment: { status: 'AWAITING_PROOF', amount: '240000', currency: 'VND' },
    });
    depositPaymentId = request.body.payment.id as string;

    const proofFileId = await makeProofFile(retailer.id);
    const proof = await api()
      .post(`/api/v1/retail/registrations/${registrationId}/deposit`)
      .set(auth(retailer))
      .set(idempotency())
      .send({
        fileObjectId: proofFileId,
        amount: 240_000,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `E2E${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`,
      })
      .expect(200);
    expect(proof.body.payment.status).toBe('PROOF_SUBMITTED');

    // Only finance approves the deposit, and only then is the registration ACTIVE.
    await api()
      .post(`/api/v1/admin/retail/registrations/${registrationId}/deposit/approve`)
      .set(auth(ops))
      .set(idempotency())
      .send({ receivedAmount: 240_000 })
      .expect(403);

    const activated = await api()
      .post(`/api/v1/admin/retail/registrations/${registrationId}/deposit/approve`)
      .set(auth(finance))
      .set(idempotency())
      .send({ receivedAmount: 240_000 })
      .expect(200);
    expect(activated.body).toMatchObject({ registrationId, status: 'ACTIVE' });

    const registration = await prisma.retailRegistration.findUniqueOrThrow({
      where: { id: registrationId },
    });
    expect(registration.status).toBe('ACTIVE');
    expect(registration.activatedAt).not.toBeNull();

    const { debit, credit } = await ledgerBalance(activated.body.ledgerTransactionId as string);
    expect(debit).toBe(240_000);
    expect(credit).toBe(240_000);
  }, 90_000);

  it('3. nhận hàng: phân bổ từ kho trung tâm tới điểm bán', async () => {
    const created = await api()
      .post('/api/v1/admin/allocations')
      .set(auth(ops))
      .set(idempotency())
      .send({ campaignId, storeId: storeA, lines: [{ productId, quantity: 8 }] })
      .expect(201);
    allocationId = created.body.id as string;
    expect(created.body).toMatchObject({ status: 'ALLOCATED', totalQuantity: 8 });
    expect(await balanceAt(lotId, '')).toBe(12);
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(8);

    const transit = await api()
      .post(`/api/v1/allocations/${allocationId}/next`)
      .set(auth(retailer))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(transit.body.status).toBe('IN_TRANSIT');

    const received = await api()
      .post(`/api/v1/allocations/${allocationId}/next`)
      .set(auth(retailer))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(received.body.status).toBe('RECEIVED');
    expect(await balanceAt(lotId, storeA)).toBe(8);
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(0);
    expect(await lotTotal(lotId)).toBe(20);
  }, 90_000);

  it('4. bán hàng: nhập tay và nhập CSV đều trừ tồn đúng', async () => {
    const manual = await api()
      .post('/api/v1/retail/sales')
      .set(auth(retailer))
      .set(idempotency())
      .send({
        storeId: storeA,
        campaignId,
        clientRef: `E2E-${RUN}-MANUAL`,
        lines: [{ productId, quantity: 2, unitPrice: 120_000 }],
      })
      .expect(201);
    expect(manual.body).toMatchObject({
      source: 'MANUAL',
      status: 'COMPLETED',
      totalAmount: 240_000,
    });

    const product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    const soldAt = new Date(flowStart.getTime() + 60_000).toISOString();
    const content = ['sku,quantity,unitPrice,soldAt', `${product.sku},2,120000,${soldAt}`].join(
      '\n',
    );
    const imported = await api()
      .post('/api/v1/retail/sales/import')
      .set(auth(retailer))
      .set(idempotency())
      .send({
        storeId: storeA,
        campaignId,
        fileName: `p4d-e2e-${RUN}.csv`,
        content,
        onError: 'abort',
      })
      .expect(201);
    expect(imported.body).toMatchObject({
      status: 'COMPLETED',
      successRows: 1,
      failedRows: 0,
    });

    expect(await balanceAt(lotId, storeA)).toBe(4);
    const sales = await prisma.sale.findMany({ where: { storeId: storeA, status: 'COMPLETED' } });
    expect(sales).toHaveLength(2);
    expect(sales.reduce((sum, sale) => sum + Number(sale.totalAmount), 0)).toBe(480_000);
  }, 90_000);

  it('5. chuyển hàng sang điểm bán khác và nhận đủ, tồn bảo toàn', async () => {
    const before = await lotTotal(lotId);
    const created = await api()
      .post('/api/v1/transfers')
      .set(auth(retailer))
      .set(idempotency())
      .send({
        fromStoreId: storeA,
        toStoreId: storeB,
        productId,
        lotId,
        campaignId,
        quantity: 2,
      })
      .expect(201);
    transferId = created.body.id as string;
    expect(created.body).toMatchObject({ status: 'IN_TRANSIT', quantity: 2 });
    expect(await balanceAt(lotId, storeA)).toBe(2);
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(2);

    const received = await api()
      .post(`/api/v1/transfers/${transferId}/receive`)
      .set(auth(retailer))
      .set(idempotency())
      .send({ receivedQuantity: 2 })
      .expect(200);
    expect(received.body).toMatchObject({
      status: 'RECEIVED',
      receivedQuantity: 2,
      discrepancyQuantity: 0,
    });
    expect(await balanceAt(lotId, storeA)).toBe(2);
    expect(await balanceAt(lotId, storeB)).toBe(2);
    expect(await balanceAt(lotId, TRANSIT_LOCATION)).toBe(0);
    expect(await lotTotal(lotId)).toBe(before);
  }, 90_000);

  it('6. kiểm đếm tạo điều chỉnh chênh lệch có lý do và duyệt', async () => {
    const counted = await api()
      .post('/api/v1/inventory/stock-counts')
      .set(auth(retailer))
      .set(idempotency())
      .send({
        storeId: storeA,
        lotId,
        countedQuantity: 1,
        reason: 'E2E kiểm kê thiếu 1 đơn vị',
      })
      .expect(201);
    adjustmentId = counted.body.id as string;
    expect(counted.body).toMatchObject({ status: 'PENDING', quantity: -1, storeId: storeA });
    expect(counted.body.stockCountId).toBeTruthy();
    // The count alone never edits stock.
    expect(await balanceAt(lotId, storeA)).toBe(2);

    const approved = await api()
      .post(`/api/v1/admin/inventory/adjustments/${adjustmentId}/approve`)
      .set(auth(ops))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(approved.body.status).toBe('APPROVED');

    const stockCount = await prisma.stockCount.findFirstOrThrow({
      where: { adjustmentId },
    });
    expect(stockCount.status).toBe('APPROVED');
    expect(stockCount.differenceQuantity).toBe(-1);

    expect(await balanceAt(lotId, storeA)).toBe(1);
    const adjustmentMovement = await prisma.inventoryMovement.findFirst({
      where: { lotId, storeId: storeA, type: 'ADJUST', referenceId: adjustmentId },
    });
    expect(adjustmentMovement?.quantity).toBe(-1);
    // The central warehouse still holds the 12 units never allocated, so the lot
    // total is central 12 + storeA 1 + storeB 2 = 15 after the counted loss.
    expect(await lotTotal(lotId)).toBe(15);
  }, 90_000);

  it('7. đối soát doanh thu kỳ bán thực tế', async () => {
    const generated = await api()
      .post('/api/v1/admin/settlements/generate')
      .set(auth(ops))
      .set(idempotency())
      .send({
        storeId: storeA,
        periodStart: flowStart.toISOString(),
        periodEnd: flowEnd.toISOString(),
        periodType: 'MONTHLY',
      })
      .expect(201);
    settlementId = generated.body.id as string;
    // 2 sales x 240,000 = 480,000; 10% earning = 48,000; due 432,000.
    expect(generated.body).toMatchObject({
      status: 'DRAFT',
      saleCount: 2,
      salesRevenue: 480_000,
      retailerEarning: 48_000,
      amountDue: 432_000,
      debtAmount: 432_000,
    });

    const saleRows = await prisma.sale.findMany({
      where: { storeId: storeA, status: 'COMPLETED' },
    });
    expect(saleRows.reduce((sum, sale) => sum + Number(sale.totalAmount), 0)).toBe(
      generated.body.salesRevenue,
    );

    const confirmed = await api()
      .post(`/api/v1/retail/settlements/${settlementId}/confirm`)
      .set(auth(retailer))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(confirmed.body.status).toBe('CONFIRMED_BY_RETAILER');
  }, 60_000);

  it('8. nhận tiền: duyệt + nộp đối soát, sổ cái cân bằng, báo cáo khớp', async () => {
    const approved = await api()
      .post(`/api/v1/admin/settlements/${settlementId}/approve`)
      .set(auth(finance))
      .set(idempotency())
      .send({})
      .expect(200);
    expect(approved.body.status).toBe('APPROVED');
    const approvedLedger = await ledgerBalance(approved.body.ledgerTransactionId as string);
    // DEBIT receivable 432,000 + DEBIT earning expense 48,000 = CREDIT revenue 480,000.
    expect(approvedLedger.debit).toBe(480_000);
    expect(approvedLedger.credit).toBe(480_000);

    const paid = await api()
      .post(`/api/v1/admin/settlements/${settlementId}/pay`)
      .set(auth(finance))
      .set(idempotency())
      .send({ transactionRef: `E2E-BANK-${RUN}` })
      .expect(200);
    expect(paid.body).toMatchObject({
      status: 'PAID',
      debtAmount: 0,
      paymentTransactionRef: `E2E-BANK-${RUN}`,
    });
    const paidLedger = await ledgerBalance(paid.body.paymentLedgerTransactionId as string);
    expect(paidLedger.debit).toBe(432_000);
    expect(paidLedger.credit).toBe(432_000);

    const report = await api()
      .get(
        `/api/v1/reports/retailer?from=${flowStart.toISOString()}&to=${flowEnd.toISOString()}&refresh=true`,
      )
      .set(auth(retailer))
      .expect(200);
    const summary = Object.fromEntries(
      (report.body.summary as Array<{ key: string; value: unknown }>).map((row) => [
        row.key,
        row.value,
      ]),
    );
    expect(summary.netSales).toBe('480000.00');
    expect(summary.earnings).toBe('48000.00');
    expect(summary.reconciledRevenue).toBe('480000.00');
    expect(summary.stockUnits).toBe(3);

    const settlement = await prisma.settlement.findUniqueOrThrow({ where: { id: settlementId } });
    expect(settlement.status).toBe('PAID');
    expect(Number(settlement.debtAmount)).toBe(0);
    expect(Number(settlement.retailerEarning)).toBe(48_000);
    expect(depositPaymentId).toBeTruthy();
  }, 90_000);
});
