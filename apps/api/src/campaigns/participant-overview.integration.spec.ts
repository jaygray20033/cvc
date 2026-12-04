import { randomBytes, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContractType, MovementType, Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

// P4.37 integration — the participant tracking page has to agree with the two
// sources of truth: the 4D sale rows and the participant's own ledger account.
// RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;
// A full run is slower than a single suite, so the funnel tests need more room.
jest.setTimeout(120_000);

const EMAIL_PREFIX = 'p4g-test-';
const SKU_PREFIX = 'CVC-P4G-';
const NAME_PREFIX = 'P4G Test Campaign ';
const FILE_PREFIX = 'p4g/';
const UNIT_PRICE = 100_000;
const RETAIL_PRICE = 120_000;
// profit 20.000 - fee 2.000 = pool 18.000 -> participant 20% = 3.600 / unit.
const SHARE_PER_UNIT = 3_600;
const RUN_TAG = Date.now().toString(36).toUpperCase();

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let redis: RedisService;

interface TestUser {
  id: string;
  accessToken: string;
}

let sales: TestUser;
let finance: TestUser;
let inspector: TestUser;
let productA: string;
let storeId: string;
let campaignSeq = 0;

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

async function createVerifiedUser(): Promise<TestUser> {
  const user = await createUser(['participant']);
  await prisma.kycSubmission.create({ data: { userId: user.id, status: 'APPROVED' } });
  return user;
}

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());

