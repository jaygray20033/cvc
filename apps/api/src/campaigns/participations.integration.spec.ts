import { randomBytes, randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContractType, Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CampaignClosingService } from './campaign-closing.service';
import { ParticipationsService } from './participations.service';

// P4.32/P4.33 integration — sign the agreement, pay by transfer, finance
// approves (only then ACTIVE), overdue expiry releases the allowance once, and
// closing a lot either produces or refunds every payer with a balanced ledger.
// RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4d-test-';
const SKU_PREFIX = 'CVC-P4D-';
const NAME_PREFIX = 'P4D Test Campaign ';
const FILE_PREFIX = 'p4d/';
const UNIT_PRICE = 100_000;

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let redis: RedisService;
let participations: ParticipationsService;
let closing: CampaignClosingService;

interface TestUser {
  id: string;
  accessToken: string;
}

let sales: TestUser;
let finance: TestUser;
let productId: string;
let receivingAccountId: string;
let campaignSeq = 0;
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

async function createVerifiedUser(): Promise<TestUser> {
  const user = await createUser(['participant']);
  await prisma.kycSubmission.create({ data: { userId: user.id, status: 'APPROVED' } });
  return user;
}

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

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.accessToken}` });
const api = () => request(app.getHttpServer());

describeDb('Participation sign / pay / close (P4.32, P4.33)', () => {
  async function openCampaign(overrides: Record<string, unknown> = {}): Promise<string> {
    campaignSeq += 1;
    const res = await api()
      .post('/api/v1/admin/campaigns')
      .set(auth(sales))
      .send({
        ...baseCampaign,
        name: `${NAME_PREFIX}${campaignSeq}`,
        lines: [{ productId, plannedQty: 20 }],
        ...overrides,
      });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    await api().post(`/api/v1/admin/campaigns/${id}/publish`).set(auth(sales)).expect(200);
    return id;
  }

  async function join(campaignId: string, units: number): Promise<TestUser> {
    const buyer = await createVerifiedUser();
    await api()
      .post(`/api/v1/campaigns/${campaignId}/participations`)
      .set(auth(buyer))
      .set('Idempotency-Key', `join-${buyer.id}`)
      .send({ amount: units * UNIT_PRICE })
      .expect(201);
    const row = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: buyer.id } },
    });
    expect(row).not.toBeNull();
    return buyer;
  }

  function sign(buyer: TestUser, id: string, key = randomUUID()) {
    return api()
      .post(`/api/v1/participations/${id}/sign`)
      .set(auth(buyer))
      .set('Idempotency-Key', key)
      .send({ method: 'MANUAL' });
  }

  function pay(buyer: TestUser, id: string) {
    return api()
      .post(`/api/v1/participations/${id}/pay`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({});
  }

  async function makeProofFile(ownerId: string): Promise<string> {
    const file = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId,
        bucket: 'p4d',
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
    fileIds.push(file.id);
    return file.id;
  }

  async function submitProof(buyer: TestUser, id: string, amount: number) {
    return api()
      .post(`/api/v1/participations/${id}/proof`)
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .send({
        fileObjectId: await makeProofFile(buyer.id),
        amount,
        transferredAt: new Date().toISOString(),
        senderBank: 'Techcombank',
        transactionRef: `TRX${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
      })
      .expect(200);
  }

  function approve(id: string, receivedAmount: number, admin: TestUser = finance) {
    return api()
      .post(`/api/v1/admin/participations/${id}/approve`)
      .set(auth(admin))
      .set('Idempotency-Key', randomUUID())
      .send({ receivedAmount });
  }

  function closeLot(campaignId: string, body: Record<string, unknown> = {}) {
    return api()
      .post(`/api/v1/admin/campaigns/${campaignId}/close`)
      .set(auth(finance))
      .set('Idempotency-Key', randomUUID())
      .send(body);
  }

  // Signed + paid slot, optionally only partly covered.
  async function payAndApprove(
    campaignId: string,
    units: number,
    received: number = units * UNIT_PRICE,
  ): Promise<{ buyer: TestUser; participationId: string }> {
    const buyer = await join(campaignId, units);
    const row = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: buyer.id } },
      select: { id: true },
    });
    const participationId = row!.id;
    await sign(buyer, participationId).expect(200);
    await pay(buyer, participationId).expect(200);
    await submitProof(buyer, participationId, received);
    const res = await approve(participationId, received).expect(200);
    return { buyer, participationId: res.body.participationId };
  }

  async function reservedUnits(campaignId: string): Promise<number> {
    const sum = await prisma.participation.aggregate({
      where: { campaignId, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
      _sum: { unitsBought: true },
    });
    return sum._sum.unitsBought ?? 0;
  }

  async function entriesOf(transactionId: string) {
    return prisma.ledgerEntry.findMany({
      where: { transactionId },
      include: { account: { select: { code: true } } },
    });
  }

  async function transactionByRef(refType: string, refId: string) {
    return prisma.ledgerTransaction.findFirst({
      where: { refType, refId },
      select: { id: true, type: true },
    });
  }

  async function setSetting(key: string, value: number): Promise<void> {
    await prisma.systemSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
    await redis.del(`setting:${key}`);
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    redis = app.get(RedisService);
    participations = app.get(ParticipationsService);
    closing = app.get(CampaignClosingService);

    sales = await createUser(['sales']);
    finance = await createUser(['admin', 'admin_finance']);

    const category = await prisma.category.create({
      data: { name: `P4D Test Category ${Date.now()}`, slug: `p4d-test-${Date.now()}` },
    });
    const product = await prisma.product.create({
      data: { categoryId: category.id, sku: `${SKU_PREFIX}1`, name: 'P4D test product' },
    });
    productId = product.id;

    // Transfers need somewhere to send the money to.
    const receiving = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        holderName: 'CVC P4D',
        accountNoEnc: 'enc',
        accountNoLast4: '4242',
        accountNoHash: `p4d-${randomUUID()}`,
        isDefault: true,
        isActive: true,
      },
    });
    receivingAccountId = receiving.id;

    // The migration seeds this template; recreate a minimal copy if missing.
    await prisma.contractTemplate.upsert({
      where: { type_version: { type: ContractType.PARTICIPATION, version: 1 } },
      create: {
        id: 'ctpl_participation_v1',
        type: ContractType.PARTICIPATION,
        version: 1,
        title: 'Thỏa thuận tham gia lô mua hộ',
        content:
          'THỎA THUẬN {{contractNo}} {{units}} đơn vị, {{totalAmount}} {{currency}}, hạn {{paymentDueDays}} ngày, hoàn hàng {{returnAfterDays}} ngày {{returnBonusPercent}}%.',
        isActive: true,
      },
      update: {},
    });
    await setSetting('campaigns.closeThresholdRate', 0.5);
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
    const contracts = await prisma.contract.findMany({
      where: { ownerType: 'participation', ownerId: { in: slotIds } },
      select: { id: true },
    });
    await prisma.contract.deleteMany({ where: { id: { in: contracts.map((row) => row.id) } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.participation.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaignStageLog.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await prisma.idempotencyKey.deleteMany({
      where: {
        OR: [
          { scope: { startsWith: '/api/v1/participations' } },
          { scope: { startsWith: '/api/v1/admin/participations' } },
          { scope: { startsWith: '/api/v1/campaigns' } },
          { scope: { startsWith: '/api/v1/admin/campaigns' } },
        ],
      },
    });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.receivingAccount.deleteMany({ where: { accountNoHash: { startsWith: 'p4d-' } } });
    await prisma.notification.deleteMany({
      where: { user: { email: { startsWith: EMAIL_PREFIX } } },
    });
    await prisma.session.deleteMany({
      where: { user: { email: { startsWith: EMAIL_PREFIX } } },
    });
    await prisma.userRole.deleteMany({ where: { user: { email: { startsWith: EMAIL_PREFIX } } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
    const keys = ['campaigns.closeThresholdRate', 'campaigns.paymentDueDays'];
    await prisma.systemSetting.deleteMany({ where: { key: { in: keys } } });
    await redis.del('setting:campaigns.closeThresholdRate');
    await redis.del('setting:campaigns.paymentDueDays');
    await prisma.product.deleteMany({ where: { sku: { startsWith: SKU_PREFIX } } });
    await prisma.category.deleteMany({ where: { name: { startsWith: 'P4D Test Category' } } });
  }

  it('renders the agreement, signs it and opens the payment window', async () => {
    const campaignId = await openCampaign();
    const buyer = await join(campaignId, 12);
    const slot = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: buyer.id } },
      select: { id: true },
    });
    const id = slot!.id;

    // Paying before signing is refused and keeps the slot untouched.
    await pay(buyer, id).expect(409);
    const stranger = await createVerifiedUser();
    await api().get(`/api/v1/participations/${id}/contract`).set(auth(stranger)).expect(404);
    await sign(stranger, id).expect(403);

    const preview = await api()
      .get(`/api/v1/participations/${id}/contract`)
      .set(auth(buyer))
      .expect(200);
    expect(preview.body).toMatchObject({ participationId: id, amountPayable: 1_200_000 });
    expect(preview.body.contractStatus).toBeNull();
    expect(preview.body.content).toContain('1.200.000');
    expect(preview.body.content).toContain('{{contractNo}}');
    expect(preview.body.content).not.toContain('{{units}}');
    expect(preview.body.content).not.toContain('{{totalAmount}}');

    const noKey = await api()
      .post(`/api/v1/participations/${id}/sign`)
      .set(auth(buyer))
      .send({ method: 'MANUAL' })
      .expect(400);
    expect(noKey.body.code).toBe('MISSING_IDEMPOTENCY_KEY');

    const signed = await sign(buyer, id).expect(200);
    expect(signed.body.status).toBe('PENDING_PAYMENT');
    expect(signed.body.contractNo).toMatch(/^CVC-PT-/);
    expect(signed.body.amountPayable).toBe(1_200_000);
    expect(
      new Date(signed.body.payDueAt).getTime() - new Date(signed.body.signedAt).getTime(),
    ).toBe(3 * 86_400_000);

    const contract = await prisma.contract.findFirst({
      where: { ownerType: 'participation', ownerId: id },
      include: { versions: true, parties: true, signatures: true },
    });
    expect(contract?.status).toBe('SIGNED');
    expect(contract?.providerRef).toBe(signed.body.contractNo);
    expect(contract?.versions[0].content).toContain(signed.body.contractNo);
    expect(contract?.parties.map((party) => party.role).sort()).toEqual(['buyer', 'cvc']);
    expect(contract?.signatures).toHaveLength(1);
    expect(contract?.signatures[0].method).toBe('MANUAL');

    const row = await prisma.participation.findUnique({ where: { id } });
    expect(row).toMatchObject({ status: 'PENDING_PAYMENT' });
    expect(row?.signedAt).toBeTruthy();
    expect(row?.payDueAt).toBeTruthy();

    const logs = await prisma.campaignStageLog.findMany({ where: { campaignId } });
    expect(logs.some((log) => log.note?.includes(`Ký thỏa thuận ${signed.body.contractNo}`))).toBe(
      true,
    );
    expect(
      await prisma.notification.findFirst({
        where: { userId: buyer.id, event: 'participation.signed' },
      }),
    ).not.toBeNull();

    // The rendered copy now carries the contract number, and replay is refused.
    const after = await api()
      .get(`/api/v1/participations/${id}/contract`)
      .set(auth(buyer))
      .expect(200);
    expect(after.body.contractStatus).toBe('SIGNED');
    expect(after.body.content).not.toContain('{{contractNo}}');
    expect((await sign(buyer, id, randomUUID())).body.code).toBe('INVALID_PARTICIPATION_STATE');
  }, 60_000);

  it('keeps the slot pending until finance approves the proof, then posts one balanced entry', async () => {
    const campaignId = await openCampaign();
    const buyer = await join(campaignId, 5);
    const slot = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: buyer.id } },
      select: { id: true },
    });
    const id = slot!.id;
    await sign(buyer, id).expect(200);

    // No transfer account yet -> the lot cannot collect.
    const accounts = await prisma.receivingAccount.findMany({ where: { isActive: true } });
    expect(accounts.some((row) => row.id === receivingAccountId)).toBe(true);
    await prisma.receivingAccount.updateMany({ data: { isActive: false } });
    const noAccount = await pay(buyer, id).expect(409);
    expect(noAccount.body.code).toBe('NO_RECEIVING_ACCOUNT');
    for (const account of accounts) {
      await prisma.receivingAccount.update({ where: { id: account.id }, data: { isActive: true } });
    }

    const first = await pay(buyer, id).expect(200);
    expect(first.body.reused).toBe(false);
    expect(first.body.payment).toMatchObject({
      status: 'AWAITING_PROOF',
      amount: '500000',
      currency: 'VND',
    });
    expect(first.body.payment.referenceCode).toMatch(/^PAR[0-9A-F]{12}$/);
    const paymentId = first.body.payment.id as string;

    const again = await pay(buyer, id).expect(200);
    expect(again.body.reused).toBe(true);
    expect(again.body.payment.id).toBe(paymentId);

    // Proof before any money is confirmed: still PENDING_PAYMENT (DoD).
    const proof = await submitProof(buyer, id, 500_000);
    expect(proof.body.payment.status).toBe('PROOF_SUBMITTED');
    expect(proof.body.payment.proofs).toHaveLength(1);
    const detail = await api().get(`/api/v1/participations/${id}`).set(auth(buyer)).expect(200);
    expect(detail.body.status).toBe('PENDING_PAYMENT');
    expect(detail.body.canCancel).toBe(true);
    expect(detail.body.contract).toMatchObject({ status: 'SIGNED' });
    expect(await transactionByRef('participation_payment', paymentId)).toBeNull();

    // Only finance may approve, and never more than what is owed.
    await approve(id, 500_000, buyer).expect(403);
    const tooMuch = await approve(id, 600_000).expect(400);
    expect(tooMuch.body.code).toBe('RECEIVED_ABOVE_REQUESTED');

    const approved = await approve(id, 500_000).expect(200);
    expect(approved.body).toMatchObject({ participationId: id, status: 'ACTIVE' });
    expect(approved.body.ledgerTransactionId).toBeTruthy();

    const entries = await entriesOf(approved.body.ledgerTransactionId as string);
    expect(entries).toHaveLength(2);
    const debit = entries.find((entry) => entry.side === 'DEBIT');
    const credit = entries.find((entry) => entry.side === 'CREDIT');
    expect(debit?.account.code).toBe('CVC-BANK');
    expect(credit?.account.code).toBe(`CUS-${buyer.id}`);
    expect(Number(debit?.amount)).toBe(500_000);
    expect(Number(credit?.amount)).toBe(500_000);

    const paid = await prisma.participation.findUnique({ where: { id } });
    expect(paid).toMatchObject({ status: 'ACTIVE' });
    expect(Number(paid?.amountPaid)).toBe(500_000);
    expect(paid?.paidAt).toBeTruthy();
    expect(paid?.allowanceReleasedAt).toBeNull();
    expect(await prisma.payment.findUnique({ where: { id: paymentId } })).toMatchObject({
      status: 'APPROVED',
    });

    // Replay of the approval posts nothing a second time.
    const replay = await approve(id, 500_000).expect(409);
    expect(replay.body.code).toBe('INVALID_PAYMENT_STATE');
    expect(
      await prisma.ledgerTransaction.count({
        where: { refType: 'participation_payment', refId: paymentId },
      }),
    ).toBe(1);
    expect(
      await prisma.ledgerEntry.count({
        where: { transactionId: approved.body.ledgerTransactionId },
      }),
    ).toBe(2);
    expect(
      await prisma.notification.findFirst({
        where: { userId: buyer.id, event: 'participation.paid' },
      }),
    ).not.toBeNull();
  }, 90_000);

  it('rejects a bad proof, then covers the remainder in two approvals', async () => {
    const campaignId = await openCampaign();
    const buyer = await join(campaignId, 6);
    const slot = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: buyer.id } },
      select: { id: true },
    });
    const id = slot!.id;
    await sign(buyer, id).expect(200);
    await pay(buyer, id).expect(200);
    await submitProof(buyer, id, 600_000);

    const rejected = await api()
      .post(`/api/v1/admin/participations/${id}/reject`)
      .set(auth(finance))
      .send({ reason: 'Ảnh không đọc được số tiền.' })
      .expect(200);
    expect(rejected.body.status).toBe('REJECTED');
    expect(
      await prisma.payment.findUnique({ where: { id: rejected.body.paymentId } }),
    ).toMatchObject({
      status: 'REJECTED',
    });
    expect(
      await prisma.notification.findFirst({
        where: { userId: buyer.id, event: 'participation.payment_rejected' },
      }),
    ).not.toBeNull();

    // Same payment accepts a fresh proof while the window is open.
    const resubmit = await submitProof(buyer, id, 600_000);
    expect(resubmit.body.payment.id).toBe(rejected.body.paymentId);
    expect(resubmit.body.payment.status).toBe('PROOF_SUBMITTED');

    const partial = await approve(id, 400_000).expect(200);
    expect(partial.body.status).toBe('PENDING_PAYMENT');
    expect(partial.body.followUpPaymentId).toBeTruthy();
    expect(Number(partial.body.amountPaid)).toBe(400_000);
    expect(
      await prisma.notification.findFirst({
        where: { userId: buyer.id, event: 'participation.payment_follow_up' },
      }),
    ).not.toBeNull();

    // The follow-up request created by the partial approval is reused.
    const followUp = await pay(buyer, id).expect(200);
    expect(followUp.body.reused).toBe(true);
    expect(followUp.body.payment.id).toBe(partial.body.followUpPaymentId);
    expect(Number(followUp.body.payment.requestedAmount)).toBe(200_000);
    await submitProof(buyer, id, 200_000);
    const done = await approve(id, 200_000).expect(200);
    expect(done.body.status).toBe('ACTIVE');
    expect(Number(done.body.amountPaid)).toBe(600_000);

    const payments = await prisma.payment.findMany({
      where: { purposeType: 'participation', purposeId: id },
    });
    expect(payments.map((row) => row.status).sort()).toEqual(['APPROVED', 'PARTIAL']);

    // Two ledger posts, each one balanced on its own.
    for (const payment of payments) {
      const trx = await transactionByRef('participation_payment', payment.id);
      expect(trx).not.toBeNull();
      const entries = await entriesOf(trx!.id);
      const total = entries.reduce((acc, entry) => acc.plus(entry.amount), new Prisma.Decimal(0));
      const debit = entries
        .filter((entry) => entry.side === 'DEBIT')
        .reduce((acc, entry) => acc.plus(entry.amount), new Prisma.Decimal(0));
      expect(entries).toHaveLength(2);
      expect(total.div(2).equals(debit)).toBe(true);
    }
  }, 90_000);

  it('releases the allowance and refunds the partial payment exactly once (DoD)', async () => {
    const campaignId = await openCampaign();
    const { participationId } = await payAndApprove(campaignId, 10, 300_000);
    expect(await reservedUnits(campaignId)).toBe(10);

    // Backdate the payment window so the sweep finds it.
    await prisma.participation.update({
      where: { id: participationId },
      data: { payDueAt: new Date(Date.now() - 60_000) },
    });

    const first = await participations.expireDue();
    expect(first.expired).toBeGreaterThanOrEqual(1);

    const expired = await prisma.participation.findUnique({ where: { id: participationId } });
    expect(expired).toMatchObject({ status: 'EXPIRED' });
    expect(expired?.allowanceReleasedAt).toBeTruthy();
    expect(expired?.expiredAt).toBeTruthy();
    expect(await reservedUnits(campaignId)).toBe(0);
    expect(Number(expired?.amountPaid)).toBe(300_000);

    const refund = await transactionByRef('participation_refund', participationId);
    expect(refund?.type).toBe('REFUND');
    const entries = await entriesOf(refund!.id);
    expect(entries).toHaveLength(2);
    const debit = entries.find((entry) => entry.side === 'DEBIT');
    expect(debit?.account.code).toBe(`CUS-${expired?.userId}`);
    expect(Number(debit?.amount)).toBe(300_000);
    expect(entries.find((entry) => entry.side === 'CREDIT')?.account.code).toBe('CVC-BANK');

    const payments = await prisma.payment.findMany({
      where: { purposeType: 'participation', purposeId: participationId },
    });
    expect(payments.map((row) => row.status).sort()).toEqual(['EXPIRED', 'REFUNDED']);
    expect(
      await prisma.notification.findFirst({
        where: { userId: expired?.userId, event: 'participation.payment_expired' },
      }),
    ).not.toBeNull();

    // A second release (double cron tick or an admin cancel) changes nothing.
    const releasedAt = expired?.allowanceReleasedAt?.getTime();
    expect((await participations.expireDue()).expired).toBe(0);
    const twice = await participations.settleRelease(participationId, {
      to: 'CANCELLED',
      actorId: finance.id,
      reason: 'thử nhả lần hai',
      note: 'manual retry',
    });
    expect(twice).toMatchObject({ released: false, refunded: 0, alreadyReleased: true });

    const after = await prisma.participation.findUnique({ where: { id: participationId } });
    expect(after?.status).toBe('EXPIRED');
    expect(after?.allowanceReleasedAt?.getTime()).toBe(releasedAt);
    expect(
      await prisma.ledgerTransaction.count({
        where: { refType: 'participation_refund', refId: participationId },
      }),
    ).toBe(1);
    expect(
      await prisma.ledgerTransaction.count({
        where: { idempotencyKey: `participation-refund:${participationId}` },
      }),
    ).toBe(1);

    // The freed allowance is sellable again.
    const next = await join(campaignId, 10);
    const row = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: next.id } },
    });
    expect(row?.status).toBe('PENDING_SIGN');
    expect(await reservedUnits(campaignId)).toBe(10);
  }, 90_000);

  it('cancelling a lot refunds every payer in full and keeps the ledger balanced (DoD)', async () => {
    const campaignId = await openCampaign();
    await setSetting('campaigns.closeThresholdRate', 1);

    const a = await payAndApprove(campaignId, 6);
    const b = await payAndApprove(campaignId, 4);

    const res = await closeLot(campaignId).expect(200);
    expect(res.body).toMatchObject({
      campaignId,
      decision: 'CANCELLED',
      capacity: 20,
      thresholdUnits: 20,
      committedUnits: 10,
      releasedSlots: 2,
      refundedSlots: 2,
      refundedAmount: 1_000_000,
    });
    expect(res.body.ledgerTransactionIds).toHaveLength(2);

    const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
    expect(campaign).toMatchObject({ status: 'CANCELLED', stage: 'CLOSING' });
    expect(await reservedUnits(campaignId)).toBe(0);

    // Each refund returns exactly what that person paid.
    for (const [slot, amount] of [
      [a.participationId, 600_000],
      [b.participationId, 400_000],
    ] as const) {
      const trx = await transactionByRef('participation_refund', slot);
      const entries = await entriesOf(trx!.id);
      const debit = entries.find((entry) => entry.side === 'DEBIT');
      const credit = entries.find((entry) => entry.side === 'CREDIT');
      expect(Number(debit?.amount)).toBe(amount);
      expect(Number(credit?.amount)).toBe(amount);
      expect(credit?.account.code).toBe('CVC-BANK');
      const row = await prisma.participation.findUnique({ where: { id: slot } });
      expect(row).toMatchObject({ status: 'CANCELLED' });
      expect(row?.allowanceReleasedAt).toBeTruthy();
      expect(
        await prisma.payment.count({
          where: { purposeType: 'participation', purposeId: slot, status: 'REFUNDED' },
        }),
      ).toBe(1);
      expect(
        await prisma.notification.findFirst({
          where: { userId: row?.userId, event: 'participation.cancelled' },
        }),
      ).not.toBeNull();
    }
    expect(
      await prisma.notification.findFirst({
        where: { userId: a.buyer.id, event: 'campaign.cancelled_refunded' },
      }),
    ).not.toBeNull();
    const logs = await prisma.campaignStageLog.findMany({ where: { campaignId } });
    expect(logs.some((log) => log.note?.includes('Báo cáo chốt đợt'))).toBe(true);
    expect(logs.some((log) => log.note?.includes('Hủy lô'))).toBe(true);

    // Whole-book trial balance still holds after the reversals.
    const sums = await prisma.ledgerEntry.groupBy({ by: ['side'], _sum: { amount: true } });
    let debitTotal = new Prisma.Decimal(0);
    let creditTotal = new Prisma.Decimal(0);
    for (const row of sums) {
      const amount = row._sum.amount ?? new Prisma.Decimal(0);
      if (row.side === 'DEBIT') debitTotal = debitTotal.plus(amount);
      else creditTotal = creditTotal.plus(amount);
    }
    expect(debitTotal.equals(creditTotal)).toBe(true);

    // Replay of the close is refused and refunds nobody twice.
    const replay = await closeLot(campaignId).expect(409);
    expect(replay.body.code).toBe('CAMPAIGN_NOT_CLOSABLE');
    expect(
      await prisma.ledgerTransaction.count({
        where: {
          refType: 'participation_refund',
          refId: { in: [a.participationId, b.participationId] },
        },
      }),
    ).toBe(2);
  }, 120_000);

  it('produces when the threshold is met and releases the unpaid slots', async () => {
    const campaignId = await openCampaign();
    await setSetting('campaigns.closeThresholdRate', 0.5);

    const paidSlot = await payAndApprove(campaignId, 10);
    const idleBuyer = await join(campaignId, 5);
    const idle = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: idleBuyer.id } },
      select: { id: true },
    });

    const res = await closeLot(campaignId).expect(200);
    expect(res.body).toMatchObject({
      campaignId,
      decision: 'PRODUCTION',
      thresholdUnits: 10,
      committedUnits: 15,
      paidUnits: 10,
      paidAmount: 1_000_000,
      releasedSlots: 1,
      refundedSlots: 0,
      refundedAmount: 0,
    });

    const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
    expect(campaign).toMatchObject({ stage: 'PRODUCTION' });
    expect(
      await prisma.participation.findUnique({ where: { id: paidSlot.participationId } }),
    ).toMatchObject({ status: 'ACTIVE' });
    const idleRow = await prisma.participation.findUnique({ where: { id: idle!.id } });
    expect(idleRow).toMatchObject({ status: 'CANCELLED' });
    expect(idleRow?.allowanceReleasedAt).toBeTruthy();
    expect(await transactionByRef('participation_refund', idle!.id)).toBeNull();
    expect(await reservedUnits(campaignId)).toBe(10);

    expect(
      await prisma.notification.findFirst({
        where: { userId: idleBuyer.id, event: 'campaign.production_started' },
      }),
    ).not.toBeNull();
    const logs = await prisma.campaignStageLog.findMany({
      where: { campaignId, stage: 'PRODUCTION' },
    });
    expect(logs.some((log) => log.note?.includes('Đủ ngưỡng 15/20'))).toBe(true);

    // A closed lot leaves the closable set.
    const again = await closeLot(campaignId).expect(409);
    expect(again.body.code).toBe('CAMPAIGN_NOT_CLOSABLE');
  }, 120_000);

  it('sweeps lots whose deadline passed', async () => {
    const campaignId = await openCampaign();
    const buyer = await join(campaignId, 2);
    const slot = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: buyer.id } },
      select: { id: true },
    });
    await sign(buyer, slot!.id).expect(200);
    await prisma.campaign.update({
      where: { id: campaignId },
      data: { deadline: new Date(Date.now() - 60_000) },
    });

    const result = await closing.closeDueLots();
    expect(result.closed).toContain(campaignId);

    const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
    expect(campaign?.status).toBe('CANCELLED');
    const row = await prisma.participation.findUnique({ where: { id: slot!.id } });
    expect(row).toMatchObject({ status: 'CANCELLED' });
    expect(row?.allowanceReleasedAt).toBeTruthy();
    // Nothing was paid, so the sweep must not invent a refund entry.
    expect(await transactionByRef('participation_refund', slot!.id)).toBeNull();

    // Running the sweep again does not touch the lot.
    expect((await closing.closeDueLots()).closed).not.toContain(campaignId);
  }, 90_000);

  it('blocks cancel once money is in the bank', async () => {
    const campaignId = await openCampaign();
    const idleBuyer = await join(campaignId, 3);
    const idleSlot = await prisma.participation.findUnique({
      where: { campaignId_userId: { campaignId, userId: idleBuyer.id } },
      select: { id: true },
    });
    const cancel = await api()
      .post(`/api/v1/participations/${idleSlot!.id}/cancel`)
      .set(auth(idleBuyer))
      .set('Idempotency-Key', randomUUID())
      .send({ reason: 'Đổi kế hoạch' })
      .expect(200);
    expect(cancel.body).toMatchObject({ status: 'CANCELLED', released: true, refunded: 0 });
    expect(await reservedUnits(campaignId)).toBe(0);

    const paid = await payAndApprove(campaignId, 4);
    const blocked = await api()
      .post(`/api/v1/participations/${paid.participationId}/cancel`)
      .set(auth(paid.buyer))
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(409);
    expect(blocked.body.code).toBe('PARTICIPATION_HAS_PAYMENT');
    expect(await reservedUnits(campaignId)).toBe(4);
  }, 90_000);
});
