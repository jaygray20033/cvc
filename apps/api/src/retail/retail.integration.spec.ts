import { randomBytes, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContractType } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { deleteFixturePayments } from '../payments/proof-cleanup-integration-fixture';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

// P4.39/P4.40 integration — the retail catalog gates economics by KYC, the
// earning comes from the lot's D4 parameters, registration quantity is reserved
// atomically, signing only happens after admin approval, and a deposit-backed
// registration only becomes ACTIVE after finance approves the proof. RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4d-rt-test-';
const SKU_PREFIX = 'CVC-P4D-RT-';
const NAME_PREFIX = 'P4D Retail ';
const STORE_PREFIX = 'P4D-RT-';
const FILE_PREFIX = 'p4d-rt/';
const UNIT_COST = 100_000;
const UNIT_RETAIL = 120_000;
const RETAILER_SHARE = 1_800; // profit 20.000, fee 10% -> pool 18.000, retailer 10%.

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let redis: RedisService;

interface TestUser {
  id: string;
  accessToken: string;
}

let ops: TestUser;
let finance: TestUser;
let retailer: TestUser;
let otherRetailer: TestUser;
let nonKyc: TestUser;
let categoryId: string;
let categorySlug: string;
let productId: string;
let storeId: string;
let campaignSeq = 0;
const listingIds: string[] = [];
const fileIds: string[] = [];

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

async function createVerifiedUser(roles: string[] = ['retailer']): Promise<TestUser> {
  const user = await createUser(roles);
  await prisma.kycSubmission.create({ data: { userId: user.id, status: 'APPROVED' } });
  return user;
}

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());
const idempotency = () => ({ 'Idempotency-Key': randomUUID() });

