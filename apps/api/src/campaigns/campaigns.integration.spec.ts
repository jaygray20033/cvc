import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

// P4.29/P4.30 integration — campaigns: draft invisibility, publish, price
// lock after joins, stage log + notification on post-join edits, economics
// preview per campaign parameters (D4).
// P4.31 — quote + join: whole units only, KYC, mandatory Idempotency-Key,
// atomic allowance (DoD: two buyers chase the last units). RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4c-test-';
const SKU_PREFIX = 'CVC-P4C-';
const NAME_PREFIX = 'P4C Test Campaign ';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;
let redis: RedisService;

interface TestUser {
  id: string;
  accessToken: string;
}

let sales: TestUser;
let participant: TestUser;
let productId: string;
let categoryId: string;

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

const baseCampaign = {
  name: `${NAME_PREFIX}nước rót`,
  capacity: 4000,
  deadline: '2027-01-31T00:00:00.000Z',
  costPrice: 100_000,
  retailPrice: 120_000,
  logisticsCost: 0,
  storageCost: 0,
  otherCost: 0,
  participantShareRate: 0.2,
  retailerShareRate: 0.1,
  cvcFeeRate: 0.1,
};

async function createCampaign(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string }> {
  const res = await request(app.getHttpServer())
    .post('/api/v1/admin/campaigns')
    .set('Authorization', `Bearer ${token}`)
    .send({ ...baseCampaign, lines: [{ productId, plannedQty: 4000 }], ...overrides });
  return res.body as { id: string };
}

async function joinCampaign(campaignId: string, userId: string, units: number): Promise<void> {
  await prisma.participation.create({
    data: { campaignId, userId, unitsBought: units, status: 'CONFIRMED', amountPaid: 0 },
  });
}

// P4.31 — joining needs an approved identity.
async function createVerifiedUser(): Promise<TestUser> {
  const user = await createUser(['participant']);
  await prisma.kycSubmission.create({ data: { userId: user.id, status: 'APPROVED' } });
  return user;
}

function joinLot(token: string, campaignId: string, amount: unknown, key: string) {
  return request(app.getHttpServer())
    .post(`/api/v1/campaigns/${campaignId}/participations`)
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', key)
    .send({ amount });
}

function quoteLot(campaignId: string, amount: unknown) {
  return request(app.getHttpServer())
    .post(`/api/v1/campaigns/${campaignId}/quote`)
    .send({ amount });
}

