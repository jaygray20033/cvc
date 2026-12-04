import { randomBytes, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContractType, Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

// P4.34/P4.35 integration — the 7-step walk over HTTP (who may move the lot,
// which step needs a report, which needs stock) and the goods split at
// distribution: nothing is lost between inbound and hand-over, and a buyer who
// already collected cannot collect again. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4e-test-';
const SKU_PREFIX = 'CVC-P4E-';
const NAME_PREFIX = 'P4E Test Campaign ';
const FILE_PREFIX = 'p4e/';
const UNIT_PRICE = 100_000;

// capacity 20, planned A=20 / B=10; inbound A=25 / B=12 (over A, short B).
const INBOUND_A = 25;
const INBOUND_B = 12;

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
let supplier: TestUser;
let productA: string;
let productB: string;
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

const baseCampaign = {
  capacity: 20,
  deadline: '2027-01-31T00:00:00.000Z',
  costPrice: UNIT_PRICE,
  retailPrice: 120_000,
  logisticsCost: 0,
  storageCost: 0,
  otherCost: 0,
  participantShareRate: 0.2,
  retailerShareRate: 0.1,
  cvcFeeRate: 0.1,
};

describeDb('Campaign stages and goods split (P4.34, P4.35)', () => {
  async function openCampaign(): Promise<string> {
    campaignSeq += 1;
    const res = await api()
      .post('/api/v1/admin/campaigns')
      .set(auth(sales))
      .send({
        ...baseCampaign,
        name: `${NAME_PREFIX}${campaignSeq}`,
        lines: [
          { productId: productA, plannedQty: 20 },
          { productId: productB, plannedQty: 10 },
        ],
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
        bucket: 'p4e',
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

  // One paid buyer of `units` units.
  async function paidBuyer(
    campaignId: string,
    units: number,
  ): Promise<{ participationId: string; buyer: TestUser }> {
    const buyer = await createVerifiedUser();
    const joinRes = await api()
      .post(`/api/v1/campaigns/${campaignId}/participations`)
      .set(auth(buyer))
      .set('Idempotency-Key', `p4e-join-${buyer.id}`)
      .send({ amount: units * UNIT_PRICE })
      .expect(201);
    const participationId = joinRes.body.participationId as string;
    await api()
      .post(`/api/v1/participations/${participationId}/sign`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ method: 'MANUAL' })
      .expect(200);
    await api()
      .post(`/api/v1/participations/${participationId}/pay`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(200);
    const fileObjectId = await makeFile(buyer.id);
    await api()
      .post(`/api/v1/participations/${participationId}/proof`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({
        fileObjectId,
        amount: units * UNIT_PRICE,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `P4E${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`,
      })
      .expect(200);
    await api()
      .post(`/api/v1/admin/participations/${participationId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ receivedAmount: units * UNIT_PRICE })
      .expect(200);
    return { participationId, buyer };
  }

  function advance(user: TestUser, campaignId: string, body: Record<string, unknown>) {
    return api().post(`/api/v1/admin/campaigns/${campaignId}/advance`).set(auth(user)).send(body);
  }

  function closeLot(campaignId: string) {
    return api()
      .post(`/api/v1/admin/campaigns/${campaignId}/close`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'P4E chốt đợt' });
  }

  async function receiveGoods(campaignId: string): Promise<void> {
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/receive-goods`)
      .set(auth(sales))
      .set('Idempotency-Key', randomUUID())
      .send({
        note: 'Nhập kho test',
        items: [
          { productId: productA, quantity: INBOUND_A },
          { productId: productB, quantity: INBOUND_B },
        ],
      })
      .expect(200);
  }

  // P4.47 — QC must pass before the lot may leave QC, so the progress walk
  // seeds the same report the inspector API would create.
  async function markQcPassed(campaignId: string): Promise<void> {
    await prisma.qcReport.create({
      data: { campaignId, passed: true, checkedById: inspector.id, note: 'QC đạt (test seed)' },
    });
  }

  // CLOSING -> PRODUCTION -> QC -> SHIPPING -> WAREHOUSE, with the reports the
  // machine asks for. Returns at the step that needs inbound stock.
  async function walkToWarehouse(campaignId: string): Promise<void> {
    await closeLot(campaignId).expect(200);
    const qcReport = await makeFile(finance.id);
    await advance(finance, campaignId, {
      to: 'QC',
      note: 'Sản xuất xong lô',
      reportFileIds: [qcReport],
    }).expect(200);
    await markQcPassed(campaignId);
    await advance(inspector, campaignId, { to: 'SHIPPING', note: 'QC đạt' }).expect(200);
    await advance(finance, campaignId, { to: 'WAREHOUSE', note: 'Hàng về kho' }).expect(200);
  }

  async function stageOf(campaignId: string): Promise<string> {
    const row = await prisma.campaign.findUniqueOrThrow({
      where: { id: campaignId },
      select: { stage: true },
    });
    return row.stage;
  }

  async function goodsLines(participationId: string): Promise<Record<string, number>> {
    const rows = await prisma.participationLine.findMany({
      where: { participationId },
      select: { productId: true, unitsBought: true },
    });
    return Object.fromEntries(rows.map((row) => [row.productId, row.unitsBought]));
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
    supplier = await createUser(['supplier']);

    const category = await prisma.category.create({
      data: { name: `P4E Test Category ${Date.now()}`, slug: `p4e-test-${Date.now()}` },
    });
    const a = await prisma.product.create({
      data: { categoryId: category.id, sku: `${SKU_PREFIX}A`, name: 'P4E product A' },
    });
    const b = await prisma.product.create({
      data: { categoryId: category.id, sku: `${SKU_PREFIX}B`, name: 'P4E product B' },
    });
    productA = a.id;
    productB = b.id;

    const store = await prisma.store.create({ data: { name: 'P4E Test Store' } });
    storeId = store.id;

    await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        holderName: 'CVC P4E',
        accountNoEnc: 'enc',
        accountNoLast4: '4242',
        accountNoHash: `p4e-${randomUUID()}`,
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
    const ledger = await prisma.ledgerTransaction.findMany({
      where: {
        OR: [
          { refType: 'participation_payment', refId: { in: paymentIds } },
          { refType: 'participation_refund', refId: { in: slotIds } },
        ],
      },
      select: { id: true },
    });
    const transactionIds = ledger.map((row) => row.id);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
      await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: transactionIds } } });
      await tx.ledgerTransaction.deleteMany({ where: { id: { in: transactionIds } } });
      await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
    });
    const accounts = await prisma.ledgerAccount.findMany({
      where: { code: { startsWith: 'CUS-' } },
      select: { id: true, entries: { select: { id: true }, take: 1 } },
    });
    await prisma.ledgerAccount.deleteMany({
      where: {
        id: { in: accounts.filter((row) => row.entries.length === 0).map((row) => row.id) },
      },
    });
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
          { scope: { startsWith: '/api/v1/me/participations' } },
        ],
      },
    });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.receivingAccount.deleteMany({ where: { accountNoHash: { startsWith: 'p4e-' } } });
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
    await prisma.category.deleteMany({ where: { name: { startsWith: 'P4E Test Category' } } });
  }

  it('walks the funnel and splits every inbound unit exactly once (DoD)', async () => {
    const campaignId = await openCampaign();
    const buyerA = await paidBuyer(campaignId, 10);
    const buyerB = await paidBuyer(campaignId, 6);

    await walkToWarehouse(campaignId);
    expect(await stageOf(campaignId)).toBe('WAREHOUSE');

    // Distribution waits for real stock.
    const blocked = await advance(finance, campaignId, { to: 'DISTRIBUTION' }).expect(409);
    expect(blocked.body.code).toBe('GOODS_NOT_RECEIVED');

    await receiveGoods(campaignId);
    const res = await advance(finance, campaignId, { to: 'DISTRIBUTION' }).expect(200);
    expect(await stageOf(campaignId)).toBe('DISTRIBUTION');

    const split = res.body.split;
    expect(split.conservation).toBe(true);
    expect(split.inboundTotal).toBe(INBOUND_A + INBOUND_B);
    expect(split.allocatedTotal + split.reserveTotal).toBe(split.inboundTotal);
    expect(
      split.products.find((p: { productId: string }) => p.productId === productA),
    ).toMatchObject({ inboundQty: INBOUND_A, allocated: 20, reserve: INBOUND_A - 20 });
    expect(
      split.products.find((p: { productId: string }) => p.productId === productB),
    ).toMatchObject({ inboundQty: INBOUND_B, allocated: 10, reserve: INBOUND_B - 10 });

    // Bigger buyer gets the bigger share, and no share exceeds the plan.
    const shareA = await goodsLines(buyerA.participationId);
    const shareB = await goodsLines(buyerB.participationId);
    expect(shareA).toMatchObject({ [productA]: 13, [productB]: 6 });
    expect(shareB).toMatchObject({ [productA]: 7, [productB]: 4 });

    // DB-side conservation: lines + CVC reserve == inbound.
    const lines = await prisma.participationLine.aggregate({
      where: { participation: { campaignId } },
      _sum: { unitsBought: true },
    });
    expect(lines._sum.unitsBought).toBe(30);
    const inventory = await api()
      .get(`/api/v1/admin/campaigns/${campaignId}/inventory`)
      .set(auth(sales))
      .expect(200);
    expect(inventory.body.totals).toMatchObject({
      received: INBOUND_A + INBOUND_B,
      onHand: INBOUND_A + INBOUND_B,
      entitled: 30,
      handedOut: 0,
      reserve: INBOUND_A + INBOUND_B - 30,
    });

    // Re-running the split (idempotent read path) changes nothing.
    const again = await advance(finance, campaignId, { to: 'DISTRIBUTION' });
    expect(again.status).toBe(409);
    expect(await prisma.participationLine.count({ where: { participation: { campaignId } } })).toBe(
      4,
    );
  });

  it('hands goods over once: pickup, then resale for the rest (DoD)', async () => {
    const campaignId = await openCampaign();
    const a = await paidBuyer(campaignId, 10);
    const b = await paidBuyer(campaignId, 6);
    await walkToWarehouse(campaignId);
    await receiveGoods(campaignId);
    await advance(finance, campaignId, { to: 'DISTRIBUTION' }).expect(200);

    const slotA = a.participationId;
    const slotB = b.participationId;
    const buyerA = a.buyer;
    const buyerB = b.buyer;

    const view = await api()
      .get(`/api/v1/me/participations/${slotA}/goods`)
      .set(auth(buyerA))
      .expect(200);
    expect(view.body).toMatchObject({ splitReady: true, canPickup: true, hasPickup: false });
    expect(view.body.totals.entitled).toBe(19);

    const picked = await api()
      .post(`/api/v1/me/participations/${slotA}/pickup`)
      .set(auth(buyerA))
      .set('Idempotency-Key', randomUUID())
      .send({ storeId, note: 'Nhận tại quầy' })
      .expect(200);
    expect(picked.body.items).toBe(19);
    expect(picked.body.status).toBe('RECEIVED');

    // A collected share cannot be collected again.
    const twice = await api()
      .post(`/api/v1/me/participations/${slotA}/pickup`)
      .set(auth(buyerA))
      .set('Idempotency-Key', randomUUID())
      .send({ storeId })
      .expect(409);
    expect(twice.body.code).toBe('GOODS_ALREADY_PICKED');
    const afterPickup = await api()
      .get(`/api/v1/me/participations/${slotA}/goods`)
      .set(auth(buyerA))
      .expect(200);
    expect(afterPickup.body).toMatchObject({ hasPickup: true, totals: { remaining: 0 } });

    // The other buyer consigns to a store instead (bán giùm).
    const consign = await api()
      .post(`/api/v1/me/participations/${slotB}/send-to-resale`)
      .set(auth(buyerB))
      .set('Idempotency-Key', randomUUID())
      .send({ storeId, title: 'Bán giùm P4E' })
      .expect(200);
    expect(consign.body.items).toBe(11);
    expect(consign.body.listings).toHaveLength(2);
    expect(consign.body.listings[0].salePrice).toBe(120_000);

    const resaleView = await api()
      .get(`/api/v1/me/participations/${slotB}/goods`)
      .set(auth(buyerB))
      .expect(200);
    expect(resaleView.body.totals).toMatchObject({ entitled: 11, handedOut: 11, remaining: 0 });
    expect(resaleView.body.listings[0]).toMatchObject({ storeId, quantityRemaining: 7 });

    // Over-requesting beyond the entitlement is refused.
    const greedy = await api()
      .post(`/api/v1/me/participations/${slotB}/send-to-resale`)
      .set(auth(buyerB))
      .set('Idempotency-Key', randomUUID())
      .send({ storeId, items: [{ productId: productA, quantity: 5 }] })
      .expect(409);
    expect(greedy.body.code).toBe('QUANTITY_ABOVE_ENTITLEMENT');

    // Everything handed out is on the store side, central stock keeps the reserve.
    const inventory = await api()
      .get(`/api/v1/admin/campaigns/${campaignId}/inventory`)
      .set(auth(sales))
      .expect(200);
    expect(inventory.body.totals).toMatchObject({ onHand: 7, handedOut: 30, reserve: 7 });
    expect(inventory.body.totals.received).toBe(
      inventory.body.totals.onHand + inventory.body.totals.handedOut,
    );

    // Stock moved as an auditable pair: 2 RECEIVE + 2 ISSUE + 2 TRANSFER_IN.
    const lots = await prisma.inventoryLot.findMany({
      where: { campaignId },
      select: { id: true },
    });
    const movements = await prisma.inventoryMovement.groupBy({
      by: ['type'],
      where: { lotId: { in: lots.map((lot) => lot.id) } },
      _sum: { quantity: true },
    });
    const byType = Object.fromEntries(movements.map((m) => [m.type, m._sum.quantity]));
    // ISSUE rows are negative: stock = SUM(quantity) over the movements.
    expect(byType).toMatchObject({ RECEIVE: 37, ISSUE: -30, TRANSFER_IN: 30 });
    // Balances split the same way: 7 units stay central, 30 sit at the store.
    const balances = await prisma.inventoryBalance.findMany({
      where: { lotId: { in: lots.map((lot) => lot.id) } },
      select: { storeId: true, quantity: true },
    });
    const stockAt = (store: string | null) =>
      balances.filter((row) => (row.storeId || null) === store).reduce((s, r) => s + r.quantity, 0);
    expect(stockAt(null)).toBe(7);
    expect(stockAt(storeId)).toBe(30);
  });

  it('refuses skipping a step, moving back and bypassing the close API', async () => {
    const campaignId = await openCampaign();

    const closeEdge = await advance(finance, campaignId, { to: 'CLOSING' }).expect(409);
    expect(closeEdge.body.code).toBe('CLOSE_FLOW_REQUIRED');
    const skip = await advance(finance, campaignId, { to: 'PRODUCTION' }).expect(409);
    expect(skip.body.code).toBe('INVALID_TRANSITION');

    await paidBuyer(campaignId, 12);
    await closeLot(campaignId).expect(200);
    expect(await stageOf(campaignId)).toBe('PRODUCTION');

    const back = await advance(finance, campaignId, { to: 'CLOSING' }).expect(409);
    expect(back.body.code).toBe('INVALID_TRANSITION');
    const farSkip = await advance(finance, campaignId, { to: 'WAREHOUSE' }).expect(409);
    expect(farSkip.body.code).toBe('INVALID_TRANSITION');
    expect(await stageOf(campaignId)).toBe('PRODUCTION');

    // Draft lots never enter the machine.
    const draft = await api()
      .post('/api/v1/admin/campaigns')
      .set(auth(sales))
      .send({
        ...baseCampaign,
        name: `${NAME_PREFIX}${campaignSeq}-draft`,
        lines: [{ productId: productA, plannedQty: 5 }],
      })
      .expect(201);
    const draftAdvance = await advance(finance, draft.body.id, { to: 'CLOSING' }).expect(409);
    expect(draftAdvance.body.code).toBe('CAMPAIGN_NOT_PUBLISHED');
    await api().get(`/api/v1/campaigns/${draft.body.id}/timeline`).expect(404);
  });

  it('only lets the role that owns a step move the lot', async () => {
    const campaignId = await openCampaign();
    await paidBuyer(campaignId, 12);
    await closeLot(campaignId).expect(200);

    // PRODUCTION -> QC belongs to admin + supplier.
    const bySales = await advance(sales, campaignId, { to: 'QC', note: 'x' }).expect(403);
    expect(bySales.body.message).toContain('Vai trò sales');
    const byInspector = await advance(inspector, campaignId, { to: 'QC', note: 'x' }).expect(403);
    expect(byInspector.body.message).toContain('inspector');
    const bySupplier = await advance(supplier, campaignId, { to: 'QC' }).expect(400);
    expect(bySupplier.body.code).toBe('REPORT_REQUIRED');

    await advance(supplier, campaignId, { to: 'QC', note: 'Sản xuất xong' }).expect(200);

    // QC -> SHIPPING belongs to admin + inspector, not the supplier.
    await advance(supplier, campaignId, { to: 'SHIPPING', note: 'x' }).expect(403);
    await advance(finance, campaignId, { to: 'SHIPPING' }).expect(400);
    await markQcPassed(campaignId);
    await advance(inspector, campaignId, { to: 'SHIPPING', note: 'QC đạt' }).expect(200);

    // SHIPPING -> WAREHOUSE is admin only.
    await advance(inspector, campaignId, { to: 'WAREHOUSE' }).expect(403);
    await advance(finance, campaignId, { to: 'WAREHOUSE' }).expect(200);

    // A buyer account cannot drive the machine at all.
    const buyer = await createVerifiedUser();
    await advance(buyer, campaignId, { to: 'DISTRIBUTION' }).expect(403);
  });

  it('publishes a public timeline with the attached progress media', async () => {
    const campaignId = await openCampaign();
    const member = await paidBuyer(campaignId, 12);
    const photo = await makeFile(inspector.id);
    await closeLot(campaignId).expect(200);
    await advance(supplier, campaignId, { to: 'QC', note: 'Xong sản xuất' }).expect(200);
    await markQcPassed(campaignId);
    const moved = await advance(inspector, campaignId, {
      to: 'SHIPPING',
      note: 'Ảnh QC đính kèm',
      reportFileIds: [photo],
    }).expect(200);
    expect(moved.body.reportFileIds).toEqual([photo]);
    expect(moved.body.progress).toMatchObject({ index: 4, total: 7, label: 'Vận chuyển' });

    const timeline = await api().get(`/api/v1/campaigns/${campaignId}/timeline`).expect(200);
    expect(timeline.body.steps).toHaveLength(7);
    expect(timeline.body.steps.map((s: { state: string }) => s.state)).toEqual([
      'done',
      'done',
      'done',
      'done',
      'current',
      'upcoming',
      'upcoming',
    ]);
    expect(timeline.body.steps[4].label).toBe('Vận chuyển');
    expect(timeline.body.next).toMatchObject({ to: 'WAREHOUSE', allowedRoles: ['admin'] });
    expect(timeline.body.next.requirements).toEqual([]);
    const shipping = timeline.body.events.find((e: { stage: string }) => e.stage === 'SHIPPING');
    expect(shipping.files).toHaveLength(1);
    expect(shipping.files[0]).toMatchObject({ fileId: photo, kind: 'IMAGE', mime: 'image/png' });
    expect(timeline.body.steps[4].reports).toBe(1);

    // Participants can open the media even though staff uploaded it.
    await api()
      .get(`/api/v1/campaigns/${campaignId}/reports/${photo}/download`)
      .set(auth(member.buyer))
      .expect(200);
    const stranger = await createVerifiedUser();
    await api()
      .get(`/api/v1/campaigns/${campaignId}/reports/${photo}/download`)
      .set(auth(stranger))
      .expect(404);
  });

  it('cancels before distribution with full refunds and blocks it afterwards', async () => {
    const campaignId = await openCampaign();
    const a = await paidBuyer(campaignId, 10);
    const slotA = a.participationId;
    await walkToWarehouse(campaignId);

    const cancelled = await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/cancel`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Nhà cung cấp lỗi dây chuyền' })
      .expect(200);
    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      stage: 'WAREHOUSE',
      refundedSlots: 1,
      refundedAmount: 1_000_000,
    });
    expect(
      await prisma.participation.findUniqueOrThrow({
        where: { id: slotA },
        select: { status: true },
      }),
    ).toMatchObject({ status: 'CANCELLED' });

    // Every refund posts one balanced transaction.
    const refunds = await prisma.ledgerTransaction.findMany({
      where: { refType: 'participation_refund', refId: slotA },
      select: { id: true, entries: { include: { account: { select: { code: true } } } } },
    });
    expect(refunds).toHaveLength(1);
    const entries = refunds[0].entries;
    const total = entries.reduce((sum, entry) => sum.add(entry.amount), new Prisma.Decimal(0));
    expect(total.equals(new Prisma.Decimal(2_000_000))).toBe(true);
    expect(entries.find((entry) => entry.side === 'DEBIT')?.account.code).toBe(`CUS-${a.buyer.id}`);
    expect(entries.find((entry) => entry.side === 'CREDIT')?.account.code).toBe('CVC-BANK');

    const timeline = await api().get(`/api/v1/campaigns/${campaignId}/timeline`).expect(200);
    expect(timeline.body).toMatchObject({ cancelled: true, status: 'CANCELLED' });
    expect(timeline.body.next).toBeNull();
    expect(timeline.body.steps[5].state).toBe('stopped');

    const afterCancel = await advance(finance, campaignId, { to: 'DISTRIBUTION' }).expect(409);
    expect(afterCancel.body.code).toBe('CAMPAIGN_NOT_OPEN');
    const goods = await api()
      .get(`/api/v1/me/participations/${slotA}/goods`)
      .set(auth(a.buyer))
      .expect(200);
    expect(goods.body).toMatchObject({ status: 'CANCELLED', canPickup: false });
  });

  it('will not cancel a lot that already reached distribution', async () => {
    const campaignId = await openCampaign();
    await paidBuyer(campaignId, 10);
    await walkToWarehouse(campaignId);
    await receiveGoods(campaignId);
    await advance(finance, campaignId, { to: 'DISTRIBUTION' }).expect(200);

    const res = await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/cancel`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Muộn rồi' })
      .expect(409);
    expect(res.body.code).toBe('GOODS_ALREADY_DISTRIBUTED');
  });

  it('keeps the deadline sweep behind the simulation flag', async () => {
    const res = await api()
      .post('/api/v1/simulation/campaigns/elapsed')
      .set(auth(finance))
      .send({});
    // ENABLE_SIMULATION is off in the test env, so the route looks absent.
    expect(res.status).toBe(404);
  });
});
