import { randomUUID } from 'node:crypto';

import { orderStageIndex, type OrderStatusCode } from '@cvc/shared';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';

// P4.46/P4.47 integration — exact discrepancy arithmetic, approval through the
// existing adjustment flow, access-controlled photos, category checklists,
// failed-QC failure decisions and the order/campaign QC gates.
// RUN_DB_TESTS=1.
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = 'p4d-inspect-test-';
const SKU_PREFIX = 'CVC-P4D-QC-';
const NAME_PREFIX = 'P4D QC ';
const STORE_PREFIX = 'P4D-QC-';
const ORDER_PREFIX = 'P4D-QC-';

let app: INestApplication;
let prisma: PrismaService;
let tokens: TokenService;

interface TestUser {
  id: string;
  accessToken: string;
}

let inspector: TestUser;
let otherInspector: TestUser;
let admin: TestUser;
let buyer: TestUser;
let supplierUser: TestUser;
let supplierId: string;
let categoryId: string;
let productId: string;
let storeId: string;
let lotId: string;
let photoFileId: string;
let qcFileId: string;
let templateId: string;
let orderId: string;
let campaignId: string;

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

async function createFile(ownerId: string, mime: string): Promise<string> {
  const file = await prisma.fileObject.create({
    data: {
      ownerType: 'user',
      ownerId,
      bucket: 'cvc-private',
      s3Key: `p4d-qc/${randomUUID()}`,
      purpose: 'inspection',
      declaredMime: mime,
      detectedMime: mime,
      sizeBytes: 1024,
      status: 'READY',
      scanStatus: 'CLEAN',
    },
    select: { id: true },
  });
  return file.id;
}