async function cleanup(): Promise<void> {
  const campaigns = await prisma.campaign.findMany({
    where: { name: { startsWith: NAME_PREFIX } },
    select: { id: true },
  });
  const ids = campaigns.map((row) => row.id);
  await prisma.participation.deleteMany({ where: { campaignId: { in: ids } } });
  await prisma.campaign.deleteMany({ where: { id: { in: ids } } });
  await prisma.idempotencyKey.deleteMany({ where: { scope: { startsWith: '/api/v1/campaigns' } } });
  const keys = ['campaigns.minUnitsPerParticipant', 'campaigns.maxUnitsPerParticipant'];
  await prisma.systemSetting.deleteMany({ where: { key: { in: keys } } });
  await redis?.del('setting:campaigns.minUnitsPerParticipant');
  await redis?.del('setting:campaigns.maxUnitsPerParticipant');
  await prisma.notification.deleteMany({
    where: { user: { email: { startsWith: EMAIL_PREFIX } } },
  });
  await prisma.product.deleteMany({ where: { sku: { startsWith: SKU_PREFIX } } });
  await prisma.category.deleteMany({ where: { name: { startsWith: 'P4C Test Category' } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
}

describeDb('Campaigns admin + public (P4.29/P4.30)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    redis = app.get(RedisService);

    sales = await createUser(['sales']);
    participant = await createUser(['participant']);
    const category = await prisma.category.create({
      data: { name: `P4C Test Category ${Date.now()}`, slug: `p4c-test-${Date.now()}` },
    });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: { categoryId, sku: `${SKU_PREFIX}1`, name: 'P4C test product' },
    });
    productId = product.id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('hides draft campaigns from public endpoints', async () => {
    const { id } = await createCampaign(sales.accessToken);

    const list = await request(app.getHttpServer()).get('/api/v1/campaigns').expect(200);
    expect(list.body.items.some((item: { id: string }) => item.id === id)).toBe(false);

    await request(app.getHttpServer()).get(`/api/v1/campaigns/${id}`).expect(404);
    await request(app.getHttpServer()).get(`/api/v1/campaigns/${id}/economics`).expect(404);
  });

  it('requires at least one line before publishing', async () => {
    const { id } = await createCampaign(sales.accessToken, { lines: [] });
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/campaigns/${id}/publish`)
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .expect(409);
    expect(res.body.code).toBe('CAMPAIGN_LINES_REQUIRED');
  });

  it('publishes a draft and exposes economics + risk warnings publicly', async () => {
    const { id } = await createCampaign(sales.accessToken, {
      risks: [{ kind: 'DEMAND', level: 'HIGH', note: 'Nhu cầu chưa khảo sát đủ.' }],
    });
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/campaigns/${id}/publish`)
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .expect(200);
    expect(res.body.status).toBe('ACTIVE');

    const detail = await request(app.getHttpServer()).get(`/api/v1/campaigns/${id}`).expect(200);
    // profit 20000/unit; fee 2000 -> pool 18000 -> 3600 + 1800 -> CVC 14600.
    expect(detail.body.unitEconomics.expectedProfit).toBe(20_000);
    expect(detail.body.unitEconomics.participantShare).toBe(3_600);
    expect(detail.body.unitEconomics.retailerShare).toBe(1_800);
    expect(detail.body.unitEconomics.cvcShare).toBe(14_600);
    expect(detail.body.economics.expectedProfit).toBe(20_000 * 4000);
    expect(detail.body.economics.disclaimer).toContain('DỰ KIẾN');
    expect(detail.body.risks[0].level).toBe('HIGH');

    const economics = await request(app.getHttpServer())
      .get(`/api/v1/campaigns/${id}/economics`)
      .expect(200);
    expect(economics.body.expectedProfit).toBe(20_000 * 4000);
    expect(economics.body.riskWarnings[0].kind).toBe('DEMAND');

    // Replay publish is rejected.
    await request(app.getHttpServer())
      .post(`/api/v1/admin/campaigns/${id}/publish`)
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .expect(409);
  });

  it('blocks price edits after someone joined but logs + announces other edits', async () => {
    const { id } = await createCampaign(sales.accessToken);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/campaigns/${id}/publish`)
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .expect(200);
    await joinCampaign(id, participant.id, 100);

    const price = await request(app.getHttpServer())
      .put(`/api/v1/admin/campaigns/${id}`)
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ retailPrice: 130_000 })
      .expect(409);
    expect(price.body.code).toBe('CAMPAIGN_TERMS_LOCKED');

    const lines = await request(app.getHttpServer())
      .post(`/api/v1/admin/campaigns/${id}/lines`)
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ lines: [{ productId, plannedQty: 5000 }] })
      .expect(409);
    expect(lines.body.code).toBe('CAMPAIGN_TERMS_LOCKED');

    const capacity = await request(app.getHttpServer())
      .put(`/api/v1/admin/campaigns/${id}`)
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ capacity: 50 })
      .expect(409);
    expect(capacity.body.code).toBe('CAPACITY_BELOW_COMMITTED');

    await request(app.getHttpServer())
      .put(`/api/v1/admin/campaigns/${id}`)
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ name: `${NAME_PREFIX}đổi tên` })
      .expect(200);

    const logs = await prisma.campaignStageLog.findMany({ where: { campaignId: id } });
    expect(logs.some((log) => log.note?.includes('Cập nhật thông tin lô'))).toBe(true);

    const notification = await prisma.notification.findFirst({
      where: { userId: participant.id, event: 'campaign.updated' },
    });
    expect(notification).not.toBeNull();
  });

  it('previews economics from submitted parameters without persisting', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/admin/campaigns/preview-economics')
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ ...baseCampaign, amount: 500_000, capacity: 4000 })
      .expect(200);
    expect(res.body.unit.expectedProfit).toBe(20_000);
    expect(res.body.amount.units).toBe(5);
    expect(res.body.analysis.totalRevenue).toBe(480_000_000);
    expect(res.body.disclaimer).toContain('DỰ KIẾN');

    const different = await request(app.getHttpServer())
      .post('/api/v1/admin/campaigns/preview-economics')
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ ...baseCampaign, retailPrice: 150_000, participantShareRate: 0.3 })
      .expect(200);
    expect(different.body.unit.expectedProfit).toBe(50_000);
    expect(different.body.unit.participantShare).toBe(13_500);

    const negative = await request(app.getHttpServer())
      .post('/api/v1/admin/campaigns/preview-economics')
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ ...baseCampaign, retailPrice: 99_000 })
      .expect(400);
    expect(negative.body.code).toBe('PROFIT_NEGATIVE');
  });

  it('rejects non-VND money rules and unknown products', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/campaigns')
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ ...baseCampaign, costPrice: 100_000.5 })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/admin/campaigns')
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ ...baseCampaign, cvcFeeRate: 0.12345 })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/admin/campaigns')
      .set('Authorization', `Bearer ${sales.accessToken}`)
      .send({ ...baseCampaign, lines: [{ productId: 'nonexistent', plannedQty: 1 }] })
      .expect(400);
  });

  it('forbids non-staff campaign administration', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/campaigns')
      .set('Authorization', `Bearer ${participant.accessToken}`)
      .send(baseCampaign)
      .expect(403);
  });

  describe('quote + join (P4.31)', () => {
    // Published lot that anyone verified can join.
    async function openCampaign(overrides: Record<string, unknown> = {}): Promise<string> {
      const { id } = await createCampaign(sales.accessToken, overrides);
      await request(app.getHttpServer())
        .post(`/api/v1/admin/campaigns/${id}/publish`)
        .set('Authorization', `Bearer ${sales.accessToken}`)
        .expect(200);
      return id;
    }

    async function committedUnitsOf(campaignId: string): Promise<number> {
      const sum = await prisma.participation.aggregate({
        where: { campaignId, status: { not: 'CANCELLED' } },
        _sum: { unitsBought: true },
      });
      return sum._sum.unitsBought ?? 0;
    }

    it('turns money into whole units plus the remainder', async () => {
      const id = await openCampaign();
      const res = await quoteLot(id, '1.250.000').expect(200);
      expect(res.body).toMatchObject({
        unitPrice: 100_000,
        requestedUnits: 12,
        units: 12,
        amountPayable: 1_200_000,
        leftover: 50_000,
        remaining: 4000,
        canJoin: true,
      });

      const below = await quoteLot(id, 99_000).expect(400);
      expect(below.body.code).toBe('AMOUNT_BELOW_ONE_UNIT');

      const garbage = await quoteLot(id, '1,000').expect(400);
      expect(['BAD_REQUEST', 'VALIDATION_ERROR']).toContain(garbage.body.code);

      const draft = await createCampaign(sales.accessToken);
      await quoteLot(draft.id, 200_000).expect(404);
    });

    it('requires an idempotency key and an approved KYC', async () => {
      const id = await openCampaign();

      const noKey = await request(app.getHttpServer())
        .post(`/api/v1/campaigns/${id}/participations`)
        .set('Authorization', `Bearer ${participant.accessToken}`)
        .send({ amount: 200_000 })
        .expect(400);
      expect(noKey.body.code).toBe('MISSING_IDEMPOTENCY_KEY');
      expect(await prisma.participation.count({ where: { campaignId: id } })).toBe(0);

      const noKyc = await joinLot(participant.accessToken, id, 200_000, 'kyc-blocked');
      expect(noKyc.status).toBe(403);
      expect(noKyc.body.code).toBe('KYC_REQUIRED');

      const anonymous = await request(app.getHttpServer())
        .post(`/api/v1/campaigns/${id}/participations`)
        .set('Idempotency-Key', 'anon')
        .send({ amount: 200_000 })
        .expect(401);
      expect(anonymous.status).toBe(401);
    });

    it('reserves whole units, replays the key and blocks a second join', async () => {
      const id = await openCampaign();
      const buyer = await createVerifiedUser();

      const first = await joinLot(buyer.accessToken, id, '1.250.000', `join-${id}`).expect(201);
      expect(first.body).toMatchObject({
        units: 12,
        amountPayable: 1_200_000,
        leftover: 50_000,
        status: 'PENDING_SIGN',
        remainingAfter: 3988,
        registrationClosed: false,
      });

      const row = await prisma.participation.findUnique({
        where: { campaignId_userId: { campaignId: id, userId: buyer.id } },
      });
      expect(row?.unitsBought).toBe(12);
      expect(row?.status).toBe('PENDING_SIGN');

      const replay = await joinLot(buyer.accessToken, id, '1.250.000', `join-${id}`).expect(201);
      expect(replay.body.participationId).toBe(first.body.participationId);
      expect(await prisma.participation.count({ where: { campaignId: id } })).toBe(1);

      // Same key with other money is refused, not run.
      const mixed = await joinLot(buyer.accessToken, id, 300_000, `join-${id}`).expect(422);
      expect(mixed.body.code).toBe('UNPROCESSABLE_ENTITY');
      expect(await prisma.participation.count({ where: { campaignId: id } })).toBe(1);

      const again = await joinLot(buyer.accessToken, id, 300_000, `other-${id}`).expect(409);
      expect(again.body.code).toBe('ALREADY_JOINED');
      expect(await committedUnitsOf(id)).toBe(12);

      const logs = await prisma.campaignStageLog.findMany({ where: { campaignId: id } });
      expect(logs.some((log) => log.note?.includes('Tham gia lô: 12 đơn vị'))).toBe(true);
      const note = await prisma.notification.findFirst({
        where: { userId: buyer.id, event: 'participation.created' },
      });
      expect(note).not.toBeNull();

      const small = await joinLot((await createVerifiedUser()).accessToken, id, 50_000, 'small');
      expect(small.status).toBe(400);
      expect(small.body.code).toBe('AMOUNT_BELOW_ONE_UNIT');
    });

    it('lets only one of two buyers take the last units and closes registration', async () => {
      const id = await openCampaign({ capacity: 10 });
      const a = await createVerifiedUser();
      const b = await createVerifiedUser();

      const [ra, rb] = await Promise.all([
        joinLot(a.accessToken, id, 1_000_000, `race-a-${id}`),
        joinLot(b.accessToken, id, 1_000_000, `race-b-${id}`),
      ]);
      const statuses = [ra.status, rb.status].sort();
      expect(statuses).toEqual([201, 409]);
      const loser = ra.status === 409 ? ra : rb;
      expect(loser.body.code).toBe('CAPACITY_EXCEEDED');
      expect(loser.body.message).toContain('kín sức chứa');

      expect(await committedUnitsOf(id)).toBe(10);
      const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id } });
      expect(campaign.status).toBe('CLOSED');

      const late = await joinLot((await createVerifiedUser()).accessToken, id, 200_000, 'late');
      expect(late.status).toBe(409);
      expect(late.body.code).toBe('CAPACITY_EXCEEDED');

      const list = await request(app.getHttpServer())
        .get('/api/v1/campaigns?status=FULL&sort=created_desc')
        .expect(200);
      const item = list.body.items.find((row: { id: string }) => row.id === id);
      expect(item).toMatchObject({ status: 'CLOSED', remaining: 0, registrationOpen: false });

      const winner = ra.status === 201 ? a : b;
      const closed = await prisma.notification.findFirst({
        where: { userId: winner.id, event: 'campaign.registration_closed' },
      });
      expect(closed).not.toBeNull();
    });

    it('closes registration after the deadline', async () => {
      const id = await openCampaign({ deadline: '2026-01-01T00:00:00.000Z' });
      const buyer = await createVerifiedUser();
      const res = await joinLot(buyer.accessToken, id, 200_000, `past-${id}`);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('REGISTRATION_CLOSED');
    });

    it('clamps to the configured per-person allowance', async () => {
      const id = await openCampaign();
      const buyer = await createVerifiedUser();
      await prisma.systemSetting.upsert({
        where: { key: 'campaigns.maxUnitsPerParticipant' },
        create: { key: 'campaigns.maxUnitsPerParticipant', value: 3 },
        update: { value: 3 },
      });
      await redis.del('setting:campaigns.maxUnitsPerParticipant');

      const capped = await joinLot(buyer.accessToken, id, 10_000_000, `cap-${id}`).expect(201);
      expect(capped.body).toMatchObject({ units: 3, amountPayable: 300_000, leftover: 9_700_000 });

      // A minimum above what the money buys is refused.
      await prisma.systemSetting.upsert({
        where: { key: 'campaigns.minUnitsPerParticipant' },
        create: { key: 'campaigns.minUnitsPerParticipant', value: 5 },
        update: { value: 5 },
      });
      await redis.del('setting:campaigns.minUnitsPerParticipant');

      const tooSmall = await joinLot((await createVerifiedUser()).accessToken, id, 300_000, 'min');
      expect(tooSmall.status).toBe(400);
      expect(tooSmall.body.code).toBe('UNITS_BELOW_MIN');

      await prisma.systemSetting.deleteMany({
        where: {
          key: { in: ['campaigns.minUnitsPerParticipant', 'campaigns.maxUnitsPerParticipant'] },
        },
      });
      await redis.del('setting:campaigns.maxUnitsPerParticipant');
      await redis.del('setting:campaigns.minUnitsPerParticipant');
    });
  });
});
