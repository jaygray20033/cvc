import { randomBytes, randomUUID } from 'node:crypto';

import { orderStageIndex } from '@cvc/shared';
import { ConflictException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ContractType, MovementType, Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../../app.module';
import { TokenService } from '../../auth/token.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { RetailInventoryOpsService } from '../../retail/retail-inventory-ops.service';
import { DISCREPANCY_LOCATION, TRANSIT_LOCATION } from '../../retail/retail-stock';
import { searchNormalize } from '../../search/search-text';
import type { AccessPayload } from '../decorators/current-user.decorator';
import { ConservationService } from '../ledger/conservation.service';
import { LedgerService } from '../ledger/ledger.service';

/**
 * Phase 8 — T1 & T2 Demo Parity Gaps Integration Suite.
 *
 * Covers every previously partial or unported demo scenario against real MySQL,
 * Redis, and NestJS HTTP / service pipelines:
 *  - tests.mjs #1: Seeded baseline invariants (30 products, 18 suppliers, 20 stores, 3 campaigns + conservation)
 *  - tests.mjs #6: Store -> central warehouse (`''`) recall once without double-crediting
 *  - tests.mjs #7: POS external reference rejects duplicate, negative, and fractional quantities
 *  - tests.mjs #8: FundingService `orderId` + `ownCapital` requires agreed price & caps at order value
 *  - tests.mjs #9: Forecast subtracts central + store + incoming stock; zero sales never divides by zero
 *  - buyer-tests.mjs #17 & #18: Deal Room `customSpecs` trim, atomic reject, preserve/clear, frozen Contract snapshot
 *  - payment-cases-tests.mjs #21 & #24: Net supplier payout ceiling after partial refund & 0 ceiling on 100% missing
 *  - participant-tests.mjs #34 & #39: Multi-participant FIFO attribution across POS/transfer/recall & self-pickup isolation
 *  - sourcing-tests.mjs #42: Searching/filtering diapers (`Mẹ & bé` / `"tã em bé"`) never leaks sponsored electronics stores
 */
const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

jest.setTimeout(180_000);

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = `t1gap-${RUN.toLowerCase()}-`;
const SKU_PREFIX = `T1G-${RUN}-`;
const ORDER_PREFIX = `T1G-ORD-${RUN}-`;
const REQ_PREFIX = `T1G-RFQ-${RUN}-`;
const STORE_PREFIX = `T1G-ST-${RUN}-`;
const CAMP_PREFIX = `T1G Camp ${RUN} `;
const SUP_PREFIX = `T1G Sup ${RUN} `;
const FILE_PREFIX = `t1gap/${RUN}/`;
const TPL_PREFIX = `T1G Template ${RUN} `;

interface TestUser {
  id: string;
  email: string;
  role: string;
  accessToken: string;
  actor: AccessPayload;
}

describeDb('T1/T2 — Demo Parity Gaps Integration Suite', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  let redis: RedisService;
  let ledger: LedgerService;
  let conservation: ConservationService;
  let inventoryOps: RetailInventoryOpsService;

  let buyer: TestUser;
  let supplierUser: TestUser;
  let retailer: TestUser;
  let retailer2: TestUser;
  let sales: TestUser;
  let inspector: TestUser;
  let adminOps: TestUser;
  let adminFinance: TestUser;
  let supplierId: string;
  let supplierBankId: string;
  let receivingAccountId: string;
  let babyCategoryId: string;
  let babyCategorySlug: string;
  let techCategoryId: string;

  const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.accessToken}` });
  const api = () => request(app.getHttpServer());
  const idem = () => ({ 'Idempotency-Key': randomUUID() });

  async function createUser(roles: string[], withKyc = true): Promise<TestUser> {
    const email = `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: 'x',
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        profile: {
          create: {
            displayName: `User ${roles[0]} ${RUN}`,
            orgType: 'PERSONAL',
          },
        },
        wallet: {
          create: {
            currency: 'VND',
            balance: 0,
            heldBalance: 0,
          },
        },
      },
    });
    await prisma.userRole.createMany({
      data: roles.map((role) => ({ userId: user.id, role })),
    });
    if (withKyc) {
      await prisma.kycSubmission.create({
        data: { userId: user.id, status: 'APPROVED' },
      });
    }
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
    const actor: AccessPayload = {
      sub: user.id,
      email,
      sid: sessionId,
      role: roles[0],
    };
    return {
      id: user.id,
      email,
      role: roles[0],
      accessToken: tokens.accessToken(actor),
      actor,
    };
  }

  async function makeFile(
    ownerId: string,
    purpose = 'claim_evidence',
    mime = 'image/png',
  ): Promise<string> {
    const file = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId,
        bucket: 'cvc-private',
        s3Key: `${FILE_PREFIX}${randomUUID()}`,
        purpose,
        declaredMime: mime,
        detectedMime: mime,
        sizeBytes: 128,
        status: 'READY',
        scanStatus: 'CLEAN',
        sha256: randomBytes(32).toString('hex'),
      },
    });
    return file.id;
  }

  async function withUnlock<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET @cvc_ledger_unlocked = 1`;
      const out = await fn(tx);
      await tx.$executeRaw`SET @cvc_ledger_unlocked = NULL`;
      return out;
    });
  }

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { startsWith: EMAIL_PREFIX } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);

    const orders = await prisma.order.findMany({
      where: { orderNo: { startsWith: ORDER_PREFIX } },
      select: { id: true },
    });
    const orderIds = orders.map((o) => o.id);

    const campaigns = await prisma.campaign.findMany({
      where: { name: { startsWith: CAMP_PREFIX } },
      select: { id: true },
    });
    const campaignIds = campaigns.map((c) => c.id);

    const slots = await prisma.participation.findMany({
      where: { campaignId: { in: campaignIds } },
      select: { id: true },
    });
    const slotIds = slots.map((s) => s.id);

    const products = await prisma.product.findMany({
      where: { sku: { startsWith: SKU_PREFIX } },
      select: { id: true },
    });
    const productIds = products.map((p) => p.id);

    const stores = await prisma.store.findMany({
      where: { code: { startsWith: STORE_PREFIX } },
      select: { id: true },
    });
    const storeIds = stores.map((s) => s.id);

    const lots = await prisma.inventoryLot.findMany({
      where: { OR: [{ productId: { in: productIds } }, { campaignId: { in: campaignIds } }] },
      select: { id: true },
    });
    const lotIds = lots.map((l) => l.id);

    const refunds = await prisma.refund.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true },
    });
    const refundIds = refunds.map((r) => r.id);

    const payments = await prisma.payment.findMany({
      where: {
        OR: [
          { purposeType: 'order', purposeId: { in: orderIds } },
          { purposeType: 'participation', purposeId: { in: slotIds } },
        ],
      },
      select: { id: true },
    });
    const paymentIds = payments.map((p) => p.id);

    const payouts = await prisma.payout.findMany({
      where: { purposeId: { in: [...orderIds, ...slotIds] } },
      select: { id: true },
    });
    const payoutIds = payouts.map((p) => p.id);

    const ledgerTxs = await prisma.ledgerTransaction.findMany({
      where: {
        OR: [
          { refType: 'refund', refId: { in: refundIds } },
          { refType: { in: ['payment', 'participation_payment'] }, refId: { in: paymentIds } },
          { refType: 'payout', refId: { in: payoutIds } },
          { refType: 'test_deposit', refId: { in: orderIds } },
        ],
      },
      select: { id: true },
    });
    const txIds = ledgerTxs.map((t) => t.id);

    if (txIds.length > 0 || payoutIds.length > 0 || paymentIds.length > 0 || refundIds.length > 0) {
      await withUnlock(async (tx) => {
        if (txIds.length > 0) {
          await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: txIds } } });
          await tx.ledgerTransaction.deleteMany({ where: { id: { in: txIds } } });
        }
        if (payoutIds.length > 0) {
          await tx.payoutProof.deleteMany({ where: { payoutId: { in: payoutIds } } });
        }
        if (paymentIds.length > 0) {
          await tx.paymentProofFile.deleteMany({ where: { paymentId: { in: paymentIds } } });
          await tx.paymentProof.deleteMany({ where: { paymentId: { in: paymentIds } } });
        }
        if (refundIds.length > 0) {
          await tx.refund.deleteMany({ where: { id: { in: refundIds } } });
        }
      });
    }

    await prisma.payout.deleteMany({ where: { id: { in: payoutIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.fundingApplication.deleteMany({ where: { userId: { in: userIds } } });

    const contracts = await prisma.contract.findMany({
      where: {
        OR: [
          { ownerType: 'sourcing_order', ownerId: { in: orderIds } },
          { ownerType: 'participation', ownerId: { in: slotIds } },
        ],
      },
      select: { id: true },
    });
    await prisma.contract.deleteMany({ where: { id: { in: contracts.map((c) => c.id) } } });
    await prisma.contractTemplate.deleteMany({ where: { title: { startsWith: TPL_PREFIX } } });

    const rooms = await prisma.dealRoom.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true },
    });
    await prisma.dealRoom.deleteMany({ where: { id: { in: rooms.map((r) => r.id) } } });
    await prisma.orderCustomerInfo.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.sourcingRequest.deleteMany({ where: { requestNo: { startsWith: REQ_PREFIX } } });

    await prisma.saleLine.deleteMany({
      where: { OR: [{ productId: { in: productIds } }, { sale: { storeId: { in: storeIds } } }] },
    });
    await prisma.sale.deleteMany({
      where: { OR: [{ storeId: { in: storeIds } }, { campaignId: { in: campaignIds } }] },
    });
    await prisma.transfer.deleteMany({
      where: { OR: [{ fromStoreId: { in: storeIds } }, { toStoreId: { in: storeIds } }] },
    });
    await prisma.resaleListing.deleteMany({
      where: { OR: [{ campaignId: { in: campaignIds } }, { storeId: { in: storeIds } }] },
    });
    const allocs = await prisma.allocation.findMany({
      where: {
        OR: [
          { campaignId: { in: campaignIds } },
          { storeId: { in: storeIds } },
          { participationId: { in: slotIds } },
        ],
      },
      select: { id: true },
    });
    await prisma.allocationLine.deleteMany({
      where: { allocationId: { in: allocs.map((a) => a.id) } },
    });
    await prisma.allocation.deleteMany({ where: { id: { in: allocs.map((a) => a.id) } } });
    await prisma.participationLine.deleteMany({ where: { participationId: { in: slotIds } } });
    await prisma.campaignStageFile.deleteMany({
      where: { stageLog: { campaignId: { in: campaignIds } } },
    });
    await prisma.participation.deleteMany({ where: { id: { in: slotIds } } });
    await prisma.campaignStageLog.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.qcReport.deleteMany({ where: { campaignId: { in: campaignIds } } });
    await prisma.inventoryMovement.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryBalance.deleteMany({ where: { lotId: { in: lotIds } } });
    await prisma.inventoryLot.deleteMany({ where: { id: { in: lotIds } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });

    const sups = await prisma.supplier.findMany({
      where: { name: { startsWith: SUP_PREFIX } },
      select: { id: true },
    });
    const supIds = sups.map((s) => s.id);
    const supStores = await prisma.supplierStore.findMany({
      where: { supplierId: { in: supIds } },
      select: { id: true },
    });
    await prisma.searchDocument.deleteMany({
      where: {
        OR: [
          { entityType: 'product', entityId: { in: productIds } },
          { entityType: 'store', entityId: { in: supStores.map((s) => s.id) } },
        ],
      },
    });
    await prisma.supplierProduct.deleteMany({
      where: { OR: [{ supplierId: { in: supIds } }, { productId: { in: productIds } }] },
    });
    await prisma.supplierStore.deleteMany({ where: { supplierId: { in: supIds } } });
    await prisma.supplierAccount.deleteMany({ where: { supplierId: { in: supIds } } });
    await prisma.supplier.deleteMany({ where: { id: { in: supIds } } });
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.category.deleteMany({
      where: { slug: { startsWith: `t1g-cat-${RUN.toLowerCase()}` } },
    });

    await prisma.receivingAccount.deleteMany({
      where: { accountNoHash: { startsWith: `t1g-recv-${RUN}` } },
    });
    await prisma.bankAccount.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.withdrawal.deleteMany({ where: { wallet: { userId: { in: userIds } } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.ledgerAccount.deleteMany({
      where: {
        code: { in: userIds.map((uid) => `CUS-${uid}`) },
        entries: { none: {} },
      },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await conservation.run({ source: `t1-cleanup-${RUN}` });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    redis = app.get(RedisService);
    ledger = app.get(LedgerService);
    conservation = app.get(ConservationService);
    inventoryOps = app.get(RetailInventoryOpsService);
    await conservation.run({ source: `t1-init-${RUN}` });

    buyer = await createUser(['buyer']);
    supplierUser = await createUser(['supplier']);
    retailer = await createUser(['retailer']);
    retailer2 = await createUser(['retailer']);
    sales = await createUser(['sales']);
    inspector = await createUser(['inspector']);
    adminOps = await createUser(['admin', 'admin_ops']);
    adminFinance = await createUser(['admin', 'admin_finance']);

    const sup = await prisma.supplier.create({
      data: {
        name: `${SUP_PREFIX}Main`,
        contactName: `${SUP_PREFIX}Main`,
        status: 'ACTIVE',
      },
    });
    supplierId = sup.id;
    await prisma.supplierAccount.create({
      data: { userId: supplierUser.id, supplierId, isPrimary: true, status: 'ACTIVE' },
    });

    const supBank = await prisma.bankAccount.create({
      data: {
        userId: supplierUser.id,
        bankName: 'VietinBank',
        holderName: sup.name,
        accountNoEnc: 'enc',
        accountNoLast4: '8899',
        accountNoHash: `t1g-supbank-${RUN}-${randomUUID()}`,
        isDefault: true,
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
      },
    });
    supplierBankId = supBank.id;

    await prisma.bankAccount.create({
      data: {
        userId: buyer.id,
        bankName: 'Techcombank',
        holderName: `User buyer ${RUN}`,
        accountNoEnc: 'enc',
        accountNoLast4: '1122',
        accountNoHash: `t1g-buyerbank-${RUN}-${randomUUID()}`,
        isDefault: true,
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
      },
    });

    const recv = await prisma.receivingAccount.create({
      data: {
        bankName: 'Vietcombank',
        holderName: 'CVC T1G',
        accountNoEnc: 'enc',
        accountNoLast4: '9999',
        accountNoHash: `t1g-recv-${RUN}-${randomUUID()}`,
        isDefault: true,
        isActive: true,
      },
    });
    receivingAccountId = recv.id;

    babyCategorySlug = `t1g-cat-${RUN.toLowerCase()}-me-va-be`;
    const babyCat = await prisma.category.create({
      data: { name: `Mẹ & bé ${RUN}`, slug: babyCategorySlug },
    });
    babyCategoryId = babyCat.id;

    const techCat = await prisma.category.create({
      data: { name: `Điện tử ${RUN}`, slug: `t1g-cat-${RUN.toLowerCase()}-dien-tu` },
    });
    techCategoryId = techCat.id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  // ---------------------------------------------------------------------------
  // 1. tests.mjs #1 — Seeded baseline invariants + conservation
  // ---------------------------------------------------------------------------
  it('tests.mjs #1: verifies seeded baseline (30 products CVC-001..030, 18 suppliers, 20 stores ST01..20, 3 campaigns) & money conservation', async () => {
    const seededSkus = Array.from(
      { length: 30 },
      (_, idx) => `CVC-${String(idx + 1).padStart(3, '0')}`,
    );
    const seededStoreCodes = Array.from(
      { length: 20 },
      (_, idx) => `ST${String(idx + 1).padStart(2, '0')}`,
    );
    const seededSuppliers = [
      'Hải Châu Textile',
      'Shenzhen Vision Tech',
      'Phúc Kiến Baby Care',
      'Ningbo Homeware',
      'Zhejiang Daily Goods',
      'Dongguan Audio',
      'Quảng Châu Apparel',
      'Jinjiang Footwear',
      'Shantou Creative Toys',
      'Yiwu Packaging',
      'Guangzhou Beauty',
      'Quanzhou Family Care',
      'Foshan Lighting',
      'Suzhou Fabrics',
      'Wenzhou Footwear',
      'Yongkang Kitchen',
      'Chenghai Play',
      'Hangzhou Paper',
    ];
    const seededCampaignNames = [
      'Container tã em bé AirSoft size M/L/XL',
      'Container bộ hộp thực phẩm 5 món',
      'Container bình giữ nhiệt 600 ml',
    ];

    const [prodCount, supCount, storeCount, campCount, trial, check] = await Promise.all([
      prisma.product.count({ where: { sku: { in: seededSkus }, deletedAt: null } }),
      prisma.supplier.count({ where: { name: { in: seededSuppliers }, deletedAt: null } }),
      prisma.store.count({ where: { code: { in: seededStoreCodes }, deletedAt: null } }),
      prisma.campaign.count({ where: { name: { in: seededCampaignNames }, deletedAt: null } }),
      ledger.trialBalance(),
      conservation.run({ source: `t1-baseline-${RUN}` }),
    ]);

    expect(prodCount).toBe(30);
    expect(supCount).toBe(18);
    expect(storeCount).toBe(20);
    expect(campCount).toBe(3);
    expect(trial.balanced).toBe(true);
    expect(check.status).toBe('OK');
    expect(check.ledger.balanced).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // 2. tests.mjs #6 & #7 — Store recall to central once + POS duplicate/qty guards
  // ---------------------------------------------------------------------------
  it('tests.mjs #6 & #7: recalls stock from ST01 back to central warehouse ("") once without double-crediting and rejects duplicate/invalid POS quantities', async () => {
    const product = await prisma.product.create({
      data: {
        categoryId: babyCategoryId,
        sku: `${SKU_PREFIX}RECALL`,
        name: `${CAMP_PREFIX}Bình giữ nhiệt`,
        status: 'PUBLISHED',
      },
    });
    const st01 = await prisma.store.create({
      data: {
        ownerId: retailer.id,
        name: `${STORE_PREFIX}ST01`,
        code: `${STORE_PREFIX}01`,
        isActive: true,
      },
    });
    const campaign = await prisma.campaign.create({
      data: {
        name: `${CAMP_PREFIX}CP03`,
        capacity: 200,
        deadline: new Date('2027-06-01T00:00:00Z'),
        createdById: adminOps.id,
        status: 'ACTIVE',
        stage: 'DISTRIBUTION',
        costPrice: 125_000,
        retailPrice: 189_000,
        participantShareRate: 0.4,
        retailerShareRate: 0.4,
        cvcFeeRate: 0.2,
      },
    });
    const lot = await prisma.inventoryLot.create({
      data: {
        productId: product.id,
        campaignId: campaign.id,
        lotNo: `LOT-${RUN}-RECALL`,
      },
    });

    // Central starts with 50, ST01 starts with 150 (total = 200)
    await prisma.inventoryBalance.createMany({
      data: [
        { lotId: lot.id, storeId: '', quantity: 50 },
        { lotId: lot.id, storeId: st01.id, quantity: 150 },
      ],
    });
    await prisma.inventoryMovement.createMany({
      data: [
        {
          lotId: lot.id,
          storeId: null,
          type: MovementType.RECEIVE,
          quantity: 50,
          referenceType: 'seed',
          referenceId: lot.id,
          createdById: adminOps.id,
        },
        {
          lotId: lot.id,
          storeId: st01.id,
          type: MovementType.RECEIVE,
          quantity: 150,
          referenceType: 'seed',
          referenceId: lot.id,
          createdById: adminOps.id,
        },
      ],
    });

    // Recall 50 from ST01 -> Central ('')
    const recalled = await inventoryOps.recallToCentral(adminOps.actor, {
      storeId: st01.id,
      productId: product.id,
      campaignId: campaign.id,
      quantity: 50,
      referenceId: `RECALL-${RUN}-1`,
    });
    expect(recalled).toMatchObject({
      recalledQuantity: 50,
      centralQuantity: 100,
      storeQuantity: 100,
    });

    // Duplicate recall with same referenceId MUST NOT double-credit central warehouse
    await expect(
      inventoryOps.recallToCentral(adminOps.actor, {
        storeId: st01.id,
        productId: product.id,
        campaignId: campaign.id,
        quantity: 50,
        referenceId: `RECALL-${RUN}-1`,
      }),
    ).rejects.toThrow(ConflictException);

    const centralCheck = await api()
      .get(`/api/v1/inventory?store=&sku=${product.sku}`)
      .set(auth(adminOps))
      .expect(200);
    expect(centralCheck.body.items[0]).toMatchObject({
      quantity: 100,
      movementTotal: 100,
      reconciled: true,
    });

    // tests.mjs #7 — POS external reference rejects duplicate, negative, and fractional quantities
    const firstSale = await api()
      .post('/api/v1/retail/sales')
      .set(auth(retailer))
      .set(idem())
      .send({
        storeId: st01.id,
        campaignId: campaign.id,
        clientRef: `POS-EXT-${RUN}-001`,
        lines: [{ productId: product.id, quantity: 1, unitPrice: 189_000 }],
      })
      .expect(201);
    expect(firstSale.body.totalAmount).toBe(189_000);

    const dupSale = await api()
      .post('/api/v1/retail/sales')
      .set(auth(retailer))
      .set(idem())
      .send({
        storeId: st01.id,
        campaignId: campaign.id,
        clientRef: `POS-EXT-${RUN}-001`,
        lines: [{ productId: product.id, quantity: 1, unitPrice: 189_000 }],
      })
      .expect(409);
    expect(dupSale.body.code).toBe('SALE_DUPLICATE');

    for (const badQty of [-1, 0, 1.2]) {
      await api()
        .post('/api/v1/retail/sales')
        .set(auth(retailer))
        .set(idem())
        .send({
          storeId: st01.id,
          lines: [{ productId: product.id, quantity: badQty, unitPrice: 189_000 }],
        })
        .expect(400);
    }

    // POS batch sync skips duplicate externalId without deducting twice
    const syncRes = await api()
      .post('/api/v1/retail/sales/pos-sync')
      .set(auth(retailer))
      .set(idem())
      .send({
        storeId: st01.id,
        transactions: [
          {
            externalId: `SYNC-${RUN}-1`,
            lines: [{ productId: product.id, quantity: 2, unitPrice: 189_000 }],
          },
          {
            externalId: `SYNC-${RUN}-1`,
            lines: [{ productId: product.id, quantity: 2, unitPrice: 189_000 }],
          },
        ],
      })
      .expect(200);
    expect(syncRes.body).toMatchObject({ created: 1, skipped: 1, failed: 0 });

    const st01Bal = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { lotId_storeId: { lotId: lot.id, storeId: st01.id } },
    });
    expect(st01Bal.quantity).toBe(100 - 1 - 2);
  });

  // ---------------------------------------------------------------------------
  // 3. tests.mjs #8 — Funding cannot exceed order value and needs agreed price
  // ---------------------------------------------------------------------------
  it('tests.mjs #8: FundingService rejects unagreed order price and rejects requestedAmount (+ ownCapital) exceeding agreed order value', async () => {
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}FND-1`,
        buyerId: buyer.id,
        supplierId,
        status: 'NEGOTIATING',
        stageIndex: 0,
        totalAmount: 26_000,
        currency: 'CNY',
      },
    });
    const room = await prisma.dealRoom.create({
      data: {
        orderId: order.id,
        title: `Funding Room ${RUN}`,
        members: {
          create: [
            { userId: buyer.id, role: 'buyer' },
            { userId: supplierUser.id, role: 'supplier' },
          ],
        },
      },
    });

    const baseApp = {
      businessName: 'Công ty XNK Minh Khôi',
      purpose: 'Đề nghị hỗ trợ vốn lưu động cho đơn hàng đặt mua',
      currency: 'CNY',
      acceptDisclaimer: true,
    };

    // 1. Order still NEGOTIATING with no accepted offer and no LockedTerms -> 409 ORDER_PRICE_NOT_AGREED
    const unagreed = await api()
      .post('/api/v1/funding/applications')
      .set(auth(buyer))
      .send({
        ...baseApp,
        orderId: order.id,
        amountRequested: 20_000,
        ownCapital: 1_000,
      })
      .expect(409);
    expect(unagreed.body.code).toBe('ORDER_PRICE_NOT_AGREED');

    // 2. Supplier sends offer 26 × 1000 = 26,000 CNY and buyer accepts -> price agreed!
    const offerRes = await api()
      .post(`/api/v1/deal-rooms/${room.id}/offers`)
      .set(auth(supplierUser))
      .send({ unitPrice: 26, quantity: 1000, currency: 'CNY' })
      .expect(201);
    await api().post(`/api/v1/offers/${offerRes.body.id}/accept`).set(auth(buyer)).expect(200);

    // 3. amountRequested > 26,000 -> 400 FUNDING_EXCEEDS_ORDER_VALUE
    const overTotal = await api()
      .post('/api/v1/funding/applications')
      .set(auth(buyer))
      .send({
        ...baseApp,
        orderId: order.id,
        amountRequested: 26_001,
        ownCapital: 0,
      })
      .expect(400);
    expect(overTotal.body.code).toBe('FUNDING_EXCEEDS_ORDER_VALUE');

    // 4. amountRequested (20,000) + ownCapital (7,000) = 27,000 > 26,000 -> 400 FUNDING_EXCEEDS_ORDER_VALUE
    const overCombined = await api()
      .post('/api/v1/funding/applications')
      .set(auth(buyer))
      .send({
        ...baseApp,
        orderId: order.id,
        amountRequested: 20_000,
        ownCapital: 7_000,
      })
      .expect(400);
    expect(overCombined.body.code).toBe('FUNDING_EXCEEDS_ORDER_VALUE');

    // 5. amountRequested (20,000) + ownCapital (6,000) = 26,000 <= 26,000 -> 201 SUBMITTED
    const valid = await api()
      .post('/api/v1/funding/applications')
      .set(auth(buyer))
      .send({
        ...baseApp,
        orderId: order.id,
        amountRequested: 20_000,
        ownCapital: 6_000,
      })
      .expect(201);
    expect(valid.body).toMatchObject({
      status: 'SUBMITTED',
      amountRequested: '20000.00',
      orderId: order.id,
      ownCapital: '6000.00',
    });
  });

  // ---------------------------------------------------------------------------
  // 4. tests.mjs #9 — Forecast subtracts central, store, and incoming stock; 0 sales safe
  // ---------------------------------------------------------------------------
  it('tests.mjs #9: MarketIntelligenceService.forecast subtracts central + store + incoming transit stock and handles zero sales without NaN/Infinity', async () => {
    const zeroProd = await prisma.product.create({
      data: {
        categoryId: babyCategoryId,
        sku: `${SKU_PREFIX}FC-ZERO`,
        name: `${CAMP_PREFIX}Zero Sales SKU`,
        status: 'PUBLISHED',
      },
    });
    const activeProd = await prisma.product.create({
      data: {
        categoryId: babyCategoryId,
        sku: `${SKU_PREFIX}FC-HIGH`,
        name: `${CAMP_PREFIX}High Demand SKU`,
        status: 'PUBLISHED',
      },
    });
    const storeFc = await prisma.store.create({
      data: {
        ownerId: retailer.id,
        name: `${STORE_PREFIX}FC`,
        code: `${STORE_PREFIX}FC`,
        province: 'TP. Hồ Chí Minh',
        isActive: true,
      },
    });

    const lotActive = await prisma.inventoryLot.create({
      data: { productId: activeProd.id, lotNo: `LOT-${RUN}-FC` },
    });
    // Central: 1500, Store: 320 (available = 1820), Transit: 100 (incoming = 100), Discrepancy: 35 (excluded)
    await prisma.inventoryBalance.createMany({
      data: [
        { lotId: lotActive.id, storeId: '', quantity: 1500 },
        { lotId: lotActive.id, storeId: storeFc.id, quantity: 320 },
        { lotId: lotActive.id, storeId: TRANSIT_LOCATION, quantity: 100 },
        { lotId: lotActive.id, storeId: DISCREPANCY_LOCATION, quantity: 35 },
      ],
    });

    // Zero sales SKU returns clean empty state without NaN/Infinity
    const zeroRes = await api()
      .get(`/api/v1/reports/forecast?sku=${zeroProd.sku}`)
      .set(auth(adminOps))
      .expect(200);
    expect(zeroRes.body).toMatchObject({
      hasData: false,
      items: [],
    });

    // Record 1200 units sold inside 30-day window (velocity = 40/day; demand over 30+25=55 days = 2200)
    const now = new Date();
    const from = new Date(now.getTime() - 30 * 86_400_000);
    await prisma.sale.create({
      data: {
        saleNo: `CVC-SALE-FC-${RUN}`,
        storeId: storeFc.id,
        soldById: retailer.id,
        soldAt: new Date(now.getTime() - 2 * 86_400_000),
        totalAmount: new Prisma.Decimal(1200 * 150_000),
        currency: 'VND',
        status: 'COMPLETED',
        kind: 'SALE',
        lines: {
          create: [
            { productId: activeProd.id, quantity: 1200, unitPrice: 150_000, currency: 'VND' },
          ],
        },
      },
    });

    const fcRes = await api()
      .get(
        `/api/v1/reports/forecast?sku=${activeProd.sku}&from=${from.toISOString()}&to=${now.toISOString()}`,
      )
      .set(auth(adminOps))
      .expect(200);
    expect(fcRes.body.hasData).toBe(true);
    const item = fcRes.body.items[0];
    expect(item).toMatchObject({
      sku: activeProd.sku,
      unitsSold: 1200,
      available: 1820, // 1500 central + 320 store (35 discrepancy excluded)
      incoming: 100, // __transit__
    });
    expect(item.reorderQuantity).toBe(Math.max(0, item.demand - item.available - item.incoming));
    expect(item.reorderQuantity).toBeGreaterThan(0);
    expect(Number.isFinite(item.daysOfCover)).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // 5. buyer-tests.mjs #17 & #18 — Deal Room customSpecs -> LockedTerms -> Contract
  // ---------------------------------------------------------------------------
  it('buyer-tests.mjs #17 & #18: Deal Room customSpecs trim, reject incomplete rows atomically, preserve/clear, and survive into LockedTerms & frozen Contract', async () => {
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}SPEC-1`,
        buyerId: buyer.id,
        supplierId,
        status: 'NEGOTIATING',
        stageIndex: 0,
        totalAmount: 24_000_000,
        currency: 'VND',
      },
    });
    const room = await prisma.dealRoom.create({
      data: {
        orderId: order.id,
        title: `Specs Room ${RUN}`,
        members: {
          create: [
            { userId: buyer.id, role: 'buyer' },
            { userId: supplierUser.id, role: 'supplier' },
          ],
        },
      },
    });
    await prisma.orderCustomerInfo.create({
      data: {
        orderId: order.id,
        orgType: 'COMPANY',
        legalName: 'Công ty TNHH Minh Khôi',
        taxId: '0312345678',
        representativeName: 'Nguyễn Minh Khôi',
        address: '123 Lê Lợi, Q.1, TP.HCM',
      },
    });
    const tpl = await prisma.contractTemplate.create({
      data: {
        type: 'SOURCING',
        version: Math.floor(Date.now() / 1000) + 77,
        title: `${TPL_PREFIX}Sourcing Specs`,
        content:
          'HĐ {{contractNo}} | SP: {{productName}} | Quy cách: {{productSpec}} | Tổng: {{totalAmount}}',
        isActive: false,
      },
    });

    // #18a: Incomplete customSpec row rejected with 400 and ZERO partial update
    await api()
      .put(`/api/v1/deal-rooms/${room.id}/terms`)
      .set(auth(buyer))
      .send({
        terms: {
          productName: 'Không được lưu',
          customSpecs: [{ name: 'Pin', value: '' }],
        },
      })
      .expect(400);
    expect(await prisma.dealTermsDraft.findUnique({ where: { roomId: room.id } })).toBeNull();

    // #17a: Save trimmed customSpecs
    const saved = await api()
      .put(`/api/v1/deal-rooms/${room.id}/terms`)
      .set(auth(buyer))
      .send({
        terms: {
          productName: 'Pin sạc dự phòng OEM',
          spec: 'Vỏ nhôm nguyên khối',
          customSpecs: [
            { name: ' Dung lượng pin ', value: ' 5.000 mAh ' },
            { name: 'Công suất', value: '20 W, USB-C' },
          ],
        },
      })
      .expect(200);
    expect(saved.body.terms.customSpecs).toEqual([
      { name: 'Dung lượng pin', value: '5.000 mAh' },
      { name: 'Công suất', value: '20 W, USB-C' },
    ]);

    // #18b: Saving terms without customSpecs key preserves existing customSpecs
    const preserved = await api()
      .put(`/api/v1/deal-rooms/${room.id}/terms`)
      .set(auth(buyer))
      .send({
        terms: {
          productName: 'Pin sạc dự phòng OEM v2',
          spec: 'Vỏ nhôm nguyên khối',
        },
      })
      .expect(200);
    expect(preserved.body.terms.customSpecs).toEqual([
      { name: 'Dung lượng pin', value: '5.000 mAh' },
      { name: 'Công suất', value: '20 W, USB-C' },
    ]);

    // #18c: Explicit `customSpecs: []` clears them cleanly
    const cleared = await api()
      .put(`/api/v1/deal-rooms/${room.id}/terms`)
      .set(auth(buyer))
      .send({
        terms: {
          productName: 'Pin sạc dự phòng OEM v2',
          spec: 'Vỏ nhôm nguyên khối',
          customSpecs: [],
        },
      })
      .expect(200);
    expect(cleared.body.terms.customSpecs).toEqual([]);

    // Restore specs, agree price, lock terms, and create contract snapshot (#17b)
    await api()
      .put(`/api/v1/deal-rooms/${room.id}/terms`)
      .set(auth(buyer))
      .send({
        terms: {
          productName: 'Pin sạc dự phòng OEM Final',
          spec: 'Vỏ nhôm nguyên khối',
          customSpecs: [
            { name: 'Dung lượng pin', value: '5.000 mAh' },
            { name: 'Công suất', value: '20 W, USB-C' },
          ],
        },
      })
      .expect(200);

    const offer = await api()
      .post(`/api/v1/deal-rooms/${room.id}/offers`)
      .set(auth(supplierUser))
      .send({ unitPrice: 240_000, quantity: 100, currency: 'VND' })
      .expect(201);
    await api().post(`/api/v1/offers/${offer.body.id}/accept`).set(auth(buyer)).expect(200);

    await api().post(`/api/v1/deal-rooms/${room.id}/terms/lock`).set(auth(buyer)).expect(200);
    const lockedRes = await api()
      .post(`/api/v1/deal-rooms/${room.id}/terms/lock`)
      .set(auth(supplierUser))
      .expect(200);
    expect(lockedRes.body.locked).toBe(true);
    expect(lockedRes.body.snapshot.terms.customSpecs).toEqual([
      { name: 'Dung lượng pin', value: '5.000 mAh' },
      { name: 'Công suất', value: '20 W, USB-C' },
    ]);

    const contractRes = await api()
      .post('/api/v1/admin/contracts/from-owner')
      .set(auth(adminOps))
      .send({
        ownerType: 'sourcing_order',
        ownerId: order.id,
        templateId: tpl.id,
        autoRender: false,
      })
      .expect(201);

    const v1 = await prisma.contractVersion.findFirstOrThrow({
      where: { contractId: contractRes.body.id, version: 1 },
    });
    expect(v1.content).toContain('Dung lượng pin: 5.000 mAh');
    expect(v1.content).toContain('Công suất: 20 W, USB-C');
  });

  // ---------------------------------------------------------------------------
  // 6. payment-cases-tests.mjs #21 & #24 — Net supplier payout ceiling & 100% missing
  // ---------------------------------------------------------------------------
  async function createDeliveredPaidOrder(tag: string) {
    const req = await prisma.sourcingRequest.create({
      data: {
        requestNo: `${REQ_PREFIX}${tag}`,
        buyerId: buyer.id,
        title: `Order ${tag}`,
        quantity: 1000,
        currency: 'VND',
        status: 'CONVERTED',
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}${tag}`,
        buyerId: buyer.id,
        supplierId,
        sourcingRequestId: req.id,
        status: 'RECEIVED',
        stageIndex: orderStageIndex('RECEIVED'),
        totalAmount: 26_000,
        depositAmount: 7_800,
        currency: 'VND',
      },
    });
    await prisma.shipment.create({
      data: {
        orderId: order.id,
        carrier: 'CVC Express',
        trackingNo: `TRK-${RUN}-${tag}`,
        status: 'DELIVERED',
        shippedAt: new Date(Date.now() - 86_400_000),
        deliveredAt: new Date(),
      },
    });
    const payment = await prisma.payment.create({
      data: {
        paymentNo: `CVC-PAY-${RUN}-${tag}`,
        userId: buyer.id,
        purposeType: 'order',
        purposeId: order.id,
        receivingAccountId,
        amount: 26_000,
        requestedAmount: 26_000,
        approvedAmount: 26_000,
        kind: 'FINAL',
        referenceCode: `REF${RUN}${tag}`.slice(0, 28),
        currency: 'VND',
        status: 'APPROVED',
        confirmedById: adminFinance.id,
        confirmedAt: new Date(),
      },
    });
    await prisma.$transaction(async (tx) => {
      await ledger.post(tx, {
        type: 'DEPOSIT',
        refType: 'payment',
        refId: payment.id,
        currency: 'VND',
        createdById: adminFinance.id,
        note: `Thu tiền đơn ${order.orderNo}`,
        lines: [
          {
            accountCode: 'CVC-BANK',
            accountName: 'Tiền gửi ngân hàng CVC',
            accountType: 'ASSET',
            side: 'DEBIT',
            amount: new Prisma.Decimal(26_000),
          },
          {
            accountCode: `CUS-${buyer.id}`,
            accountName: `Khách hàng ${buyer.id}`,
            accountType: 'LIABILITY',
            side: 'CREDIT',
            amount: new Prisma.Decimal(26_000),
          },
        ],
      });
      await tx.wallet.updateMany({
        where: { userId: buyer.id },
        data: { balance: { increment: new Prisma.Decimal(26_000) } },
      });
    });
    const tpl = await prisma.contractTemplate.create({
      data: {
        type: 'SOURCING',
        version: Math.floor(Math.random() * 900_000) + 100_000,
        title: `${TPL_PREFIX}${tag}`,
        content: 'HĐ chuẩn',
      },
    });
    await prisma.lockedTerms.create({
      data: {
        orderId: order.id,
        terms: { quantity: 1000, unitPrice: 26 },
        currency: 'VND',
        lockedById: adminOps.id,
      },
    });
    await prisma.contract.create({
      data: {
        ownerType: 'sourcing_order',
        ownerId: order.id,
        templateId: tpl.id,
        templateVersion: 1,
        status: 'SIGNED',
        valueAmount: 26_000,
        currency: 'VND',
      },
    });
    return order;
  }

  it('payment-cases-tests.mjs #21: partial missing-goods refund (520 on 26000) caps supplier payout ceiling at 25480 while contract stays 1000', async () => {
    const order = await createDeliveredPaidOrder('PC21');
    const evidenceId = await makeFile(buyer.id);

    const filed = await api()
      .post(`/api/v1/orders/${order.id}/claims`)
      .set(auth(buyer))
      .send({
        kind: 'missing',
        missingQuantity: 20,
        notes: 'Thiếu 20 chiếc khi kiểm nhận',
        evidenceFileObjectIds: [evidenceId],
      })
      .expect(201);
    expect(filed.body).toMatchObject({
      orderedQuantity: 1000,
      missingQuantity: 20,
      actualQuantity: 980,
    });
    expect(String(filed.body.amount)).toBe('520');
    const claimId = filed.body.id as string;

    await api()
      .post(`/api/v1/claims/${claimId}/proposals`)
      .set(auth(adminOps))
      .send({ kind: 'REFUND', amount: 520 })
      .expect(200);
    await api()
      .post(`/api/v1/claims/${claimId}/choose-resolution`)
      .set(auth(buyer))
      .send({ choice: 'REFUND' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/claims/${claimId}/execute-refund`)
      .set(auth(adminFinance))
      .send({ amount: 520, method: 'BANK_TRANSFER', paymentRef: `RF21-${RUN}` })
      .expect(200);
    await api()
      .post(`/api/v1/claims/${claimId}/confirm-refund`)
      .set(auth(buyer))
      .send({ received: true, match: true })
      .expect(200);
    await api()
      .post(`/api/v1/admin/claims/${claimId}/resolve`)
      .set(auth(adminOps))
      .send({ decision: 'ACCEPT' })
      .expect(200);

    // Immutable LockedTerms still records original 1000 quantity
    const locked = await prisma.lockedTerms.findUniqueOrThrow({ where: { orderId: order.id } });
    expect((locked.terms as Record<string, unknown>).quantity).toBe(1000);

    // Over-paying supplier 26,000 (ignoring 520 refund) MUST fail with 409 PAYOUT_EXCEEDS_ORDER
    const overPayout = await api()
      .post(`/api/v1/admin/orders/${order.id}/supplier-payouts`)
      .set(auth(adminFinance))
      .send({
        amount: 26_000,
        bankAccountId: supplierBankId,
        reason: 'Chi lố cho NCC',
      })
      .expect(409);
    expect(overPayout.body.code).toBe('PAYOUT_EXCEEDS_ORDER');

    // Exact net ceiling 25,480 succeeds cleanly
    const netPayout = await api()
      .post(`/api/v1/admin/orders/${order.id}/supplier-payouts`)
      .set(auth(adminFinance))
      .send({
        amount: 25_480,
        bankAccountId: supplierBankId,
        reason: 'Chi phần thực nhận 980 sp cho NCC',
      })
      .expect(201);
    expect(Number(netPayout.body.amount)).toBe(25_480);
  });

  it('payment-cases-tests.mjs #24: 100% missing goods (missing === 1000) closes with full 26000 refund, 0 actualQuantity, and blocks all supplier payouts', async () => {
    const order = await createDeliveredPaidOrder('PC24');
    const evidenceId = await makeFile(buyer.id);

    const filed = await api()
      .post(`/api/v1/orders/${order.id}/claims`)
      .set(auth(buyer))
      .send({
        kind: 'missing',
        missingQuantity: 1000,
        notes: 'Thất lạc toàn bộ 1000 sản phẩm',
        evidenceFileObjectIds: [evidenceId],
      })
      .expect(201);
    expect(filed.body).toMatchObject({
      orderedQuantity: 1000,
      missingQuantity: 1000,
      actualQuantity: 0,
    });
    expect(String(filed.body.amount)).toBe('26000');
    const claimId = filed.body.id as string;

    await api()
      .post(`/api/v1/claims/${claimId}/proposals`)
      .set(auth(adminOps))
      .send({ kind: 'REFUND', amount: 26_000 })
      .expect(200);
    await api()
      .post(`/api/v1/claims/${claimId}/choose-resolution`)
      .set(auth(buyer))
      .send({ choice: 'REFUND' })
      .expect(200);
    const refunded = await api()
      .post(`/api/v1/admin/claims/${claimId}/execute-refund`)
      .set(auth(adminFinance))
      .send({ amount: 26_000, method: 'BANK_TRANSFER', paymentRef: `RF24-${RUN}` })
      .expect(200);
    expect(String(refunded.body.refund.amount)).toBe('26000');

    await api()
      .post(`/api/v1/claims/${claimId}/confirm-refund`)
      .set(auth(buyer))
      .send({ received: true })
      .expect(200);
    await api()
      .post(`/api/v1/admin/claims/${claimId}/resolve`)
      .set(auth(adminOps))
      .send({ decision: 'ACCEPT' })
      .expect(200);

    // Zero supplier payout ceiling remains — even 1 VND payout is blocked!
    const blockedPayout = await api()
      .post(`/api/v1/admin/orders/${order.id}/supplier-payouts`)
      .set(auth(adminFinance))
      .send({
        amount: 1,
        bankAccountId: supplierBankId,
        reason: 'Thử chi NCC sau hoàn 100%',
      })
      .expect(409);
    expect(blockedPayout.body.code).toBe('PAYOUT_EXCEEDS_ORDER');
  });

  // ---------------------------------------------------------------------------
  // 7. participant-tests.mjs #34 & #39 — Multi-participant FIFO attribution & self-pickup
  // ---------------------------------------------------------------------------
  it('participant-tests.mjs #34 & #39: attributes POS sales, store transfers, and central recalls FIFO across multiple participants; self-pickup removes stock once without crediting wallet', async () => {
    await prisma.contractTemplate.upsert({
      where: { type_version: { type: ContractType.PARTICIPATION, version: 1 } },
      create: {
        id: 'ctpl_participation_v1',
        type: ContractType.PARTICIPATION,
        version: 1,
        title: 'Thỏa thuận mua hộ',
        content: 'HĐ {{contractNo}} {{units}} sp {{totalAmount}} VND',
        isActive: true,
      },
      update: {},
    });

    const prod = await prisma.product.create({
      data: {
        categoryId: babyCategoryId,
        sku: `${SKU_PREFIX}PART-34`,
        name: `${CAMP_PREFIX}Tã quần FIFO`,
        status: 'PUBLISHED',
      },
    });
    const store1 = await prisma.store.create({
      data: {
        ownerId: retailer.id,
        name: `${STORE_PREFIX}P34-ST01`,
        code: `${STORE_PREFIX}34A`,
        isActive: true,
      },
    });
    const store2 = await prisma.store.create({
      data: {
        ownerId: retailer2.id,
        name: `${STORE_PREFIX}P34-ST02`,
        code: `${STORE_PREFIX}34B`,
        isActive: true,
      },
    });

    const campRes = await api()
      .post('/api/v1/admin/campaigns')
      .set(auth(sales))
      .send({
        name: `${CAMP_PREFIX}Multi Participant FIFO`,
        capacity: 250,
        deadline: '2027-06-30T00:00:00.000Z',
        costPrice: 100_000,
        retailPrice: 120_000,
        logisticsCost: 0,
        storageCost: 0,
        otherCost: 0,
        participantShareRate: 0.4,
        retailerShareRate: 0.4,
        cvcFeeRate: 0.2,
        lines: [{ productId: prod.id, plannedQty: 250 }],
      })
      .expect(201);
    const campaignId = campRes.body.id as string;
    await api().post(`/api/v1/admin/campaigns/${campaignId}/publish`).set(auth(sales)).expect(200);

    const joinAndPay = async (units: number) => {
      const pUser = await createUser(['participant']);
      const j = await api()
        .post(`/api/v1/campaigns/${campaignId}/participations`)
        .set(auth(pUser))
        .set(idem())
        .send({ amount: units * 100_000 })
        .expect(201);
      const slotId = j.body.participationId as string;
      await api()
        .post(`/api/v1/participations/${slotId}/sign`)
        .set(auth(pUser))
        .set(idem())
        .send({ method: 'MANUAL' })
        .expect(200);
      await api()
        .post(`/api/v1/participations/${slotId}/pay`)
        .set(auth(pUser))
        .set(idem())
        .send({})
        .expect(200);
      await api()
        .post(`/api/v1/participations/${slotId}/proof`)
        .set(auth(pUser))
        .set(idem())
        .send({
          fileObjectId: await makeFile(pUser.id, 'payment_proof'),
          amount: units * 100_000,
          transferredAt: new Date().toISOString(),
          senderBank: 'Vietcombank',
          transactionRef: `P34TX-${randomUUID().slice(0, 12)}`,
        })
        .expect(200);
      await api()
        .post(`/api/v1/admin/participations/${slotId}/approve`)
        .set(auth(adminFinance))
        .set(idem())
        .send({ receivedAmount: units * 100_000 })
        .expect(200);
      return { pUser, slotId };
    };

    // P1 = 100 (consign), P2 = 100 (50 consign + 50 central), P3 = 50 (self-pickup)
    const p1 = await joinAndPay(100);
    const p2 = await joinAndPay(100);
    const p3 = await joinAndPay(50);

    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/close`)
      .set(auth(adminFinance))
      .set(idem())
      .send({ note: 'Chốt đủ 250/250' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(adminFinance))
      .send({
        to: 'QC',
        note: 'Xong SX',
        reportFileIds: [await makeFile(adminFinance.id, 'report')],
      })
      .expect(200);
    await prisma.qcReport.create({
      data: { campaignId, passed: true, checkedById: inspector.id, note: 'QC đạt' },
    });
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(inspector))
      .send({ to: 'SHIPPING', note: 'Giao hàng' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(adminFinance))
      .send({ to: 'WAREHOUSE', note: 'Nhập kho' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/receive-goods`)
      .set(auth(sales))
      .set(idem())
      .send({ items: [{ productId: prod.id, quantity: 250 }] })
      .expect(200);
    await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/advance`)
      .set(auth(adminFinance))
      .send({ to: 'DISTRIBUTION' })
      .expect(200);

    // #39: P3 self-picks up all 50 units -> second pickup rejected; wallet balance remains 0
    await api()
      .post(`/api/v1/me/participations/${p3.slotId}/pickup`)
      .set(auth(p3.pUser))
      .set(idem())
      .send({ storeId: store1.id, note: 'Tự nhận hàng' })
      .expect(200);
    const secondPickup = await api()
      .post(`/api/v1/me/participations/${p3.slotId}/pickup`)
      .set(auth(p3.pUser))
      .set(idem())
      .send({ storeId: store1.id })
      .expect(409);
    expect(secondPickup.body.code).toBe('GOODS_ALREADY_PICKED');

    // #34: P1 consigns 100 to store1, P2 consigns 50 to store1 (leaving 50 unpicked in central)
    await api()
      .post(`/api/v1/me/participations/${p1.slotId}/send-to-resale`)
      .set(auth(p1.pUser))
      .set(idem())
      .send({ storeId: store1.id, items: [{ productId: prod.id, quantity: 100 }] })
      .expect(200);
    await api()
      .post(`/api/v1/me/participations/${p2.slotId}/send-to-resale`)
      .set(auth(p2.pUser))
      .set(idem())
      .send({ storeId: store1.id, items: [{ productId: prod.id, quantity: 50 }] })
      .expect(200);

    // POS sells 120 units at store1 -> P1 sold 100, P2 sold 20 (30 left at store1)
    await api()
      .post('/api/v1/retail/sales')
      .set(auth(retailer))
      .set(idem())
      .send({
        storeId: store1.id,
        campaignId,
        lines: [{ productId: prod.id, quantity: 120, unitPrice: 120_000 }],
      })
      .expect(201);

    const p1View = await api()
      .get(`/api/v1/me/participations/${p1.slotId}/overview`)
      .set(auth(p1.pUser))
      .expect(200);
    expect(p1View.body.goods).toMatchObject({
      entitled: 100,
      consigned: 100,
      sold: 100,
      unsold: 0,
    });
    expect(p1View.body.reconciliation.status).toBe('MATCHED');

    const p2ViewAfterSale = await api()
      .get(`/api/v1/me/participations/${p2.slotId}/overview`)
      .set(auth(p2.pUser))
      .expect(200);
    expect(p2ViewAfterSale.body.goods).toMatchObject({
      entitled: 100,
      consigned: 50,
      sold: 20,
      unsold: 30,
      unpicked: 50,
    });
    expect(p2ViewAfterSale.body.reconciliation.status).toBe('MATCHED');

    // Transfer 20 units of P2's remaining stock from store1 -> store2 and receive
    const transferRes = await api()
      .post('/api/v1/transfers')
      .set(auth(retailer))
      .set(idem())
      .send({
        fromStoreId: store1.id,
        toStoreId: store2.id,
        campaignId,
        productId: prod.id,
        quantity: 20,
      })
      .expect(201);
    await api()
      .post(`/api/v1/transfers/${transferRes.body.id}/receive`)
      .set(auth(retailer2))
      .set(idem())
      .send({ receivedQuantity: 20 })
      .expect(200);

    const p2ViewAfterTransfer = await api()
      .get(`/api/v1/me/participations/${p2.slotId}/overview`)
      .set(auth(p2.pUser))
      .expect(200);
    expect(p2ViewAfterTransfer.body.goods).toMatchObject({
      consigned: 50,
      sold: 20,
      unsold: 30,
    });
    expect(
      p2ViewAfterTransfer.body.goods.byStore.find(
        (s: { storeId: string }) => s.storeId === store2.id,
      )?.units,
    ).toBe(20);

    // Recall those 20 units from store2 back to central warehouse ('')
    await inventoryOps.recallToCentral(adminOps.actor, {
      storeId: store2.id,
      productId: prod.id,
      campaignId,
      quantity: 20,
      referenceId: `RECALL-P34-${RUN}`,
    });

    const p2ViewAfterRecall = await api()
      .get(`/api/v1/me/participations/${p2.slotId}/overview`)
      .set(auth(p2.pUser))
      .expect(200);
    expect(p2ViewAfterRecall.body.goods).toMatchObject({
      entitled: 100,
      consigned: 30,
      sold: 20,
      unsold: 10,
      unpicked: 70, // 50 originally in central + 20 recalled from store2!
    });
    expect(p2ViewAfterRecall.body.reconciliation.status).toBe('MATCHED');

    // Self-pickup participant P3 never had consignment sales attributed or credited
    const p3View = await api()
      .get(`/api/v1/me/participations/${p3.slotId}/overview`)
      .set(auth(p3.pUser))
      .expect(200);
    expect(p3View.body.goods).toMatchObject({
      entitled: 50,
      picked: 50,
      consigned: 0,
      sold: 0,
    });
    expect(p3View.body.money.collected).toBe(0);
    expect(p3View.body.money.profitShare).toBe(0);
    expect(p3View.body.money.due).toBe(0);
    const p3Wallet = await prisma.wallet.findUniqueOrThrow({ where: { userId: p3.pUser.id } });
    expect(Number(p3Wallet.balance)).toBe(p3View.body.money.paid);
    const postRunConservation = await conservation.run({ source: `t1-p34-${RUN}` });
    expect(postRunConservation.status).toBe('OK');

    const sweep = await api()
      .post(`/api/v1/admin/campaigns/${campaignId}/reconcile`)
      .set(auth(adminFinance))
      .expect(201);
    expect(sweep.body).toMatchObject({
      participants: 3,
      matched: 3,
      variances: [],
      totals: { soldUnits: 120 },
    });
  });

  // ---------------------------------------------------------------------------
  // 8. sourcing-tests.mjs #42 — Diapers search/filter never introduces electronics ads
  // ---------------------------------------------------------------------------
  it('sourcing-tests.mjs #42: searching/filtering diapers ("tã em bé" / Mẹ & bé) never returns sponsored electronics stores or products', async () => {
    const now = new Date();
    const babySup = await prisma.supplier.create({
      data: { name: `${SUP_PREFIX}BabyCare`, status: 'ACTIVE', country: 'CN' },
    });
    const techSup = await prisma.supplier.create({
      data: { name: `${SUP_PREFIX}VisionTech`, status: 'ACTIVE', country: 'CN' },
    });

    const babyStore = await prisma.supplierStore.create({
      data: {
        supplierId: babySup.id,
        slug: `t1g-baby-${RUN.toLowerCase()}`,
        name: `Gian hàng Mẹ & Bé ${RUN}`,
        tagline: 'Nhà máy tã bỉm trẻ em chuẩn y tế',
        description: 'Chuyên gia công OEM tã quần, tã dán trẻ em xuất khẩu.',
        industrySummary: 'Mẹ & bé',
        status: 'APPROVED',
        publishedAt: now,
        approvedAt: now,
        verifiedBadge: true,
        isSponsored: true,
        sponsoredOrder: 2,
      },
    });
    const techStore = await prisma.supplierStore.create({
      data: {
        supplierId: techSup.id,
        slug: `t1g-tech-${RUN.toLowerCase()}`,
        name: `Gian hàng Điện Tử ${RUN}`,
        tagline: 'Nhà máy tai nghe không dây & phụ kiện số',
        description: 'Chuyên sản xuất thiết bị điện tử Bluetooth cao cấp.',
        industrySummary: 'Điện tử',
        status: 'APPROVED',
        publishedAt: now,
        approvedAt: now,
        verifiedBadge: true,
        // Higher sponsor rank (#1), yet MUST NOT leak into diaper searches!
        isSponsored: true,
        sponsoredOrder: 1,
      },
    });

    const diaperKeyword = 'tã em bé';
    const babyProd = await prisma.product.create({
      data: {
        categoryId: babyCategoryId,
        sku: `${SKU_PREFIX}DIAPER`,
        name: `Tã em bé siêu thấm AirDry ${RUN}`,
        status: 'PUBLISHED',
        publishedAt: now,
      },
    });
    const techProd = await prisma.product.create({
      data: {
        categoryId: techCategoryId,
        sku: `${SKU_PREFIX}EARBUD`,
        name: `Tai nghe không dây Bluetooth ANC`,
        status: 'PUBLISHED',
        publishedAt: now,
      },
    });

    await prisma.supplierProduct.createMany({
      data: [
        {
          supplierId: babySup.id,
          productId: babyProd.id,
          costPrice: 30,
          currency: 'CNY',
          moq: 200,
          storeVisible: true,
          approvedAt: now,
        },
        {
          supplierId: techSup.id,
          productId: techProd.id,
          costPrice: 60,
          currency: 'CNY',
          moq: 100,
          storeVisible: true,
          approvedAt: now,
        },
      ],
    });

    await prisma.searchDocument.createMany({
      data: [
        {
          entityType: 'product',
          entityId: babyProd.id,
          title: babyProd.name,
          searchText: searchNormalize(`${babyProd.name} Mẹ & bé`),
          status: 'published',
        },
        {
          entityType: 'product',
          entityId: techProd.id,
          title: techProd.name,
          searchText: searchNormalize(`${techProd.name} Điện tử`),
          status: 'published',
        },
        {
          entityType: 'store',
          entityId: babyStore.id,
          title: babyStore.name,
          searchText: searchNormalize(`${babyStore.name} ${babyStore.tagline} Mẹ & bé`),
          status: 'published',
        },
        {
          entityType: 'store',
          entityId: techStore.id,
          title: techStore.name,
          searchText: searchNormalize(`${techStore.name} ${techStore.tagline} Điện tử`),
          status: 'published',
        },
      ],
    });
    await redis.deleteByPattern('store:public:*');
    await redis.deleteByPattern('catalog:public:*');

    const prodSearch = await api()
      .get(`/api/v1/public/products?q=${encodeURIComponent(diaperKeyword)}`)
      .expect(200);
    expect(prodSearch.body.items.some((p: { sku: string }) => p.sku === babyProd.sku)).toBe(true);
    for (const p of prodSearch.body.items) {
      expect(String(p.category?.name ?? '')).not.toContain('Điện tử');
      expect(p.sku).not.toBe(techProd.sku);
    }

    const storeByQuery = await api()
      .get(`/api/v1/public/stores?q=${encodeURIComponent(diaperKeyword)}`)
      .expect(200);
    expect(storeByQuery.body.items.some((s: { slug: string }) => s.slug === babyStore.slug)).toBe(
      true,
    );
    expect(storeByQuery.body.items.some((s: { slug: string }) => s.slug === techStore.slug)).toBe(
      false,
    );

    const storeByCategory = await api()
      .get(`/api/v1/public/stores?category=${encodeURIComponent(babyCategorySlug)}`)
      .expect(200);
    expect(storeByCategory.body.items.map((s: { slug: string }) => s.slug)).toEqual([
      babyStore.slug,
    ]);
  });
});