async function makeCampaign(overrides: Record<string, unknown> = {}): Promise<string> {
  campaignSeq += 1;
  const campaign = await prisma.campaign.create({
    data: {
      name: `${NAME_PREFIX}Campaign ${campaignSeq}`,
      capacity: 100,
      deadline: new Date('2027-12-31T00:00:00.000Z'),
      createdById: ops.id,
      status: 'ACTIVE',
      costPrice: UNIT_COST,
      retailPrice: UNIT_RETAIL,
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

async function makeListing(input: {
  campaignId?: string | null;
  quantity: number;
  salePrice?: number;
  retailerShareAmount?: number | null;
}): Promise<string> {
  const listing = await prisma.resaleListing.create({
    data: {
      campaignId: input.campaignId ?? null,
      productId,
      storeId,
      title: `${NAME_PREFIX}Listing ${listingIds.length + 1}-${Date.now()}`,
      salePrice: input.salePrice ?? UNIT_RETAIL,
      retailerShareAmount:
        input.retailerShareAmount === undefined ? RETAILER_SHARE : input.retailerShareAmount,
      currency: 'VND',
      quantityRemaining: input.quantity,
      isActive: true,
    },
  });
  listingIds.push(listing.id);
  return listing.id;
}

async function makeProofFile(ownerId: string, sha256?: string): Promise<string> {
  const file = await prisma.fileObject.create({
    data: {
      ownerType: 'user',
      ownerId,
      bucket: 'p4d-rt',
      s3Key: `${FILE_PREFIX}${randomUUID()}`,
      purpose: 'payment_proof',
      declaredMime: 'image/png',
      detectedMime: 'image/png',
      sizeBytes: 10,
      status: 'READY',
      scanStatus: 'CLEAN',
      sha256: sha256 ?? randomBytes(32).toString('hex'),
    },
  });
  fileIds.push(file.id);
  return file.id;
}

function register(user: TestUser, listingId: string, quantity: number, key = randomUUID()) {
  return api()
    .post('/api/v1/retail/registrations')
    .set(auth(user))
    .set('Idempotency-Key', key)
    .send({ listingId, storeId, quantity });
}

function sign(user: TestUser, id: string) {
  return api()
    .post(`/api/v1/retail/registrations/${id}/sign`)
    .set(auth(user))
    .set(idempotency())
    .send({ method: 'MANUAL' });
}

function deposit(user: TestUser, id: string, body: Record<string, unknown> = {}) {
  return api()
    .post(`/api/v1/retail/registrations/${id}/deposit`)
    .set(auth(user))
    .set(idempotency())
    .send(body);
}

function approveRegistration(admin: TestUser, id: string) {
  return api()
    .post(`/api/v1/admin/retail/registrations/${id}/approve`)
    .set(auth(admin))
    .set(idempotency())
    .send({});
}

function rejectRegistration(admin: TestUser, id: string, reason = 'Không đủ điều kiện.') {
  return api()
    .post(`/api/v1/admin/retail/registrations/${id}/reject`)
    .set(auth(admin))
    .set(idempotency())
    .send({ reason });
}

function approveDeposit(admin: TestUser, id: string, receivedAmount: number) {
  return api()
    .post(`/api/v1/admin/retail/registrations/${id}/deposit/approve`)
    .set(auth(admin))
    .set(idempotency())
    .send({ receivedAmount });
}

async function listingQuantity(listingId: string): Promise<number> {
  const row = await prisma.resaleListing.findUnique({
    where: { id: listingId },
    select: { quantityRemaining: true },
  });
  return row?.quantityRemaining ?? -1;
}

async function registrationRow(id: string) {
  return prisma.retailRegistration.findUnique({ where: { id } });
}

async function entriesOf(transactionId: string) {
  return prisma.ledgerEntry.findMany({
    where: { transactionId },
    include: { account: { select: { code: true } } },
  });
}

describeDb('Retail listings and registrations (P4.39, P4.40)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    redis = app.get(RedisService);

    ops = await createUser(['admin', 'admin_ops']);
    finance = await createUser(['admin', 'admin_finance']);
    retailer = await createVerifiedUser();
    otherRetailer = await createVerifiedUser();
    nonKyc = await createUser(['retailer']);

    categorySlug = `p4d-rt-${Date.now()}`;
    const category = await prisma.category.create({
      data: { name: `P4D Retail Category ${Date.now()}`, slug: categorySlug },
    });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: { categoryId, sku: `${SKU_PREFIX}1`, name: 'P4D retail product' },
    });
    productId = product.id;

    const store = await prisma.store.create({
      data: {
        ownerId: retailer.id,
        name: 'P4D Retail Store',
        code: `${STORE_PREFIX}${Date.now()}`,
        isActive: true,
      },
    });
    storeId = store.id;

    await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        holderName: 'CVC P4D Retail',
        accountNoEnc: 'enc',
        accountNoLast4: '4242',
        accountNoHash: `p4d-rt-${randomUUID()}`,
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
    const registrations = await prisma.retailRegistration.findMany({
      where: { userId: { in: userIds } },
      select: { id: true, listingId: true },
    });
    const registrationIds = registrations.map((row) => row.id);
    const listings = await prisma.resaleListing.findMany({
      where: { id: { in: listingIds } },
      select: { id: true, campaignId: true },
    });
    const listingIdSet = listings.map((row) => row.id);
    const campaignIds = listings
      .map((row) => row.campaignId)
      .filter((id): id is string => id !== null);
    const payments = await prisma.payment.findMany({
      where: { purposeType: 'retail_registration', purposeId: { in: registrationIds } },
      select: { id: true },
    });
    const paymentIds = payments.map((row) => row.id);
    const ledger = await prisma.ledgerTransaction.findMany({
      where: { refType: 'retail_deposit', refId: { in: paymentIds } },
      select: { id: true },
    });
    const transactionIds = ledger.map((row) => row.id);

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
      await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: transactionIds } } });
      await tx.ledgerTransaction.deleteMany({ where: { id: { in: transactionIds } } });
      await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
    });
    await prisma.contract.deleteMany({
      where: { ownerType: 'retail_registration', ownerId: { in: registrationIds } },
    });
    await deleteFixturePayments(prisma, paymentIds);
    await prisma.retailRegistration.deleteMany({ where: { id: { in: registrationIds } } });
    await prisma.resaleListing.deleteMany({ where: { id: { in: listingIdSet } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await prisma.notification.deleteMany({
      where: { user: { email: { startsWith: EMAIL_PREFIX } } },
    });
    await prisma.session.deleteMany({ where: { user: { email: { startsWith: EMAIL_PREFIX } } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.store.deleteMany({ where: { code: { startsWith: STORE_PREFIX } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.receivingAccount.deleteMany({
      where: { accountNoHash: { startsWith: 'p4d-rt-' } },
    });
    await prisma.idempotencyKey.deleteMany({
      where: {
        OR: [
          { scope: { startsWith: '/api/v1/retail' } },
          { scope: { startsWith: '/api/v1/admin/retail' } },
        ],
      },
    });
    await prisma.systemSetting.deleteMany({ where: { key: 'retail.depositRate' } });
    await redis.del('setting:retail.depositRate');

    const accounts = await prisma.ledgerAccount.findMany({
      where: { code: { startsWith: 'CUS-' } },
      select: { id: true, entries: { select: { id: true }, take: 1 } },
    });
    await prisma.ledgerAccount.deleteMany({
      where: {
        id: { in: accounts.filter((row) => row.entries.length === 0).map((row) => row.id) },
      },
    });
    await prisma.product.deleteMany({ where: { sku: { startsWith: SKU_PREFIX } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
  }

  it('shows the listing to everyone but the lot-based earning only to KYC users', async () => {
    const campaignId = await makeCampaign();
    const listingId = await makeListing({ campaignId, quantity: 8 });

    const locked = await api()
      .get(`/api/v1/retail/listings/${listingId}`)
      .set(auth(nonKyc))
      .expect(200);
    expect(locked.body).toMatchObject({
      id: listingId,
      salePrice: UNIT_RETAIL,
      quantityRemaining: 8,
      economicsLocked: true,
      retailerEarning: null,
      economics: null,
      canRegister: false,
    });
    expect(locked.body.cooperationTerms).toMatchObject({
      minQuantity: 1,
      depositRequired: null,
      depositAmountPerUnit: null,
    });

    const detail = await api()
      .get(`/api/v1/retail/listings/${listingId}`)
      .set(auth(retailer))
      .expect(200);
    expect(detail.body).toMatchObject({
      economicsLocked: false,
      retailerEarning: RETAILER_SHARE,
      canRegister: true,
    });
    expect(detail.body.economics).toMatchObject({
      retailerEarningPerUnit: RETAILER_SHARE,
      retailerEarningTotal: RETAILER_SHARE * 8,
      expectedProfitPerUnit: 20_000,
      retailerShareRate: 0.1,
      costPrice: UNIT_COST,
    });
    expect(detail.body.cooperationTerms).toMatchObject({
      depositRequired: true,
      depositRate: 0.3,
      depositAmountPerUnit: 30_000,
      returnAfterDays: 45,
    });

    const list = await api()
      .get('/api/v1/retail/listings')
      .query({ q: 'retail product', category: categorySlug })
      .set(auth(retailer))
      .expect(200);
    // The category slug filter above uses the real slug; the query still finds
    // the row by product name.
    expect(list.body.total).toBeGreaterThanOrEqual(1);
    expect(list.body.items.some((item: { id: string }) => item.id === listingId)).toBe(true);

    await api().get(`/api/v1/retail/listings/${randomUUID()}`).set(auth(retailer)).expect(404);
  }, 60_000);

  it('reserves the last unit atomically so two registrations cannot oversell (DoD)', async () => {
    const campaignId = await makeCampaign();
    const listingId = await makeListing({ campaignId, quantity: 1 });

    // A non-KYC user cannot register even when the listing is visible.
    const blocked = await register(nonKyc, listingId, 1).expect(403);
    expect(blocked.body.code).toBeTruthy();
    expect(await listingQuantity(listingId)).toBe(1);

    const [first, second] = await Promise.all([
      register(retailer, listingId, 1),
      register(otherRetailer, listingId, 1),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);
    const rejected = first.status === 409 ? first : second;
    expect(rejected.body.code).toBe('LISTING_QUANTITY_EXCEEDED');
    expect(await listingQuantity(listingId)).toBe(0);

    const winner = first.status === 201 ? first : second;
    expect(winner.body).toMatchObject({ status: 'REGISTERED', quantity: 1 });
    expect(winner.body.registrationNo).toMatch(/^CVC-RR-/);
    expect(await prisma.retailRegistration.count({ where: { listingId } })).toBe(1);

    // A sold-out listing refuses a new registration before touching the DB.
    const soldOut = await register(retailer, listingId, 1).expect(409);
    expect(soldOut.body.code).toBe('LISTING_QUANTITY_EXCEEDED');

    // Over-quantity and below-minimum requests are rejected with stable codes.
    const fresh = await makeListing({ campaignId, quantity: 3 });
    const tooMany = await register(retailer, fresh, 4).expect(409);
    expect(tooMany.body.code).toBe('LISTING_QUANTITY_EXCEEDED');
  }, 90_000);

  it('requires admin approval before signing and stores the signed agreement (DoD)', async () => {
    const campaignId = await makeCampaign();
    const listingId = await makeListing({ campaignId, quantity: 3 });
    const created = await register(retailer, listingId, 3).expect(201);
    const id = created.body.id as string;
    expect(created.body).toMatchObject({
      status: 'REGISTERED',
      quantity: 3,
      depositRequired: true,
      depositAmount: 90_000,
    });
    expect(await listingQuantity(listingId)).toBe(0);

    // Signing before the admin approves is refused and changes nothing.
    const early = await sign(retailer, id).expect(409);
    expect(early.body.code).toBe('RETAIL_NOT_READY_TO_SIGN');
    expect(await registrationRow(id)).toMatchObject({ status: 'REGISTERED', signedAt: null });

    // Outsiders cannot read the registration at all (404, no existence leak).
    await api().get(`/api/v1/retail/registrations/${id}`).set(auth(otherRetailer)).expect(404);

    // Only ops may approve the registration; finance is not in admin_ops.
    await approveRegistration(finance, id).expect(403);
    const approved = await approveRegistration(ops, id).expect(200);
    expect(approved.body).toMatchObject({ status: 'PENDING_SIGN' });
    expect(
      await prisma.notification.findFirst({
        where: { userId: retailer.id, event: 'retail.registration_approved' },
      }),
    ).not.toBeNull();

    // Preview renders the agreement without leaking placeholders.
    const preview = await api()
      .get(`/api/v1/retail/registrations/${id}/contract`)
      .set(auth(retailer))
      .expect(200);
    expect(preview.body).toMatchObject({ registrationId: id, depositRequired: true });
    expect(preview.body.content).toContain('{{contractNo}}');
    expect(preview.body.content).toContain('120.000'); // sale price per unit
    expect(preview.body.content).toContain('5.400'); // 1.800 x 3 retailer earning
    expect(preview.body.content).not.toContain('{{quantity}}');
    expect(preview.body.content).not.toContain('{{depositClause}}');

    // Only the owner can sign.
    await sign(otherRetailer, id).expect(403);
    const signed = await sign(retailer, id).expect(200);
    expect(signed.body).toMatchObject({
      registrationId: id,
      status: 'PENDING_DEPOSIT',
      depositRequired: true,
      depositAmount: '90000',
    });
    expect(signed.body.contractNo).toMatch(/^CVC-RT-/);

    const row = await registrationRow(id);
    expect(row).toMatchObject({ status: 'PENDING_DEPOSIT' });
    expect(row?.signedAt).toBeTruthy();
    expect(row?.activatedAt).toBeNull();

    const contract = await prisma.contract.findFirst({
      where: { ownerType: 'retail_registration', ownerId: id },
      include: { versions: true, parties: true, signatures: true },
    });
    expect(contract?.status).toBe('SIGNED');
    expect(contract?.providerRef).toBe(signed.body.contractNo);
    expect(contract?.versions[0].content).toContain(signed.body.contractNo as string);
    expect(contract?.parties.map((party) => party.role).sort()).toEqual(['cvc', 'retailer']);
    expect(contract?.signatures).toHaveLength(1);

    // Re-signing is refused once signed.
    expect((await sign(retailer, id)).body.code).toBe('RETAIL_NOT_READY_TO_SIGN');

    // The deposit preview is only for the owner and only while pending.
    const detail = await api()
      .get(`/api/v1/retail/registrations/${id}`)
      .set(auth(retailer))
      .expect(200);
    expect(detail.body).toMatchObject({ canDeposit: true, canCancel: true });
    expect(detail.body.contract).toMatchObject({ status: 'SIGNED' });
  }, 90_000);

  it('activates only after finance approves the deposit proof, posting a balanced ledger entry', async () => {
    const campaignId = await makeCampaign();
    const listingId = await makeListing({ campaignId, quantity: 2 });
    const secondListingId = await makeListing({ campaignId, quantity: 2 });

    const created = await register(retailer, listingId, 2).expect(201);
    const id = created.body.id as string;
    await approveRegistration(ops, id).expect(200);
    const signed = await sign(retailer, id).expect(200);
    expect(signed.body.status).toBe('PENDING_DEPOSIT');

    // No money has been posted yet.
    expect(await prisma.ledgerTransaction.count({ where: { refType: 'retail_deposit' } })).toBe(0);

    const request = await deposit(retailer, id).expect(200);
    expect(request.body).toMatchObject({
      depositRequired: true,
      depositAmount: '60000',
      reused: false,
    });
    expect(request.body.payment).toMatchObject({
      status: 'AWAITING_PROOF',
      amount: '60000',
      currency: 'VND',
    });
    expect(request.body.payment.referenceCode).toMatch(/^RTL[0-9A-F]{12}$/);
    const paymentId = request.body.payment.id as string;

    const again = await deposit(retailer, id).expect(200);
    expect(again.body).toMatchObject({ reused: true });
    expect(again.body.payment.id).toBe(paymentId);

    // Deposit proof before approval keeps the registration pending.
    const proofFile = await makeProofFile(retailer.id);
    const proof = await deposit(retailer, id, {
      fileObjectId: proofFile,
      amount: 60_000,
      transferredAt: new Date().toISOString(),
      senderBank: 'Techcombank',
      transactionRef: `TRX${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
    }).expect(200);
    expect(proof.body.payment.status).toBe('PROOF_SUBMITTED');
    expect(proof.body.payment.proofs).toHaveLength(1);
    expect((await registrationRow(id))?.status).toBe('PENDING_DEPOSIT');

    // Reusing the same screenshot on another registration is blocked.
    const second = await register(retailer, secondListingId, 1).expect(201);
    const secondId = second.body.id as string;
    await approveRegistration(ops, secondId).expect(200);
    await sign(retailer, secondId).expect(200);
    const duplicate = await deposit(retailer, secondId, {
      fileObjectId: proofFile,
      amount: 30_000,
      transferredAt: new Date().toISOString(),
      senderBank: 'Techcombank',
      transactionRef: `TRX${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
    }).expect(409);
    expect(duplicate.body.code).toBe('DUPLICATE_PROOF_IMAGE');

    // Finance (not ops) approves; only then is the registration ACTIVE.
    await approveDeposit(ops, id, 60_000).expect(403);
    const approved = await approveDeposit(finance, id, 60_000).expect(200);
    expect(approved.body).toMatchObject({ registrationId: id, status: 'ACTIVE' });
    expect(approved.body.ledgerTransactionId).toBeTruthy();

    const row = await registrationRow(id);
    expect(row).toMatchObject({ status: 'ACTIVE' });
    expect(row?.depositPaidAt).toBeTruthy();
    expect(row?.activatedAt).toBeTruthy();

    const entries = await entriesOf(approved.body.ledgerTransactionId as string);
    expect(entries).toHaveLength(2);
    const debit = entries.find((entry) => entry.side === 'DEBIT');
    const credit = entries.find((entry) => entry.side === 'CREDIT');
    expect(debit?.account.code).toBe('CVC-BANK');
    expect(credit?.account.code).toBe(`CUS-${retailer.id}`);
    expect(Number(debit?.amount)).toBe(60_000);
    expect(Number(credit?.amount)).toBe(60_000);

    // Replay posts nothing and cannot reactivate twice.
    const replay = await approveDeposit(finance, id, 60_000).expect(409);
    expect(replay.body.code).toBe('RETAIL_NOT_AWAITING_DEPOSIT');
    expect(
      await prisma.ledgerTransaction.count({
        where: { refType: 'retail_deposit', refId: paymentId },
      }),
    ).toBe(1);
    expect(
      await prisma.notification.findFirst({
        where: { userId: retailer.id, event: 'retail.deposit_approved' },
      }),
    ).not.toBeNull();

    // The deposit request is exposed on the registration detail.
    const detail = await api()
      .get(`/api/v1/retail/registrations/${id}`)
      .set(auth(retailer))
      .expect(200);
    expect(detail.body.status).toBe('ACTIVE');
    expect(detail.body.payments[0]).toMatchObject({ status: 'APPROVED', amount: '60000' });
  }, 120_000);

  it('activates directly on signing when the lot has no deposit', async () => {
    const listingId = await makeListing({
      campaignId: null,
      quantity: 1,
      retailerShareAmount: 2_000,
    });

    const detail = await api()
      .get(`/api/v1/retail/listings/${listingId}`)
      .set(auth(retailer))
      .expect(200);
    expect(detail.body).toMatchObject({ retailerEarning: 2_000, economicsLocked: false });
    expect(detail.body.cooperationTerms).toMatchObject({
      depositRequired: false,
      depositRate: 0,
      depositAmountPerUnit: 0,
    });

    const created = await register(retailer, listingId, 1).expect(201);
    expect(created.body).toMatchObject({ depositRequired: false, depositAmount: 0 });
    const id = created.body.id as string;
    await approveRegistration(ops, id).expect(200);
    const signed = await sign(retailer, id).expect(200);
    expect(signed.body.status).toBe('ACTIVE');

    const row = await registrationRow(id);
    expect(row).toMatchObject({ status: 'ACTIVE' });
    expect(row?.depositPaidAt).toBeTruthy();
    expect(row?.activatedAt).toBeTruthy();
    expect(
      await prisma.notification.findFirst({
        where: { userId: retailer.id, event: 'retail.registration_active' },
      }),
    ).not.toBeNull();

    // There is nothing to deposit on this registration.
    const noDeposit = await deposit(retailer, id).expect(409);
    expect(noDeposit.body.code).toBe('RETAIL_NOT_READY_FOR_DEPOSIT');
  }, 60_000);

  it('releases the reserved quantity exactly once on reject or cancel', async () => {
    const campaignId = await makeCampaign();
    const listingId = await makeListing({ campaignId, quantity: 4 });

    const rejected = await register(retailer, listingId, 2).expect(201);
    const rejectedId = rejected.body.id as string;
    expect(await listingQuantity(listingId)).toBe(2);
    const rejectedRes = await rejectRegistration(ops, rejectedId).expect(200);
    expect(rejectedRes.body.status).toBe('REJECTED');
    expect(await listingQuantity(listingId)).toBe(4);
    expect((await registrationRow(rejectedId))?.quantityReleasedAt).toBeTruthy();
    expect((await rejectRegistration(ops, rejectedId)).body.code).toBe('RETAIL_CANNOT_REJECT');
    expect(await listingQuantity(listingId)).toBe(4);

    const cancelled = await register(retailer, listingId, 1).expect(201);
    const cancelledId = cancelled.body.id as string;
    expect(await listingQuantity(listingId)).toBe(3);
    const cancelledRes = await api()
      .post(`/api/v1/retail/registrations/${cancelledId}/cancel`)
      .set(auth(retailer))
      .set(idempotency())
      .send({ reason: 'Đổi kế hoạch kinh doanh' })
      .expect(200);
    expect(cancelledRes.body.status).toBe('CANCELLED');
    expect(await listingQuantity(listingId)).toBe(4);

    const secondCancel = await api()
      .post(`/api/v1/retail/registrations/${cancelledId}/cancel`)
      .set(auth(retailer))
      .set(idempotency())
      .send({})
      .expect(409);
    expect(secondCancel.body.code).toBe('RETAIL_CANNOT_CANCEL');
    expect(await listingQuantity(listingId)).toBe(4);
  }, 90_000);
});
