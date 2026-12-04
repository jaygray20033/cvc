import { randomBytes, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContractType, MovementType, Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CampaignReturnsService } from './campaign-returns.service';

// P4.36 integration — the 45-day + 3% program over HTTP: the window and the
// bonus rate come from the lot, sold units cannot be handed back, a partial
// approval only pays the approved units, and refunding posts one balanced
// transaction plus the stock movement back to CVC. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;
// A full run is slower than a single suite, so the funnel tests need more room.
jest.setTimeout(120_000);

const EMAIL_PREFIX = 'p4f-test-';
const SKU_PREFIX = 'CVC-P4F-';
const NAME_PREFIX = 'P4F Test Campaign ';
const FILE_PREFIX = 'p4f/';
const UNIT_PRICE = 100_000;
const DAY_MS = 86_400_000;
// Skus are unique, so every run needs its own suffix (cleanup keeps the prefix).
const RUN_TAG = Date.now().toString(36).toUpperCase();

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let redis: RedisService;
let returns: CampaignReturnsService;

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

function money(): Prisma.Decimal {
  return new Prisma.Decimal(0);
}

describeDb('Participant returns, 45 days + 3% (P4.36)', () => {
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
        retailPrice: 120_000,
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
        bucket: 'p4f',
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
  async function paidBuyer(campaignId: string, units: number): Promise<TestUser> {
    const buyer = await createVerifiedUser();
    const joinRes = await api()
      .post(`/api/v1/campaigns/${campaignId}/participations`)
      .set(auth(buyer))
      .set('Idempotency-Key', `p4f-join-${buyer.id}`)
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
    await api()
      .post(`/api/v1/participations/${participationId}/proof`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({
        fileObjectId: await makeFile(buyer.id),
        amount: units * UNIT_PRICE,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `P4F${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`,
      })
      .expect(200);
    await api()
      .post(`/api/v1/admin/participations/${participationId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ receivedAmount: units * UNIT_PRICE })
      .expect(200);
    return buyer;
  }

  async function markQcPassed(campaignId: string): Promise<void> {
    await prisma.qcReport.create({
      data: { campaignId, passed: true, checkedById: inspector.id, note: 'QC đạt (test seed)' },
    });
  }

  // REGISTRATION -> DISTRIBUTION with the goods split (22 units in, 20 shared).
  async function distribute(campaignId: string): Promise<void> {
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/close`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'P4F chốt đợt' })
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

  async function pickupAll(campaignId: string, buyer: TestUser): Promise<string> {
    const slot = await prisma.participation.findFirstOrThrow({
      where: { userId: buyer.id, campaignId },
      select: { id: true },
    });
    await api()
      .post(`/api/v1/me/participations/${slot.id}/pickup`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ storeId, note: 'Nhận tại quầy' })
      .expect(200);
    return slot.id;
  }

  // The 45-day clock starts at hand-over, so move that stamp back in time.
  async function backdate(slotId: string, days: number): Promise<void> {
    await prisma.allocation.updateMany({
      where: { participationId: slotId },
      data: { receivedAt: new Date(Date.now() - days * DAY_MS) },
    });
  }

  // 4D is not built yet, so a sale is written by hand: the listing shrinks and
  // the store stock leaves.
  async function fakeSale(campaignId: string, quantity: number): Promise<void> {
    const listing = await prisma.resaleListing.findFirstOrThrow({
      where: { campaignId },
      select: { id: true, productId: true, storeId: true },
    });
    const lot = await prisma.inventoryLot.findFirstOrThrow({
      where: { campaignId, productId: listing.productId },
      select: { id: true },
    });
    await prisma.resaleListing.update({
      where: { id: listing.id },
      data: { quantityRemaining: { decrement: quantity } },
    });
    await prisma.inventoryMovement.create({
      data: {
        lotId: lot.id,
        storeId: listing.storeId,
        type: MovementType.ISSUE,
        quantity: -quantity,
        referenceType: 'test_sale',
        referenceId: `p4f-${randomUUID().slice(0, 12)}`,
        note: 'Bán giùm (test)',
        createdById: finance.id,
      },
    });
    await prisma.inventoryBalance.update({
      where: { lotId_storeId: { lotId: lot.id, storeId: listing.storeId ?? '' } },
      data: { quantity: { decrement: quantity } },
    });
  }

  async function ledgerOf(returnId: string) {
    const rows = await prisma.ledgerTransaction.findMany({
      where: { refType: 'participation_return', refId: returnId },
      include: { entries: { include: { account: { select: { code: true, type: true } } } } },
    });
    return rows;
  }

  async function stockOf(campaignId: string): Promise<{ central: number; store: number }> {
    const lots = await prisma.inventoryLot.findMany({
      where: { campaignId },
      select: { id: true },
    });
    const balances = await prisma.inventoryBalance.findMany({
      where: { lotId: { in: lots.map((lot) => lot.id) } },
      select: { storeId: true, quantity: true },
    });
    const sum = (store: string) =>
      balances.filter((row) => (row.storeId || '') === store).reduce((s, r) => s + r.quantity, 0);
    return { central: sum(''), store: sum(storeId) };
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    redis = app.get(RedisService);
    returns = app.get(CampaignReturnsService);

    sales = await createUser(['sales']);
    finance = await createUser(['admin', 'admin_finance']);
    inspector = await createUser(['inspector']);

    const category = await prisma.category.create({
      data: { name: `P4F Test Category ${Date.now()}`, slug: `p4f-test-${Date.now()}` },
    });
    const a = await prisma.product.create({
      data: { categoryId: category.id, sku: `${SKU_PREFIX}A-${RUN_TAG}`, name: 'P4F product A' },
    });
    productA = a.id;

    const store = await prisma.store.create({ data: { name: 'P4F Test Store' } });
    storeId = store.id;

    await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        holderName: 'CVC P4F',
        accountNoEnc: 'enc',
        accountNoLast4: '4242',
        accountNoHash: `p4f-${randomUUID()}`,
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
      // payout_proofs & payment_proofs carry the same immutability trigger.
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
          { scope: { startsWith: '/api/v1/me/returns' } },
          { scope: { startsWith: '/api/v1/me/participations' } },
        ],
      },
    });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.receivingAccount.deleteMany({ where: { accountNoHash: { startsWith: 'p4f-' } } });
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
    await prisma.category.deleteMany({ where: { name: { startsWith: 'P4F Test Category' } } });
  }

  it('refunds a full pick-up share with the lot bonus rate and balances the books', async () => {
    // 7 days / 5% instead of the 45 / 3 defaults: the program must follow the lot.
    const campaignId = await openCampaign({ returnAfterDays: 7, returnBonusRate: 0.05 });
    const buyer = await paidBuyer(campaignId, 12);
    await distribute(campaignId);
    const slotId = await pickupAll(campaignId, buyer);

    const early = await api()
      .get(`/api/v1/me/participations/${slotId}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(early.body).toMatchObject({
      returnAfterDays: 7,
      returnBonusRate: 0.05,
      windowOpen: false,
      daysUntilEligible: 7,
      totals: { entitled: 20, eligible: 20 },
    });
    expect(early.body.blockedReason).toContain('7 ngày');
    expect(early.body.estimate).toMatchObject({
      goodsValue: 2_000_000,
      bonusAmount: 100_000,
      refundAmount: 2_100_000,
    });

    const tooEarly = await api()
      .post(`/api/v1/me/participations/${slotId}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Không dùng hết' })
      .expect(409);
    expect(tooEarly.body.code).toBe('RETURN_WINDOW_NOT_OPEN');

    await backdate(slotId, 8);
    const open = await api()
      .get(`/api/v1/me/participations/${slotId}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(open.body).toMatchObject({ windowOpen: true, blockedReason: null });
    expect(open.body.products[0]).toMatchObject({ pickedUp: 20, eligible: 20, unitPrice: 100_000 });

    const created = await api()
      .post(`/api/v1/me/participations/${slotId}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Không dùng hết' })
      .expect(200);
    const returnId = created.body.id as string;
    expect(created.body).toMatchObject({
      status: 'REQUESTED',
      statusLabel: 'Đã yêu cầu',
      source: 'USER',
      quantity: 20,
      goodsValue: 2_000_000,
      bonusAmount: 100_000,
      refundAmount: 2_100_000,
      storeId,
      progress: { index: 1, total: 5 },
    });
    // The buyer may only withdraw; the staff side sees the QC/approve buttons.
    expect(created.body.nextActions.map((a: { to: string }) => a.to)).toEqual(['CANCELLED']);
    const queue = await api()
      .get(`/api/v1/admin/returns/${returnId}`)
      .set(auth(finance))
      .expect(200);
    expect(queue.body.nextActions.map((a: { to: string }) => a.to)).toEqual([
      'INSPECTING',
      'REJECTED',
      'CANCELLED',
    ]);

    // Steps cannot be skipped, and a buyer cannot drive the staff side.
    const skip = await api()
      .post(`/api/v1/admin/returns/${returnId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({});
    expect(skip.status).toBe(409);
    expect(skip.body.code).toBe('RETURN_INVALID_TRANSITION');
    await api()
      .post(`/api/v1/admin/returns/${returnId}/inspect`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Tự kiểm hàng' })
      .expect(403);

    await api()
      .post(`/api/v1/admin/returns/${returnId}/inspect`)
      .set(auth(sales))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Hàng còn seal, đếm đủ 20' })
      .expect(200);

    // Only admin may approve the money, not sales.
    const bySales = await api()
      .post(`/api/v1/admin/returns/${returnId}/approve`)
      .set(auth(sales))
      .set('Idempotency-Key', randomUUID())
      .send({});
    expect(bySales.status).toBe(403);

    const approved = await api()
      .post(`/api/v1/admin/returns/${returnId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Duyệt toàn bộ' })
      .expect(200);
    expect(approved.body).toMatchObject({ status: 'APPROVED', refundAmount: 2_100_000 });

    // Paying out needs a finance admin with a real proof file.
    const fileObjectId = await makeFile(finance.id);
    const transactionRef = `P4FUR${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    await api()
      .post(`/api/v1/admin/returns/${returnId}/complete`)
      .set(auth(sales))
      .set('Idempotency-Key', randomUUID())
      .send({ fileObjectId, transactionRef })
      .expect(403);

    const paid = await api()
      .post(`/api/v1/admin/returns/${returnId}/complete`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ fileObjectId, transactionRef, note: 'Chuyển khoản hoàn hàng' })
      .expect(200);
    expect(paid.body).toMatchObject({ status: 'REFUNDED', statusLabel: 'Đã hoàn tiền' });
    expect(paid.body.refundedAt).toBeTruthy();
    expect(paid.body.nextActions).toEqual([]);

    // The payout is recorded with its proof, once.
    const payout = await prisma.payout.findFirstOrThrow({
      where: { purposeType: 'return_request', purposeId: returnId },
      include: { proofs: true },
    });
    expect(payout).toMatchObject({
      payeeType: 'participant',
      payeeId: buyer.id,
      status: 'COMPLETED',
      transactionRef,
    });
    expect(Number(payout.amount)).toBe(2_100_000);
    expect(payout.proofs).toHaveLength(1);
    expect(payout.proofs[0].fileObjectId).toBe(fileObjectId);

    // One balanced REFUND transaction: goods value + bonus out of the bank.
    const postings = await ledgerOf(returnId);
    expect(postings).toHaveLength(1);
    const entries = postings[0].entries;
    const debit = entries
      .filter((entry) => entry.side === 'DEBIT')
      .reduce((sum, entry) => sum.add(entry.amount), money());
    const credit = entries
      .filter((entry) => entry.side === 'CREDIT')
      .reduce((sum, entry) => sum.add(entry.amount), money());
    expect(debit.equals(credit)).toBe(true);
    expect(Number(credit)).toBe(2_100_000);
    const byAccount = Object.fromEntries(
      entries.map((entry) => [
        entry.account.code,
        { side: entry.side, amount: Number(entry.amount) },
      ]),
    );
    expect(byAccount[`CUS-${buyer.id}`]).toEqual({ side: 'DEBIT', amount: 2_000_000 });
    expect(byAccount['EXP-RETURN-BONUS']).toEqual({ side: 'DEBIT', amount: 100_000 });
    expect(byAccount['CVC-BANK']).toEqual({ side: 'CREDIT', amount: 2_100_000 });

    // Stock walks back: store -> central, so the lot keeps all 22 units.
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
    expect(byType).toMatchObject({ RECEIVE: 22, ISSUE: -20, TRANSFER_IN: 20, TRANSFER_OUT: -20 });
    expect(byType.RETURN).toBe(20);
    expect(await stockOf(campaignId)).toEqual({ central: 22, store: 0 });

    // A refunded request is terminal and cannot be paid twice.
    const again = await api()
      .post(`/api/v1/admin/returns/${returnId}/complete`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ fileObjectId, transactionRef });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('RETURN_INVALID_TRANSITION');
    expect(await prisma.ledgerTransaction.count({ where: { refId: returnId } })).toBe(1);

    // The buyer was told at every money step.
    const events = await prisma.notification.findMany({
      where: { userId: buyer.id },
      select: { event: true },
    });
    expect(events.map((row) => row.event)).toEqual(
      expect.arrayContaining([
        'participation.return_requested',
        'participation.return_inspecting',
        'participation.return_approved',
        'participation.return_refunded',
      ]),
    );

    // Nothing may be claimed on top of a settled share.
    const empty = await api()
      .get(`/api/v1/me/participations/${slotId}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(empty.body).toMatchObject({ totals: { eligible: 0 } });
    expect(empty.body.blockedReason).toContain('không còn đủ điều kiện');
  });

  it('pays a partial approval on the approved units only', async () => {
    const campaignId = await openCampaign({ returnAfterDays: 0, returnBonusRate: 0.03 });
    const buyer = await paidBuyer(campaignId, 12);
    await distribute(campaignId);
    const slotId = await pickupAll(campaignId, buyer);

    // returnAfterDays = 0 means the window opens on hand-over itself.
    const open = await api()
      .get(`/api/v1/me/participations/${slotId}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(open.body).toMatchObject({ windowOpen: true, returnAfterDays: 0 });

    // Asking for more than the share is refused before anything is written.
    const greedy = await api()
      .post(`/api/v1/me/participations/${slotId}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 25 }] });
    expect(greedy.status).toBe(409);
    expect(greedy.body.code).toBe('RETURN_QUANTITY_ABOVE_ELIGIBLE');
    const wrongLot = await api()
      .post(`/api/v1/me/participations/${slotId}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: storeId, quantity: 1 }] });
    expect(wrongLot.body.code).toBe('RETURN_PRODUCT_UNKNOWN');

    const asked = await api()
      .post(`/api/v1/me/participations/${slotId}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 10 }], reason: 'Trả một phần' })
      .expect(200);
    const returnId = asked.body.id as string;
    expect(asked.body).toMatchObject({
      quantity: 10,
      goodsValue: 1_000_000,
      bonusAmount: 30_000,
      refundAmount: 1_030_000,
    });
    expect(asked.body.lines[0]).toMatchObject({ quantity: 10, unitPrice: 100_000 });

    await api()
      .post(`/api/v1/admin/returns/${returnId}/inspect`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Kiểm 10, chỉ nhận lại 6' })
      .expect(200);

    // QC may shrink the return but never grow it.
    const over = await api()
      .post(`/api/v1/admin/returns/${returnId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 12 }] });
    expect(over.status).toBe(409);
    expect(over.body.code).toBe('RETURN_APPROVE_ABOVE_REQUEST');

    // A shipping fee may not eat the whole payout (D5) - reject instead.
    const bigFee = await api()
      .post(`/api/v1/admin/returns/${returnId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 6 }], shippingFee: 618_000 });
    expect(bigFee.status).toBe(400);
    expect(bigFee.body.code).toBe('SHIPPING_FEE_ABOVE_REFUND');

    const approved = await api()
      .post(`/api/v1/admin/returns/${returnId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 6 }], note: 'Duyệt 6' })
      .expect(200);
    // The bonus follows the approved value, not the size of the lot.
    expect(approved.body).toMatchObject({
      quantity: 6,
      goodsValue: 600_000,
      bonusAmount: 18_000,
      refundAmount: 618_000,
    });

    const firstRef = `P4FPR${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const paid = await api()
      .post(`/api/v1/admin/returns/${returnId}/complete`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({
        fileObjectId: await makeFile(finance.id),
        transactionRef: firstRef,
      })
      .expect(200);
    expect(paid.body.status).toBe('REFUNDED');
    const postings = await ledgerOf(returnId);
    expect(Number(postings[0].entries.find((e) => e.side === 'CREDIT')?.amount)).toBe(618_000);
    expect(
      postings[0].entries.find((e) => e.account.code === `CUS-${buyer.id}`)?.account.type,
    ).toBe('LIABILITY');

    // 14 units stay with the participant and remain returnable.
    const rest = await api()
      .get(`/api/v1/me/participations/${slotId}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(rest.body.products[0]).toMatchObject({ alreadyClaimed: 6, eligible: 14 });
    expect(await stockOf(campaignId)).toEqual({ central: 8, store: 14 });

    // Round two on what is left — and a bank reference may never pay twice.
    const nextRes = await api()
      .post(`/api/v1/me/participations/${slotId}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 14 }] })
      .expect(200);
    const nextId = nextRes.body.id as string;
    expect(nextRes.body).toMatchObject({
      goodsValue: 1_400_000,
      bonusAmount: 42_000,
      refundAmount: 1_442_000,
    });
    await api()
      .post(`/api/v1/admin/returns/${nextId}/inspect`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Kiểm lần hai' })
      .expect(200);
    // Round two carries the way-back shipping (D5): the bonus is charged back,
    // so the payout drops to the goods value while the account still settles it.
    const second = await api()
      .post(`/api/v1/admin/returns/${nextId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ shippingFee: 42_000 })
      .expect(200);
    expect(second.body).toMatchObject({
      goodsValue: 1_400_000,
      bonusAmount: 42_000,
      shippingFee: 42_000,
      refundAmount: 1_400_000,
    });
    const reused = await api()
      .post(`/api/v1/admin/returns/${nextId}/complete`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ fileObjectId: await makeFile(finance.id), transactionRef: firstRef });
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe('DUPLICATE_TRANSACTION_REF');
    expect(await prisma.returnRequest.findUniqueOrThrow({ where: { id: nextId } })).toMatchObject({
      status: 'APPROVED',
    });

    const secondRef = `P4FSH${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    await api()
      .post(`/api/v1/admin/returns/${nextId}/complete`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ fileObjectId: await makeFile(finance.id), transactionRef: secondRef })
      .expect(200);
    const secondPostings = await ledgerOf(nextId);
    const byAccount = Object.fromEntries(
      secondPostings[0].entries.map((entry) => [
        entry.account.code as string,
        { side: entry.side, amount: Number(entry.amount) },
      ]),
    );
    expect(byAccount[`CUS-${buyer.id}`]).toEqual({ side: 'DEBIT', amount: 1_400_000 });
    expect(byAccount['EXP-RETURN-BONUS']).toEqual({ side: 'DEBIT', amount: 42_000 });
    expect(byAccount['CVC-REV-RETURN-FEE']).toEqual({ side: 'CREDIT', amount: 42_000 });
    expect(byAccount['CVC-BANK']).toEqual({ side: 'CREDIT', amount: 1_400_000 });
    const payoutRow = await prisma.payout.findFirstOrThrow({
      where: { purposeType: 'return_request', purposeId: nextId },
      select: { amount: true },
    });
    expect(Number(payoutRow.amount)).toBe(1_400_000);
  });

  it('excludes sold consignment and lets the owner withdraw a request', async () => {
    const campaignId = await openCampaign({ returnAfterDays: 5, returnBonusRate: 0.03 });
    const buyer = await paidBuyer(campaignId, 12);
    await distribute(campaignId);
    const slot = await prisma.participation.findFirstOrThrow({
      where: { userId: buyer.id, campaignId },
      select: { id: true },
    });
    await api()
      .post(`/api/v1/me/participations/${slot.id}/send-to-resale`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ storeId, title: 'Bán giùm P4F' })
      .expect(200);
    await backdate(slot.id, 6);

    // 20 units are at the counter; a customer bought 15 of them.
    await fakeSale(campaignId, 15);
    const view = await api()
      .get(`/api/v1/me/participations/${slot.id}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(view.body.products[0]).toMatchObject({
      entitled: 20,
      pickedUp: 0,
      unsoldConsigned: 5,
      eligible: 5,
    });
    expect(view.body.estimate).toMatchObject({
      goodsValue: 500_000,
      bonusAmount: 15_000,
      refundAmount: 515_000,
    });

    const created = await api()
      .post(`/api/v1/me/participations/${slot.id}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 5 }] })
      .expect(200);
    const returnId = created.body.id as string;
    expect(created.body.storeId).toBe(storeId);

    // A stranger cannot read or act on someone else's return.
    const stranger = await createVerifiedUser();
    await api().get(`/api/v1/me/returns/${returnId}`).set(auth(stranger)).expect(404);
    await api()
      .post(`/api/v1/admin/returns/${returnId}/reject`)
      .set(auth(stranger))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'không có quyền' })
      .expect(403);

    // The owner may withdraw before the money leaves; that frees the units.
    const cancelled = await api()
      .post(`/api/v1/me/returns/${returnId}/cancel`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Khách mua hết rồi' })
      .expect(200);
    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Khách mua hết rồi',
    });
    const freed = await api()
      .get(`/api/v1/me/participations/${slot.id}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(freed.body.products[0]).toMatchObject({ alreadyClaimed: 0, eligible: 5 });

    // Approval only comes after QC; the money never moves on a rejected claim.
    const again = await api()
      .post(`/api/v1/me/participations/${slot.id}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 5 }] })
      .expect(200);
    const secondId = again.body.id as string;
    const noQc = await api()
      .post(`/api/v1/admin/returns/${secondId}/approve`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({});
    expect(noQc.status).toBe(409);
    expect(noQc.body.code).toBe('RETURN_INVALID_TRANSITION');

    await api()
      .post(`/api/v1/admin/returns/${secondId}/inspect`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Hàng đã bóc seal' })
      .expect(200);
    const rejected = await api()
      .post(`/api/v1/admin/returns/${secondId}/reject`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send({ note: 'Không đạt chất lượng hoàn' })
      .expect(200);
    expect(rejected.body).toMatchObject({ status: 'REJECTED', refundAmount: 515_000 });
    expect(await prisma.ledgerTransaction.count({ where: { refId: secondId } })).toBe(0);
    expect(await prisma.payout.count({ where: { purposeId: secondId } })).toBe(0);
    expect(await stockOf(campaignId)).toEqual({ central: 2, store: 5 });

    const mine = await api()
      .get('/api/v1/me/returns')
      .set(auth(buyer))
      .query({ status: 'REJECTED' })
      .expect(200);
    expect(mine.body.items.map((row: { id: string }) => row.id)).toEqual([secondId]);
  });

  it('proposes the program daily from the lot parameters, not hard-coded ones', async () => {
    const campaignId = await openCampaign();
    const buyer = await paidBuyer(campaignId, 12);
    await distribute(campaignId);
    const slotId = await pickupAll(campaignId, buyer);

    // Defaults live on the Campaign row, so D5 can change without a deploy.
    const before = await api()
      .get(`/api/v1/me/participations/${slotId}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(before.body).toMatchObject({ returnAfterDays: 45, windowOpen: false });
    const lot = await prisma.campaign.findUniqueOrThrow({
      where: { id: campaignId },
      select: { returnAfterDays: true, returnBonusRate: true },
    });
    expect(lot.returnAfterDays).toBe(45);
    expect(Number(lot.returnBonusRate)).toBeCloseTo(0.03, 6);

    // Day 20: nothing to propose yet.
    await backdate(slotId, 20);
    await returns.suggestEligible();
    expect(await prisma.returnRequest.count({ where: { participationId: slotId } })).toBe(0);

    // Day 46: the sweep offers the return and states the lot's own numbers.
    await backdate(slotId, 46);
    await returns.suggestEligible();
    const row = await prisma.returnRequest.findFirstOrThrow({
      where: { participationId: slotId, status: 'ELIGIBLE' },
      include: { lines: true },
    });
    expect(row).toMatchObject({ source: 'SYSTEM', quantity: 20 });
    expect(Number(row.goodsValue)).toBe(2_000_000);
    expect(Number(row.bonusAmount)).toBe(60_000);
    expect(Number(row.refundAmount)).toBe(2_060_000);
    expect(Number(row.eligibleAt) - Number(row.receivedAt)).toBe(45 * DAY_MS);
    expect(row.lines[0]).toMatchObject({ productId: productA, quantity: 20 });

    // The offer is only a proposal: the real request replaces it.
    const second = await api()
      .get(`/api/v1/me/participations/${slotId}/return-eligibility`)
      .set(auth(buyer))
      .expect(200);
    expect(second.body.requests.map((r: { status: string }) => r.status)).toEqual(['ELIGIBLE']);

    const mine = await api()
      .post(`/api/v1/me/participations/${slotId}/returns`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({ items: [{ productId: productA, quantity: 4 }] })
      .expect(200);
    expect(mine.body).toMatchObject({ status: 'REQUESTED', quantity: 4, bonusAmount: 12_000 });
    expect(
      await prisma.returnRequest.findUniqueOrThrow({
        where: { id: row.id },
        select: { status: true },
      }),
    ).toMatchObject({ status: 'CANCELLED' });

    // A second sweep does not stack offers on top of a live request.
    await returns.suggestEligible();
    expect(
      await prisma.returnRequest.count({
        where: { participationId: slotId, status: 'ELIGIBLE' },
      }),
    ).toBe(0);
  });
});
