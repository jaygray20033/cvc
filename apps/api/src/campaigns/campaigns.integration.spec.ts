import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P4.29/P4.30 integration — campaigns: draft invisibility, publish, price
// lock after joins, stage log + notification on post-join edits, economics
// preview per campaign parameters (D4). RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const EMAIL_PREFIX = 'p4c-test-';
const SKU_PREFIX = 'CVC-P4C-';
const NAME_PREFIX = 'P4C Test Campaign ';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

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

async function cleanup(): Promise<void> {
  const campaigns = await prisma.campaign.findMany({
    where: { name: { startsWith: NAME_PREFIX } },
    select: { id: true },
  });
  const ids = campaigns.map((row) => row.id);
  await prisma.participation.deleteMany({ where: { campaignId: { in: ids } } });
  await prisma.campaign.deleteMany({ where: { id: { in: ids } } });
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
});
