import type { NotificationsService } from '../notifications/notifications.service';
jest.mock('./sourcing-write', () => ({
  ...jest.requireActual('./sourcing-write'),
  recordBatch: jest.fn(),
}));
import { buildFastReQuoteTemplate, FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN, Role } from '@cvc/shared';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';

import type { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import type { PrismaService } from '../prisma/prisma.service';
import { SourcingDataSeparationService } from './sourcing-data-separation.service';
import { SourcingWarehouseController } from './sourcing-warehouse.controller';
import { SourcingWarehouseService } from './sourcing-warehouse.service';

const SPECS = [
  { key: 'power', labelVi: 'Công suất', labelZh: '功率', valueVi: '200W', valueZh: '200W' },
  {
    key: 'ip',
    labelVi: 'Chống nước',
    labelZh: '防护等级',
    valueVi: 'IP66',
    valueZh: 'IP66',
  },
];

function buildWarehouseHarness(targetCnTeamCode = 'CN01') {
  const users: Record<
    string,
    { roles: string[]; sourcingRole: string | null; cnTeamCodes?: string[] }
  > = {
    'vn-officer-1': { roles: ['sales', 'vn_intake'], sourcingRole: 'VN_INTAKE' },
    'cn-team1-a': {
      roles: ['sales', 'cn_sourcing'],
      sourcingRole: 'CN_SOURCING',
      cnTeamCodes: ['CN01'],
    },
    'buyer-1': { roles: ['buyer'], sourcingRole: null },
  };

  const baseDate = new Date('2026-10-15T02:00:00.000Z');
  const suppliers = [
    {
      id: 'sup-a',
      supplierId: null,
      legalNameZh: '中山市古镇光耀照明科技有限公司',
      displayNameVi: 'Quang Diệu Lighting',
      unifiedSocialCreditCode: '91442000MA5100001A',
      province: '广东省',
      city: '中山市',
      industrialCluster: '古镇灯饰照明产业带',
      source1688Url: 'https://guangyao.1688.com',
      websiteUrl: null,
      contactName: '陈经理',
      contactPhone: '13800000001',
      contactWechat: 'wx_guangyao',
      legalVerificationStatus: 'VERIFIED',
    },
    {
      id: 'sup-b',
      supplierId: null,
      legalNameZh: '中山市古镇星辉照明电器有限公司',
      displayNameVi: 'Tinh Huy Lighting',
      unifiedSocialCreditCode: '91442000MA5288881X',
      province: '广东省',
      city: '中山市',
      industrialCluster: '古镇灯饰照明产业带',
      source1688Url: 'https://xinghui.1688.com',
      websiteUrl: null,
      contactName: '李经理',
      contactPhone: '13800000002',
      contactWechat: 'wx_xinghui',
      legalVerificationStatus: 'VERIFIED',
    },
    {
      id: 'sup-c',
      supplierId: null,
      legalNameZh: '中山市古镇宏达光电制造厂',
      displayNameVi: 'Hoành Đạt Optoelectronics',
      unifiedSocialCreditCode: '91442000MA5399992Y',
      province: '广东省',
      city: '中山市',
      industrialCluster: '古镇灯饰照明产业带',
      source1688Url: 'https://hongda.1688.com',
      websiteUrl: null,
      contactName: '王经理',
      contactPhone: '13800000003',
      contactWechat: 'wx_hongda',
      legalVerificationStatus: 'PENDING',
    },
  ];

  const quotes: Array<Record<string, unknown>> = [
    {
      id: 'q-a-1',
      quotedAt: baseDate,
      quantity: 500,
      unit: '套',
      unitPriceCny: new Prisma.Decimal('38.0000'),
      tieredPrices: [],
      moq: 200,
      incoterms: 'EXW',
      taxIncluded: true,
      leadTimeDays: 14,
      warrantyTerms: '质保5年',
      specMatchStatus: 'EXACT_MATCH',
      specDiffNotes: null,
      quoteAttachmentFileIds: ['file-sample-1', 'file-sample-2'],
      sourceNote: '1688',
      warehouseSupplierId: 'sup-a',
      warehouseProductId: 'wh-prod-led',
      warehouseSupplier: suppliers[0],
    },
    {
      id: 'q-a-2',
      quotedAt: new Date('2026-11-20T02:00:00.000Z'),
      quantity: 1000,
      unit: '套',
      unitPriceCny: new Prisma.Decimal('35.5000'),
      tieredPrices: [{ minQty: 1000, maxQty: null, unitPriceCny: '35.50' }],
      moq: 500,
      incoterms: 'EXW',
      taxIncluded: true,
      leadTimeDays: 16,
      warrantyTerms: '质保5年',
      specMatchStatus: 'EXACT_MATCH',
      specDiffNotes: null,
      quoteAttachmentFileIds: ['file-sample-3'],
      sourceNote: 'INDUSTRIAL_CLUSTER',
      warehouseSupplierId: 'sup-a',
      warehouseProductId: 'wh-prod-led',
      warehouseSupplier: suppliers[0],
    },
    {
      id: 'q-b-1',
      quotedAt: new Date('2026-11-01T02:00:00.000Z'),
      quantity: 800,
      unit: '套',
      unitPriceCny: new Prisma.Decimal('36.8000'),
      tieredPrices: [],
      moq: 300,
      incoterms: 'FOB',
      taxIncluded: false,
      leadTimeDays: 15,
      warrantyTerms: null,
      specMatchStatus: 'MINOR_DIFF',
      specDiffNotes: '光通量 19000lm',
      quoteAttachmentFileIds: [],
      sourceNote: '1688',
      warehouseSupplierId: 'sup-b',
      warehouseProductId: 'wh-prod-led',
      warehouseSupplier: suppliers[1],
    },
    {
      id: 'q-c-1',
      quotedAt: new Date('2026-12-01T02:00:00.000Z'),
      quantity: 1200,
      unit: '套',
      unitPriceCny: new Prisma.Decimal('34.9000'),
      tieredPrices: [],
      moq: 300,
      incoterms: 'EXW',
      taxIncluded: true,
      leadTimeDays: 18,
      warrantyTerms: '质保5年',
      specMatchStatus: 'EXACT_MATCH',
      specDiffNotes: null,
      quoteAttachmentFileIds: [],
      sourceNote: '1688',
      warehouseSupplierId: 'sup-c',
      warehouseProductId: 'wh-prod-led',
      warehouseSupplier: suppliers[2],
    },
  ];

  const product = {
    id: 'wh-prod-led',
    categoryId: 'cat-lighting',
    nameVi: 'Đèn pha LED ngoài trời 200W IP66',
    nameZh: '200W户外防水LED投光灯 IP66',
    canonicalSpecs: SPECS,
    imageFileIds: ['file-sample-1', 'file-sample-2', 'file-sample-3'],
    searchKeywords: 'Đèn pha LED 投光灯',
    defaultUnit: '套',
    createdAt: baseDate,
    updatedAt: new Date('2026-12-01T02:00:00.000Z'),
    category: {
      id: 'cat-lighting',
      name: 'Chiếu sáng & Thiết bị điện',
      slug: 'chieu-sang',
      nameZh: '照明与电气',
      nameEn: 'Lighting',
      cnTeamCode: 'CN01',
    },
    quoteHistories: [...quotes].sort(
      (a, b) => (b.quotedAt as Date).getTime() - (a.quotedAt as Date).getTime(),
    ),
  };

  const createdTasks: Array<Record<string, unknown>> = [];

  const prismaMock: Record<string, unknown> = {
    $queryRaw: async () => [{ isActive: true }],
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prismaMock),
    sourcingStaffProfile: {
      findMany: async () => [],
      findUnique: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const user = users[where.userId];
        if (!user?.sourcingRole) return null;
        return {
          sourcingRole: user.sourcingRole,
          cnTeamCodes: user.cnTeamCodes ?? [],
          isActive: true,
        };
      }),
    },
    userRole: {
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const user = users[where.userId];
        return (user?.roles ?? []).map((role) => ({ role }));
      }),
    },
    warehouseProductSpec: {
      findMany: jest.fn(async () => [product]),
      count: jest.fn(async () => 1),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === product.id ? product : null,
      ),
      findFirst: jest.fn(async () => ({ id: product.id })),
      create: jest.fn(async () => ({ id: 'wh-prod-new', imageFileIds: [] })),
      update: jest.fn(async () => ({ id: product.id })),
    },
    warehouseSupplier: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string; supplierId?: string } }) => {
        if (where.id) return suppliers.find((s) => s.id === where.id) ?? null;
        if (where.supplierId === 'supplier-entity-1') return suppliers[0];
        return null;
      }),
      findFirst: jest.fn(async ({ where }: { where: { legalNameZh?: string; OR?: unknown[] } }) => {
        if (where.legalNameZh) {
          return suppliers.find((s) => s.legalNameZh === where.legalNameZh) ?? null;
        }
        return suppliers[0];
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'sup-created',
        ...data,
      })),
    },
    warehouseQuoteHistory: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `q-new-${quotes.length + 1}`,
          warehouseSupplier: suppliers[0],
          ...data,
        };
        quotes.push(row);
        return { id: row.id };
      }),
      findFirst: jest.fn(async () => ({ warehouseProductId: product.id })),
    },
    sourcingIntakeSheet: {
      findFirst: jest.fn(async () => ({
        id: 'sheet-101',
        request: { requestNo: 'rfq-101' },
        status: 'CN_QUOTED',
        claimedByVnUserId: 'vn-officer-1',
        requestId: 'rfq-101',
        targetCnTeamCode,
        confirmedCategoryId: product.categoryId,
        normalizedProductNameVi: product.nameVi,
        normalizedProductNameZh: product.nameZh,
        normalizedSpecs: SPECS,
        normalizedUnit: product.defaultUnit,
      })),
      findUnique: jest.fn(async () => ({
        id: 'sheet-101',
        requestId: 'rfq-101',
        targetCnTeamCode,
        confirmedCategory: { cnTeamCode: 'CN01' },
        normalizedProductNameVi: 'Đèn pha LED ngoài trời 200W IP66',
        normalizedProductNameZh: '200W户外防水LED投光灯 IP66',
        confirmedCategoryId: 'cat-lighting',
        normalizedUnit: '套',
        normalizedSpecs: SPECS,
      })),
    },
    cnSourcingTask: {
      findMany: async () => [],
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `cn-task-requote-${createdTasks.length + 1}`, ...data };
        createdTasks.push(row);
        return { id: row.id, teamCode: data.teamCode };
      }),
    },
    exchangeRate: {
      findFirst: jest.fn(async () => ({ rate: new Prisma.Decimal('3600.00000000') })),
    },
    supplier: {
      findUnique: jest.fn(async () => ({
        id: 'supplier-entity-1',
        name: '中山市古镇光耀照明科技有限公司',
        province: '广东省',
        contactName: '陈经理',
        contactPhone: '13800000001',
        contactWechat: 'wx_guangyao',
        taxId: null,
      })),
    },
  };

  const auditMock = { log: jest.fn().mockResolvedValue(undefined) };
  const dataSeparation = new SourcingDataSeparationService(prismaMock as unknown as PrismaService);
  const service = new SourcingWarehouseService(
    prismaMock as unknown as PrismaService,
    dataSeparation,
    auditMock as unknown as AuditService,
    {} as NotificationsService,
  );

  return { service, prismaMock, auditMock, quotes, suppliers, createdTasks };
}