describeDb('Participant overview and reconciliation (P4.37)', () => {
  async function openCampaign(extra: Record<string, unknown> = {}): Promise<string> {
    campaignSeq += 1;
    const res = await api()
      .post('/api/v1/admin/campaigns')
      .set(auth(sales))
      .send({
        name: `${NAME_PREFIX}${campaignSeq}`,
        capacity: 20,
        deadline: '2027-01-31T00:00:00.000Z',
        costPrice: UNIT_PRICE,
        retailPrice: RETAIL_PRICE,
        logisticsCost: 0,
        storageCost: 0,
        otherCost: 0,
        participantShareRate: 0.2,
        retailerShareRate: 0.1,
        cvcFeeRate: 0.1,
        lines: [{ productId: productA, plannedQty: 20 }],
        ...extra,
      });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    await api().post(`/api/v1/admin/campaigns/${id}/publish`).set(auth(sales)).expect(200);
    return id;
  }

  async function makeFile(ownerId: string): Promise<string> {
    const file = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId,
        bucket: 'p4g',
        s3Key: `${FILE_PREFIX}${randomUUID()}`,
        purpose: 'report',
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

  async function paidBuyer(campaignId: string, units: number): Promise<TestUser> {
    const buyer = await createVerifiedUser();
    const joinRes = await api()
      .post(`/api/v1/campaigns/${campaignId}/participations`)
      .set(auth(buyer))
      .set('Idempotency-Key', `p4g-join-${buyer.id}`)
      .send({ amount: units * UNIT_PRICE })
      .expect(201);
    const slotId = joinRes.body.participationId as string;
    await api()
      .post(`/api/v1/participations/${slotId}/sign`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ method: 'MANUAL' })
      .expect(200);
    await api()
      .post(`/api/v1/participations/${slotId}/pay`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(200);
    await api()
      .post(`/api/v1/participations/${slotId}/proof`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({
        fileObjectId: await makeFile(buyer.id),
        amount: units * UNIT_PRICE,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `P4G${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`,
      })
      .expect(200);
    await api()
      .post(`/api/v1/admin/participations/${slotId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ receivedAmount: units * UNIT_PRICE })
      .expect(200);
    return buyer;
  }

  async function slotOf(buyer: TestUser, campaignId: string): Promise<string> {
    return (
      await prisma.participation.findFirstOrThrow({
        where: { userId: buyer.id, campaignId },
        select: { id: true },
      })
    ).id;
  }

  async function markQcPassed(campaignId: string): Promise<void> {
    await prisma.qcReport.create({
      data: { campaignId, passed: true, checkedById: inspector.id, note: 'QC đạt (test seed)' },
    });
  }

  async function distribute(campaignId: string): Promise<void> {
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/close`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'P4G chốt đợt' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(finance))
      .send({ to: 'QC', note: 'Sản xuất xong', reportFileIds: [await makeFile(finance.id)] })
      .expect(200);
    await markQcPassed(campaignId);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(inspector))
      .send({ to: 'SHIPPING', note: 'QC đạt' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(finance))
      .send({ to: 'WAREHOUSE', note: 'Hàng về kho' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/receive-goods`)
      .set(auth(sales))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Nhập kho test', items: [{ productId: productA, quantity: 22 }] })
      .expect(200);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(finance))
      .send({ to: 'DISTRIBUTION' })
      .expect(200);
  }

  async function consign(buyer: TestUser, slotId: string, units: number): Promise<void> {
    await api()
      .post(`/api/v1/me/participations/${slotId}/send-to-resale`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ storeId, items: [{ productId: productA, quantity: units }] })
      .expect(200);
  }

  async function pickupAll(buyer: TestUser, slotId: string): Promise<void> {
    await api()
      .post(`/api/v1/me/participations/${slotId}/pickup`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ storeId, note: 'Nhận tại quầy' })
      .expect(200);
  }

  // 4D is not built yet, so the sale is written the way the module will: one
  // Sale + SaleLine tied to the lot, the listing shrinking with it.
  async function recordSale(
    slotId: string,
    quantity: number,
    unitPrice: number,
    shrinkListing = true,
  ): Promise<string> {
    const listing = await prisma.resaleListing.findFirstOrThrow({
      where: { participationId: slotId },
      select: { id: true, productId: true, storeId: true, campaignId: true },
    });
    const sale = await prisma.sale.create({
      data: {
        storeId: listing.storeId ?? storeId,
        campaignId: listing.campaignId ?? undefined,
        soldById: finance.id,
        totalAmount: new Prisma.Decimal(quantity * unitPrice),
        note: 'P4G test sale',
        lines: {
          create: [
            {
              productId: listing.productId,
              quantity,
              unitPrice: new Prisma.Decimal(unitPrice),
            },
          ],
        },
      },
      select: { id: true },
    });
    if (!shrinkListing) return sale.id;

    const lot = await prisma.inventoryLot.findFirstOrThrow({
      where: { campaignId: listing.campaignId ?? undefined, productId: listing.productId },
      select: { id: true },
    });
    await prisma.resaleListing.update({
      where: { id: listing.id },
      data: { quantityRemaining: { decrement: quantity } },
    });
    await prisma.inventoryMovement.create({
      data: {
        lotId: lot.id,
        storeId: listing.storeId ?? storeId,
        type: MovementType.ISSUE,
        quantity: -quantity,
        referenceType: 'test_sale',
        referenceId: sale.id,
        note: 'Bán giùm (test)',
        createdById: finance.id,
      },
    });
    await prisma.inventoryBalance.update({
      where: {
        lotId_storeId: { lotId: lot.id, storeId: listing.storeId ?? '' },
      },
      data: { quantity: { decrement: quantity } },
    });
    return sale.id;
  }

  async function refundAll(buyer: TestUser, slotId: string): Promise<string> {
    const created = await api()
      .post(`/api/v1/me/participations/${slotId}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Bán không hết' })
      .expect(200);
    const returnId = created.body.id as string;
    await api()
      .post(`/api/v1/admin/returns/${returnId}/inspect`)
      .set(auth(sales))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Kiểm đủ, hàng còn mới' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/returns/${returnId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(200);
    await api()
      .post(`/api/v1/admin/returns/${returnId}/complete`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({
        fileObjectId: await makeFile(finance.id),
        transactionRef: `P4GUR${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
      })
      .expect(200);
    return returnId;
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    redis = app.get(RedisService);

    sales = await createUser(['sales']);
    finance = await createUser(['admin', 'admin_finance']);
    inspector = await createUser(['inspector']);

    const category = await prisma.category.create({
      data: { name: `P4G Test Category ${Date.now()}`, slug: `p4g-test-${Date.now()}` },
    });
    const a = await prisma.product.create({
      data: { categoryId: category.id, sku: `${SKU_PREFIX}A-${RUN_TAG}`, name: 'P4G product A' },
    });
    productA = a.id;

    const store = await prisma.store.create({ data: { name: 'P4G Test Store' } });
    storeId = store.id;

    await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        holderName: 'CVC P4G',
        accountNoEnc: 'enc',
        accountNoLast4: '4242',
        accountNoHash: `p4g-${randomUUID()}`,
        isDefault: true,
        isActive: true,
      },
    });
    await prisma.contractTemplate.upsert({
      where: { type_version: { type: ContractType.PARTICIPATION, version: 1 } },
      create: {
        id: 'ctpl_participation_v1',
        type: ContractType.PARTICIPATION,
        version: 1,
        title: 'Thỏa thuận tham gia lô mua hộ',
        content:
          'THỎA THUẬN {{contractNo}} {{units}} đơn vị, {{totalAmount}} {{currency}}, hạn {{paymentDueDays}} ngày.',
        isActive: true,
      },
      update: {},
    });
    await prisma.systemSetting.upsert({
      where: { key: 'campaigns.closeThresholdRate' },
      create: { key: 'campaigns.closeThresholdRate', value: 0.5 },
      update: { value: 0.5 },
    });
    await redis.del('setting:campaigns.closeThresholdRate');
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  async function cleanup(): Promise<void> {
    const campaigns = await prisma.campaign.findMany({
      where: { name: { startsWith: NAME_PREFIX } },
      select: { id: true },
    });
    const campaignIds = campaigns.map((row) => row.id);
    const slots = await prisma.participation.findMany({
      where: { campaignId: { in: campaignIds } },
      select: { id: true },
    });
    const slotIds = slots.map((row) => row.id);
    const lots = await prisma.inventoryLot.findMany({
      where: { campaignId: { in: campaignIds } },
      select: { id: true },
    });
    const lotIds = lots.map((row) => row.id);
    const allocations = await prisma.allocation.findMany({
      where: { OR: [{ campaignId: { in: campaignIds } }, { participationId: { in: slotIds } }] },
      select: { id: true },
    });
    const allocationIds = allocations.map((row) => row.id);
    const payments = await prisma.payment.findMany({
      where: { purposeType: 'participation', purposeId: { in: slotIds } },
      select: { id: true },
    });
    const paymentIds = payments.map((row) => row.id);
    const returnRows = await prisma.returnRequest.findMany({
      where: { campaignId: { in: campaignIds } },
      select: { id: true },
    });
    const returnIds = returnRows.map((row) => row.id);
    const payouts = await prisma.payout.findMany({
      where: { purposeType: 'return_request', purposeId: { in: returnIds } },
      select: { id: true },
    });
    const payoutIds = payouts.map((row) => row.id);
    const ledger = await prisma.ledgerTransaction.findMany({
      where: {
        OR: [
          { refType: 'participation_payment', refId: { in: paymentIds } },
          { refType: 'participation_refund', refId: { in: slotIds } },
          { refType: 'participation_return', refId: { in: returnIds } },
        ],
      },
      select: { id: true },
    });
    const transactionIds = ledger.map((row) => row.id);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
      await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: transactionIds } } });
      await tx.ledgerTransaction.deleteMany({ where: { id: { in: transactionIds } } });
      await tx.payoutProof.deleteMany({ where: { payoutId: { in: payoutIds } } });
      await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
    });
    const accounts = await prisma.ledgerAccount.findMany({
      where: { OR: [{ code: { startsWith: 'CUS-' } }, { code: 'EXP-RETURN-BONUS' }] },
      select: { id: true, entries: { select: { id: true }, take: 1 } },
    });
    await prisma.ledgerAccount.deleteMany({
      where: {
        id: { in: accounts.filter((row) => row.entries.length === 0).map((row) => row.id) },
      },
    });
    await prisma.saleLine.deleteMany({ where: { sale: { campaignId: { in: campaignIds } } } });
    await prisma.sale.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.payout.deleteMany({ where: { id: { in: payoutIds } } });
    await prisma.returnRequestLine.deleteMany({ where: { returnRequestId: { in: returnIds } } });
    await prisma.returnRequest.deleteMany({ where: { id: { in: returnIds } } });
    await prisma.campaignStageFile.deleteMany({
      where: { stageLog: { campaignId: { in: campaignIds } } },
    });
    await prisma.resaleListing.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.allocationLine.deleteMany({ where: { allocationId: { in: allocationIds } } });
    await prisma.allocation.deleteMany({ where: { id: { in: allocationIds } } });
    await prisma.participationLine.deleteMany({ where: { participationId: { in: slotIds } } });
    await prisma.inventoryBalance.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryMovement.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryLot.deleteMany({ where: { id: { in: lotIds } } });
    const contracts = await prisma.contract.findMany({
      where: { ownerType: 'participation', ownerId: { in: slotIds } },
      select: { id: true },
    });
    await prisma.contract.deleteMany({ where: { id: { in: contracts.map((row) => row.id) } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.participation.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaignStageLog.deleteMany({ where: { campaignId: { in: campaignIds } } });
    // P4.47 — seeded QC reports reference the inspector user (checkedById).
    await prisma.qcReport.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await prisma.idempotencyKey.deleteMany({
      where: {
        OR: [
          { scope: { startsWith: '/api/v1/participations' } },
          { scope: { startsWith: '/api/v1/admin/participations' } },
          { scope: { startsWith: '/api/v1/campaigns' } },
          { scope: { startsWith: '/api/v1/admin/campaigns' } },
          { scope: { startsWith: '/api/v1/admin/returns' } },
          { scope: { startsWith: '/api/v1/me/participations' } },
        ],
      },
    });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.receivingAccount.deleteMany({ where: { accountNoHash: { startsWith: 'p4g-' } } });
    await prisma.notification.deleteMany({
      where: { user: { email: { startsWith: EMAIL_PREFIX } } },
    });
    await prisma.session.deleteMany({
      where: { user: { email: { startsWith: EMAIL_PREFIX } } },
    });
    await prisma.userRole.deleteMany({ where: { user: { email: { startsWith: EMAIL_PREFIX } } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
    await prisma.systemSetting.deleteMany({ where: { key: 'campaigns.closeThresholdRate' } });
    await redis.del('setting:campaigns.closeThresholdRate');
    await prisma.product.deleteMany({ where: { sku: { startsWith: SKU_PREFIX } } });
    await prisma.category.deleteMany({ where: { name: { startsWith: 'P4G Test Category' } } });
  }

  it('rebuilds the goods and money figures from the sale rows and the ledger', async () => {
    // A lot the single buyer filled completely, so the split gives them their
    // own 12 units back and nothing else.
    const campaignId = await openCampaign({
      capacity: 12,
      lines: [{ productId: productA, plannedQty: 12 }],
    });
    const buyer = await paidBuyer(campaignId, 12);
    await distribute(campaignId);
    const slotId = await slotOf(buyer, campaignId);
    await consign(buyer, slotId, 10);
    await recordSale(slotId, 6, 130_000);

    const res = await api()
      .get(`/api/v1/me/participations/${slotId}/overview`)
      .set(auth(buyer))
      .expect(200);

    expect(res.body.params).toMatchObject({
      costPrice: UNIT_PRICE,
      retailPrice: RETAIL_PRICE,
      participantShareRate: 0.2,
      participantSharePerUnit: SHARE_PER_UNIT,
      returnBonusRate: 0.03,
    });
    expect(res.body.goods).toMatchObject({
      bought: 12,
      entitled: 12,
      picked: 0,
      consigned: 10,
      sold: 6,
      unsold: 4,
      unpicked: 2,
      returned: 0,
      onHand: 6,
    });
    expect(res.body.goods.byStore).toEqual([{ storeId, storeName: 'P4G Test Store', units: 10 }]);
    expect(res.body.money).toMatchObject({
      paid: 1_200_000,
      collected: 780_000,
      soldCost: 600_000,
      grossProfit: 180_000,
      profitShare: 6 * SHARE_PER_UNIT,
      due: 600_000 + 6 * SHARE_PER_UNIT,
      outstanding: 600_000 + 6 * SHARE_PER_UNIT,
      capitalAtRisk: 200_000,
      holdingValue: 400_000,
    });
    // Both sources agree, so nothing is flagged.
    expect(res.body.reconciliation).toMatchObject({
      status: 'MATCHED',
      issues: [],
      sale: {
        rows: 1,
        units: 6,
        unitsFromListings: 6,
        varianceUnits: 0,
        amount: 780_000,
        varianceAmount: 0,
      },
      ledger: {
        accountCode: `CUS-${buyer.id}`,
        transactions: 1,
        credits: 1_200_000,
        debits: 0,
        balance: 1_200_000,
        expectedBalance: 1_200_000,
      },
    });
  });

  it('shows a returned share as settled and the account back to zero', async () => {
    const campaignId = await openCampaign({
      capacity: 8,
      lines: [{ productId: productA, plannedQty: 8 }],
      returnAfterDays: 0,
      returnBonusRate: 0.03,
    });
    const buyer = await paidBuyer(campaignId, 8);
    await distribute(campaignId);
    const slotId = await slotOf(buyer, campaignId);
    await pickupAll(buyer, slotId);
    const returnId = await refundAll(buyer, slotId);

    const res = await api()
      .get(`/api/v1/me/participations/${slotId}/overview`)
      .set(auth(buyer))
      .expect(200);
    expect(res.body.goods).toMatchObject({
      entitled: 8,
      picked: 8,
      consigned: 0,
      sold: 0,
      unsold: 0,
      unpicked: 0,
      returned: 8,
      onHand: 0,
    });
    expect(res.body.money).toMatchObject({
      paid: 800_000,
      returnedValue: 800_000,
      returnedBonus: 24_000,
      returnedShipping: 0,
      refunded: 824_000,
      settled: 824_000,
      due: 824_000,
      outstanding: 0,
      capitalAtRisk: 0,
      holdingValue: 0,
    });
    expect(res.body.returns).toEqual([
      {
        id: returnId,
        status: 'REFUNDED',
        quantity: 8,
        refundAmount: 824_000,
        shippingFee: 0,
        refundedAt: expect.any(String),
      },
    ]);
    // The bonus is an expense, so the participant account closes at zero.
    expect(res.body.reconciliation).toMatchObject({
      status: 'MATCHED',
      issues: [],
      ledger: { balance: 0, expectedBalance: 0, debits: 800_000, credits: 800_000 },
      payout: { records: 1, completed: 824_000, refunded: 824_000 },
    });
  });

  it('hides another participant and flags a sale the listing does not know', async () => {
    const campaignId = await openCampaign({ returnAfterDays: 0 });
    const owner = await paidBuyer(campaignId, 12);
    const stranger = await paidBuyer(campaignId, 8);
    await distribute(campaignId);
    const ownerSlot = await slotOf(owner, campaignId);
    const strangerSlot = await slotOf(stranger, campaignId);
    await consign(owner, ownerSlot, 12);
    await recordSale(ownerSlot, 4, 130_000);

    await api()
      .get(`/api/v1/me/participations/${ownerSlot}/overview`)
      .set(auth(stranger))
      .expect(403);
    await api()
      .get(`/api/v1/me/participations/${ownerSlot}/settlement`)
      .set(auth(stranger))
      .expect(403);

    // A counter sale nobody reported on the listing: the units no longer agree.
    await recordSale(ownerSlot, 3, 130_000, false);
    const res = await api()
      .get(`/api/v1/me/participations/${ownerSlot}/overview`)
      .set(auth(owner))
      .expect(200);
    expect(res.body.goods).toMatchObject({ sold: 7, unsold: 8 });
    expect(res.body.reconciliation.status).toBe('VARIANCE');
    expect(res.body.reconciliation.issues).toEqual(['SALE_UNITS_VARIANCE']);
    expect(res.body.reconciliation.sale).toMatchObject({
      units: 7,
      unitsFromListings: 4,
      varianceUnits: 3,
    });

    const staff = await api()
      .get(`/api/v1/admin/campaigns/${campaignId}/participants`)
      .set(auth(sales))
      .expect(200);
    expect(staff.body.total).toBe(2);
    const rowOf = (slot: string) =>
      staff.body.items.find((row: { participationId: string }) => row.participationId === slot);
    expect(rowOf(ownerSlot).reconciliation.status).toBe('VARIANCE');
    expect(rowOf(strangerSlot)).toMatchObject({
      goods: { entitled: 8, sold: 0, unpicked: 8, onHand: 8 },
      money: { paid: 800_000, outstanding: 0, due: 0 },
      reconciliation: { status: 'MATCHED' },
    });

    await api()
      .get(`/api/v1/admin/campaigns/${campaignId}/participants`)
      .set(auth(owner))
      .expect(403);

    const onlyVariance = await api()
      .get(`/api/v1/admin/campaigns/${campaignId}/participants?onlyVariance=true`)
      .set(auth(sales))
      .expect(200);
    expect(onlyVariance.body.total).toBe(1);
    expect(onlyVariance.body.items[0].participationId).toBe(ownerSlot);
  });

  it('sweeps the whole lot and prints a statement, json and csv', async () => {
    const campaignId = await openCampaign({ returnAfterDays: 0 });
    const seller = await paidBuyer(campaignId, 12);
    const picker = await paidBuyer(campaignId, 8);
    await distribute(campaignId);
    const sellerSlot = await slotOf(seller, campaignId);
    const pickerSlot = await slotOf(picker, campaignId);
    await consign(seller, sellerSlot, 12);
    await pickupAll(picker, pickerSlot);
    await recordSale(sellerSlot, 5, 130_000);
    await refundAll(picker, pickerSlot);

    const sweep = await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/reconcile`)
      .set(auth(finance))
      .expect(201);
    expect(sweep.body).toMatchObject({
      campaignId,
      participants: 2,
      matched: 2,
      variances: [],
      totals: {
        paid: 2_000_000,
        collected: 650_000,
        soldUnits: 5,
        onHand: 7,
        refunded: 824_000,
        outstanding: 500_000 + 5 * SHARE_PER_UNIT,
      },
    });

    const statement = await api()
      .get(`/api/v1/me/participations/${sellerSlot}/settlement`)
      .set(auth(seller))
      .expect(200);
    expect(statement.body.ownerName).toContain('@');
    expect(statement.body.totals).toMatchObject({ paid: 1_200_000, outstanding: 518_000 });
    expect(statement.body.lines).toHaveLength(4);
    expect(statement.body.lines.map((row: { type: string }) => row.type)).toEqual(
      expect.arrayContaining(['payment', 'goods_out', 'ledger_participation_payment', 'sale']),
    );
    expect(statement.body.reconciliation.status).toBe('MATCHED');

    const csv = await api()
      .get(`/api/v1/me/participations/${sellerSlot}/settlement?format=csv`)
      .set(auth(seller))
      .expect(200);
    const rows = (csv.body.csv as string).split('\n');
    expect(rows[0]).toBe(`statement,${sellerSlot}`);
    expect(rows[1]).toBe('date,type,reference,label,units,amount,direction');
    expect(rows.filter((row) => row.startsWith(',,total,'))).toEqual(
      expect.arrayContaining([',,total,paid,,1200000,', ',,total,outstanding,,518000,']),
    );

    const mine = await api().get('/api/v1/me/participations').set(auth(seller)).expect(200);
    expect(mine.body).toMatchObject({ total: 1, page: 1, limit: 20 });
    expect(mine.body.items[0]).toMatchObject({
      participationId: sellerSlot,
      campaignId,
      goods: { sold: 5, consigned: 12 },
      money: { paid: 1_200_000, outstanding: 518_000 },
    });
  });
});