describeDb('Field inspection + lot QC (P4.46/P4.47)', () => {
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);

    inspector = await createUser(['inspector']);
    otherInspector = await createUser(['inspector']);
    admin = await createUser(['admin', 'admin_ops']);
    buyer = await createUser(['buyer']);
    supplierUser = await createUser(['supplier']);

    const supplier = await prisma.supplier.create({
      data: { name: `${NAME_PREFIX}Supplier ${RUN}`, status: 'ACTIVE' },
    });
    supplierId = supplier.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true },
    });

    const category = await prisma.category.create({
      data: { name: `${NAME_PREFIX}Category ${RUN}`, slug: `p4d-qc-${RUN}-${Date.now()}` },
    });
    categoryId = category.id;

    const product = await prisma.product.create({
      data: {
        categoryId,
        sku: `${SKU_PREFIX}${RUN.slice(-4)}`,
        name: `${NAME_PREFIX}Product ${RUN}`,
      },
    });
    productId = product.id;

    storeId = (
      await prisma.store.create({
        data: {
          ownerId: buyer.id,
          name: `${NAME_PREFIX}Store ${RUN}`,
          code: `${STORE_PREFIX}${RUN}`,
          isActive: true,
        },
      })
    ).id;

    const campaign = await prisma.campaign.create({
      data: {
        name: `${NAME_PREFIX}Campaign ${RUN}`,
        capacity: 50,
        stage: 'QC',
        status: 'ACTIVE',
        deadline: new Date('2027-12-31T00:00:00.000Z'),
        createdById: admin.id,
        supplierId,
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

    const lot = await prisma.inventoryLot.create({
      data: {
        productId,
        campaignId,
        lotNo: `LOT-${RUN}`,
      },
    });
    lotId = lot.id;
    await prisma.inventoryBalance.create({
      data: { lotId, storeId, quantity: 100 },
    });
    await prisma.inventoryMovement.create({
      data: {
        lotId,
        storeId,
        type: 'RECEIVE',
        quantity: 100,
        referenceType: 'seed',
        referenceId: lotId,
        note: 'Seed P4.46 stock',
        createdById: admin.id,
      },
    });

    orderId = (
      await prisma.order.create({
        data: {
          orderNo: `${ORDER_PREFIX}${RUN}-${Date.now().toString(36)}`,
          buyerId: buyer.id,
          supplierId,
          status: 'QC',
          stageIndex: orderStageIndex('QC' as OrderStatusCode),
          totalAmount: 2_000_000,
          depositAmount: 1_000_000,
          currency: 'VND',
        },
      })
    ).id;

    photoFileId = await createFile(inspector.id, 'image/jpeg');
    qcFileId = await createFile(inspector.id, 'image/jpeg');
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  async function cleanup(): Promise<void> {
    await prisma.qcReport.deleteMany({
      where: { checkedById: { in: [inspector.id, otherInspector.id] } },
    });
    await prisma.inspection.deleteMany({
      where: { inspectedById: { in: [inspector.id, otherInspector.id] } },
    });
    await prisma.inventoryAdjustment.deleteMany({ where: { storeId } });
    await prisma.inventoryMovement.deleteMany({ where: { lotId } });
    await prisma.inventoryBalance.deleteMany({ where: { lotId } });
    await prisma.inventoryLot.deleteMany({ where: { id: lotId } });
    await prisma.order.deleteMany({ where: { id: orderId } });
    await prisma.campaign.deleteMany({ where: { id: campaignId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.qcChecklistTemplate.deleteMany({ where: { name: { startsWith: NAME_PREFIX } } });
    await prisma.fileObject.deleteMany({ where: { id: { in: [photoFileId, qcFileId] } } });
    await prisma.supplier.deleteMany({ where: { id: supplierId } });
    await prisma.user.deleteMany({ where: { email: { startsWith: EMAIL_PREFIX } } });
  }

  it('P4.46 — counts keep exact arithmetic and a large gap opens an approved adjustment', async () => {
    const visit = await api()
      .post('/api/v1/inspector/visits')
      .set(auth(inspector))
      .send({ storeId, note: 'Kiểm tra tháng 12' })
      .expect(201);
    const visitId = visit.body.id as string;
    expect(visit.body.status).toBe('PENDING');
    expect(visit.body.totals).toMatchObject({ system: 0, counted: 0, difference: 0 });

    const small = await api()
      .post(`/api/v1/inspector/visits/${visitId}/counts`)
      .set(auth(inspector))
      .send({ counts: [{ lotId, countedQuantity: 99, note: 'Lệch 1 do bán lẻ' }] })
      .expect(200);
    expect(small.body.totals).toMatchObject({
      system: 100,
      counted: 99,
      difference: -1,
      absoluteDifference: 1,
      warningItems: 0,
      requiresInvestigation: false,
    });
    expect(small.body.counts[0]).toMatchObject({
      lotId,
      systemQuantity: 100,
      countedQuantity: 99,
      difference: -1,
    });
    expect(small.body.status).toBe('DISCREPANCY');
    expect(small.body.adjustment).toBeNull();

    const large = await api()
      .post(`/api/v1/inspector/visits/${visitId}/counts`)
      .set(auth(inspector))
      .send({ counts: [{ lotId, countedQuantity: 70, note: 'Thiếu hàng' }] })
      .expect(200);
    expect(large.body.totals).toMatchObject({
      system: 100,
      counted: 70,
      difference: -30,
      absoluteDifference: 30,
      warningItems: 1,
      requiresInvestigation: true,
    });
    expect(large.body.status).toBe('INVESTIGATION');
    expect(large.body.adjustment).toMatchObject({ quantity: -30, status: 'PENDING' });

    const reports = await api()
      .get('/api/v1/admin/inspection-reports?requiresInvestigation=true')
      .set(auth(admin))
      .expect(200);
    expect(reports.body.total).toBeGreaterThan(0);
    const report = reports.body.items.find((item: { id: string }) => item.id === visitId);
    expect(report.totals).toMatchObject({ difference: -30, absoluteDifference: 30 });

    const adjustmentId = large.body.adjustment.id as string;
    await api()
      .post(`/api/v1/admin/inventory/adjustments/${adjustmentId}/approve`)
      .set(auth(admin))
      .set(idempotency())
      .send({ note: 'Duyệt sau kiểm tra thực địa' })
      .expect(200);

    const balance = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { lotId_storeId: { lotId, storeId } },
    });
    expect(balance.quantity).toBe(70);
    const movementTotal = await prisma.inventoryMovement.aggregate({
      where: { lotId, storeId },
      _sum: { quantity: true },
    });
    expect(movementTotal._sum.quantity).toBe(70);

    const detail = await api()
      .get(`/api/v1/inspector/visits/${visitId}`)
      .set(auth(inspector))
      .expect(200);
    expect(detail.body.adjustment).toMatchObject({ id: adjustmentId, status: 'APPROVED' });
  });

  it('P4.46 — photos are attached and downloaded only through scoped access', async () => {
    const visit = await api()
      .post('/api/v1/inspector/visits')
      .set(auth(inspector))
      .send({ storeId, note: 'Chụp ảnh kiểm tra' })
      .expect(201);
    const visitId = visit.body.id as string;

    const photo = await api()
      .post(`/api/v1/inspector/visits/${visitId}/photos`)
      .set(auth(inspector))
      .send({ fileObjectId: photoFileId, caption: 'Kệ hàng' })
      .expect(201);
    const photoId = photo.body.id as string;
    expect(photo.body.downloadUrl).toBe(`/inspector/visits/${visitId}/photos/${photoId}/download`);

    const download = await api()
      .get(`/api/v1/inspector/visits/${visitId}/photos/${photoId}/download`)
      .set(auth(inspector))
      .expect(200);
    expect(download.body.url).toContain('X-Amz-');

    await api()
      .get(`/api/v1/inspector/visits/${visitId}/photos/${photoId}/download`)
      .set(auth(admin))
      .expect(200);

    await api()
      .get(`/api/v1/inspector/visits/${visitId}/photos/${photoId}/download`)
      .set(auth(otherInspector))
      .expect(404);

    await api()
      .post(`/api/v1/inspector/visits/${visitId}/photos`)
      .set(auth(otherInspector))
      .send({ fileObjectId: photoFileId })
      .expect(403);
  });

  it('P4.47 — category checklist, failure decision and the order QC gate', async () => {
    const checklist = await api()
      .post('/api/v1/admin/qc-checklists')
      .set(auth(admin))
      .send({
        name: `${NAME_PREFIX}Checklist ${RUN}`,
        categoryId,
        items: [
          { key: 'appearance', label: 'Ngoại quan', required: true },
          { key: 'packaging', label: 'Bao bì', required: true },
        ],
      })
      .expect(201);
    templateId = checklist.body.id as string;
    expect(checklist.body.items).toHaveLength(2);

    const templates = await api()
      .get(`/api/v1/inspector/qc-reports/checklists?categoryId=${categoryId}`)
      .set(auth(inspector))
      .expect(200);
    expect(templates.body.some((row: { id: string }) => row.id === templateId)).toBe(true);

    const failed = await api()
      .post('/api/v1/inspector/qc-reports')
      .set(auth(inspector))
      .send({
        orderId,
        templateId,
        passed: false,
        items: [
          { key: 'appearance', passed: false, note: 'Trầy xước' },
          { key: 'packaging', passed: true },
        ],
        defects: [{ code: 'SCRATCH', description: 'Trầy xước mặt hàng', severity: 'HIGH' }],
        media: [{ fileObjectId: qcFileId, kind: 'PHOTO' }],
        note: 'Không đạt ngoại quan',
      })
      .expect(201);
    const failedId = failed.body.id as string;
    expect(failed.body.passed).toBe(false);
    expect(failed.body.media).toHaveLength(1);

    const blocked = await api()
      .post(`/api/v1/orders/${orderId}/transition`)
      .set(auth(admin))
      .send({ to: 'FINAL_PAYMENT' })
      .expect(409);
    expect(blocked.body.code).toBe('QC_NOT_PASSED');

    const decided = await api()
      .post(`/api/v1/admin/qc-reports/${failedId}/decision`)
      .set(auth(admin))
      .send({
        decision: 'REMEDY',
        note: 'Yêu cầu nhà cung cấp khắc phục trong 7 ngày',
        remedyDueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      })
      .expect(200);
    expect(decided.body.decision).toMatchObject({ kind: 'REMEDY' });

    await api()
      .get(`/api/v1/inspector/qc-reports/${failedId}/media/${failed.body.media[0].id}/download`)
      .set(auth(inspector))
      .expect(200);

    const passed = await api()
      .post('/api/v1/inspector/qc-reports')
      .set(auth(inspector))
      .send({
        orderId,
        templateId,
        passed: true,
        items: [
          { key: 'appearance', passed: true },
          { key: 'packaging', passed: true },
        ],
      })
      .expect(201);
    expect(passed.body.passed).toBe(true);

    await api()
      .post(`/api/v1/orders/${orderId}/transition`)
      .set(auth(admin))
      .send({ to: 'FINAL_PAYMENT' })
      .expect(200);
  });

  it('P4.47 — a failed lot QC blocks campaign QC -> SHIPPING until retest passes', async () => {
    const failed = await api()
      .post('/api/v1/inspector/qc-reports')
      .set(auth(inspector))
      .send({
        campaignId,
        lotId,
        templateId,
        passed: false,
        items: [
          { key: 'appearance', passed: true },
          { key: 'packaging', passed: false, note: 'Móp thùng' },
        ],
        defects: [{ description: 'Thùng móp', severity: 'MEDIUM' }],
      })
      .expect(201);
    expect(failed.body.campaignId).toBe(campaignId);

    const blocked = await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(inspector))
      .send({ to: 'SHIPPING', note: 'QC lỗi' })
      .expect(409);
    expect(blocked.body.code).toBe('QC_NOT_PASSED');

    await api()
      .post('/api/v1/inspector/qc-reports')
      .set(auth(inspector))
      .send({
        campaignId,
        lotId,
        templateId,
        passed: true,
        items: [
          { key: 'appearance', passed: true },
          { key: 'packaging', passed: true },
        ],
      })
      .expect(201);

    const advanced = await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(inspector))
      .send({ to: 'SHIPPING', note: 'QC đạt sau khắc phục' })
      .expect(200);
    expect(advanced.body.stage).toBe('SHIPPING');
  });
});