describe('H5.4 — Sourcing Warehouse accumulation & 1-click time-based re-quote', () => {
  const vnOfficer: AccessPayload = {
    sub: 'vn-officer-1',
    email: 'vn.intake@cvc.dev',
    role: 'sales',
    sid: 's-vn',
  };
  const cnTeam1A: AccessPayload = {
    sub: 'cn-team1-a',
    email: 'cn01.a@cvc.dev',
    role: 'sales',
    sid: 's-cn',
  };
  const buyer: AccessPayload = {
    sub: 'buyer-1',
    email: 'buyer@example.com',
    role: 'buyer',
    sid: 's-buyer',
  };

  it('shared fast re-quote template reuses old Chinese specs & only asks today price + lead time', () => {
    const message = buildFastReQuoteTemplate({
      productNameZh: '200W户外防水LED投光灯 IP66',
      supplierNameZh: '中山市古镇光耀照明科技有限公司',
      quantity: 1500,
      unit: '套',
      specs: SPECS,
      imageCount: 3,
      lastQuote: {
        quotedAt: '2026-11-20T02:00:00.000Z',
        quantity: 1000,
        unit: '套',
        unitPriceCny: '35.5000',
        leadTimeDays: 16,
      },
    });

    expect(message.zh).toContain('功率：200W');
    expect(message.zh).toContain('防护等级：IP66');
    expect(message.zh).toContain('1,500 套');
    expect(message.zh).toContain('¥35.5000');
    expect(message.zh).toContain('沿用上次已发送的 3 张样品图');
    expect(message.zh).toContain('当前生产交期');
    expect(message.vi).toContain('Đơn giá CNY mới hôm nay');
    expect(message.vi).toContain('Thời gian giao hàng hiện tại');
  });

  it('lists warehouse products and product detail with every historical supplier and time/quantity price series', async () => {
    const { service } = buildWarehouseHarness();

    const list = await service.searchProducts(vnOfficer, { page: 1, limit: 20 });
    expect(list.total).toBe(1);
    expect(list.items[0].supplierCount).toBe(3);
    expect(list.items[0].quoteCount).toBe(4);
    expect(list.items[0].latestQuote?.unitPriceCny).toBe('34.9');

    const detail = await service.getProductDetail(cnTeam1A, 'wh-prod-led');
    expect(detail.suppliers).toHaveLength(3);
    expect(detail.priceHistory).toHaveLength(4);
    expect(detail.priceHistory.map((row) => row.unitPriceCny)).toEqual([
      '38',
      '36.8',
      '35.5',
      '34.9',
    ]);
    expect(detail.priceHistory[0].quantity).toBe(500);
    expect(detail.summary.unitPriceRangeCny).toEqual({ min: '34.9', max: '38' });

    const serialized = JSON.stringify(detail);
    for (const forbidden of FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN) {
      expect(serialized).not.toContain(`"${forbidden}"`);
    }
    expect(detail.suppliers[0].supplierContactName).toBeTruthy();
  });

  it('J1.3 prevents a CN01 officer from dispatching a warehouse re-quote for CN09', async () => {
    const { service, createdTasks } = buildWarehouseHarness('CN09');
    await expect(
      service.buildAndDispatchReQuote(cnTeam1A, {
        productId: 'wh-prod-led',
        quantity: 1500,
        unit: '套',
        supplierIds: ['sup-a'],
        requestId: 'rfq-101',
        dispatchToCn: true,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(createdTasks).toHaveLength(0);
  });

  it('DoD: 1 click creates a re-quote round for 3 old suppliers using stored specs & images, then dispatches REQUOTE_FAST_TRACK to the right CN team', async () => {
    const { service, createdTasks, auditMock } = buildWarehouseHarness();

    const result = await service.buildAndDispatchReQuote(vnOfficer, {
      productId: 'wh-prod-led',
      quantity: 1500,
      unit: '套',
      supplierIds: ['sup-a', 'sup-b', 'sup-c'],
      requestId: 'rfq-101',
      dispatchToCn: true,
    });

    expect(result.targets).toHaveLength(3);
    expect(result.specificationCount).toBe(2);
    expect(result.imageFileIds).toEqual(['file-sample-1', 'file-sample-2', 'file-sample-3']);
    for (const target of result.targets) {
      expect(target.messageZh).toContain('功率：200W');
      expect(target.messageZh).toContain('防护等级：IP66');
      expect(target.messageZh).toContain('1,500 套');
    }
    expect(result.dispatchedTaskId).toBe('cn-task-requote-1');
    expect(result.dispatchedTeamCode).toBe('CN01');
    expect(createdTasks[0]).toMatchObject({
      requestId: 'rfq-101',
      teamCode: 'CN01',
      taskKind: 'REQUOTE_FAST_TRACK',
      reQuoteContext: {
        productId: 'wh-prod-led',
        quantity: 1500,
        unit: '套',
        supplierIds: ['sup-a', 'sup-b', 'sup-c'],
      },
      dispatchedByVnUserId: 'vn-officer-1',
    });
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'sourcing.warehouse.requote' }),
    );
  });

  it('appends Deal Room final prices as independent immutable history points and never overwrites prior prices', async () => {
    const { service, quotes } = buildWarehouseHarness();
    const before = quotes.length;

    const first = await service.recordDealRoomFinalPrice({
      roomId: 'room-1',
      orderId: 'order-1',
      requestId: 'rfq-101',
      supplierEntityId: null,
      supplierName: '中山市古镇光耀照明科技有限公司',
      offerId: 'offer-1',
      unitPrice: '36.20',
      currency: 'CNY',
      quantity: 900,
      actorUserId: 'buyer-1',
    });
    const second = await service.recordDealRoomFinalPrice({
      roomId: 'room-1',
      orderId: 'order-1',
      requestId: 'rfq-101',
      supplierEntityId: 'supplier-entity-1',
      supplierName: '中山市古镇光耀照明科技有限公司',
      offerId: 'offer-2',
      unitPrice: '129600',
      currency: 'VND',
      quantity: 1500,
      actorUserId: 'buyer-1',
    });

    expect(first.recorded).toBe(true);
    expect(second.recorded).toBe(true);
    expect(
      await service.recordDealRoomFinalPrice({
        roomId: 'room-1',
        orderId: 'order-1',
        requestId: 'rfq-101',
        supplierEntityId: 'ambiguous',
        supplierName: '中山市古镇光耀照明科技有限公司',
        offerId: 'offer-3',
        unitPrice: '36',
        currency: 'CNY',
        quantity: 1500,
        actorUserId: 'buyer-1',
      }),
    ).toEqual({ recorded: false, reason: 'SUPPLIER_LINK_REQUIRED' });
    expect(quotes).toHaveLength(before + 2);
    const appended = quotes.slice(before) as Array<{ unitPriceCny: Prisma.Decimal }>;
    expect(appended[0].unitPriceCny.toString()).toBe('36.2');
    expect(appended[1].unitPriceCny.toString()).toBe('36');
    // Original price points are untouched.
    expect((quotes[0].unitPriceCny as Prisma.Decimal).toString()).toBe('38');
    expect((quotes[1].unitPriceCny as Prisma.Decimal).toString()).toBe('35.5');
  });

  it('blocks buyers from warehouse data and declares Admin/Sales roles on the controller', async () => {
    const { service } = buildWarehouseHarness();
    await expect(service.searchProducts(buyer, { page: 1, limit: 20 })).rejects.toMatchObject({
      status: 403,
    });

    const reflector = new Reflector();
    expect(reflector.get<Role[]>(ROLES_KEY, SourcingWarehouseController)).toEqual([
      Role.Admin,
      Role.Sales,
    ]);
  });
});
