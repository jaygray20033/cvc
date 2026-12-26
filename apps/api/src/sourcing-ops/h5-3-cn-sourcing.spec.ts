jest.mock('./sourcing-write', () => ({
  ...jest.requireActual('./sourcing-write'),
  recordBatch: jest.fn(),
}));
jest.mock('./sourcing-notice', () => ({ mayDeliver: jest.fn().mockResolvedValue(true) }));
import {
  buildFactoryInquiryTemplate,
  buildSuggestedChineseKeywords,
  CN_INDUSTRIAL_CLUSTERS,
  CN_PROVINCES,
  CN_SOURCING_TEAMS,
  CN_TEAM_CODES,
  FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN,
  getClustersForCnTeam,
  Role,
} from '@cvc/shared';
import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';

import type { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { CnSourcingController } from './cn-sourcing.controller';
import { CnSourcingService } from './cn-sourcing.service';
import { SourcingDataSeparationService } from './sourcing-data-separation.service';
import { VnIntakeService } from './vn-intake.service';

function buildCnSourcingHarness() {
  const dispatchedAt = new Date('2026-12-12T09:00:00.000Z');
  const slaDueAt = new Date('2026-12-14T08:00:00.000Z');

  const users: Record<
    string,
    {
      id: string;
      email: string;
      roles: string[];
      sourcingRole: 'VN_INTAKE' | 'VN_INTAKE_LEAD' | 'CN_SOURCING' | 'CN_SOURCING_LEAD' | null;
      cnTeamCodes?: string[];
    }
  > = {
    'vn-officer-1': {
      id: 'vn-officer-1',
      email: 'vn.intake@cvc.dev',
      roles: ['sales', 'vn_intake'],
      sourcingRole: 'VN_INTAKE',
    },
    'cn-team1-a': {
      id: 'cn-team1-a',
      email: 'cn01.a@cvc.dev',
      roles: ['sales', 'cn_sourcing'],
      sourcingRole: 'CN_SOURCING',
      cnTeamCodes: ['CN01'],
    },
    'cn-team1-b': {
      id: 'cn-team1-b',
      email: 'cn01.b@cvc.dev',
      roles: ['sales', 'cn_sourcing'],
      sourcingRole: 'CN_SOURCING',
      cnTeamCodes: ['CN01'],
    },
    'cn-lead-1': {
      id: 'cn-lead-1',
      email: 'cn.lead@cvc.dev',
      roles: ['sales', 'cn_sourcing_lead'],
      sourcingRole: 'CN_SOURCING_LEAD',
      cnTeamCodes: [],
    },
  };

  let intakeStatus = 'SENT_TO_CN';

  const tasksState: Record<
    string,
    {
      id: string;
      intakeSheetId: string;
      requestId: string;
      requestNo: string;
      teamCode: string;
      taskKind: string;
      dispatchedByVnUserId: string;
      dispatchedAt: Date;
      acceptedByCnUserId: string | null;
      acceptedAt: Date | null;
      sourcingChannelsUsed: string[] | null;
      cnResultNotes: string | null;
      completedAt: Date | null;
      productNameVi: string;
      productNameZh: string;
    }
  > = {
    'cn-task-101': {
      id: 'cn-task-101',
      intakeSheetId: 'sheet-101',
      requestId: 'rfq-101',
      requestNo: 'CVC-RFQ-2026-0101',
      teamCode: 'CN01',
      taskKind: 'FULL_SOURCING',
      dispatchedByVnUserId: 'vn-officer-1',
      dispatchedAt,
      acceptedByCnUserId: null,
      acceptedAt: null,
      sourcingChannelsUsed: null,
      cnResultNotes: null,
      completedAt: null,
      productNameVi: 'Đèn pha LED ngoài trời 200W IP66',
      productNameZh: '200W户外防水LED投光灯 IP66',
    },
    'cn-task-202': {
      id: 'cn-task-202',
      intakeSheetId: 'sheet-202',
      requestId: 'rfq-202',
      requestNo: 'CVC-RFQ-2026-0202',
      teamCode: 'CN02',
      taskKind: 'FULL_SOURCING',
      dispatchedByVnUserId: 'vn-officer-1',
      dispatchedAt,
      acceptedByCnUserId: null,
      acceptedAt: null,
      sourcingChannelsUsed: null,
      cnResultNotes: null,
      completedAt: null,
      productNameVi: 'Pin lưu trữ LiFePO4 48V 100Ah',
      productNameZh: '48V 100Ah 磷酸铁锂储能电池',
    },
  };

  const clarifications: Array<{
    id: string;
    cnTaskId: string;
    authorSide: 'VN' | 'CN';
    message: string;
    replyToId: string | null;
    resolvedAt: Date | null;
    createdAt: Date;
  }> = [];

  const warehouseSuppliers: Array<{
    supplier?: {
      status: string;
      deletedAt: null;
      _count: { accounts: number };
      accounts: { status: string }[];
    };
    id: string;
    legalNameZh: string;
    displayNameVi: string | null;
    unifiedSocialCreditCode: string | null;
    province: string | null;
    city: string | null;
    industrialCluster: string | null;
    legalVerificationStatus: string;
    businessLicenseFileId: string | null;
    businessCardFileId: string | null;
  }> = [
    {
      id: 'wh-sup-existing-1',
      supplier: {
        status: 'ACTIVE',
        deletedAt: null,
        _count: { accounts: 1 },
        accounts: [{ status: 'ACTIVE' }],
      },
      legalNameZh: '中山市古镇光耀照明科技有限公司',
      displayNameVi: 'Quang Diệu Lighting Cổ Trấn',
      unifiedSocialCreditCode: '91442000MA5100001A',
      province: '广东省',
      city: '中山市',
      industrialCluster: '古镇灯饰照明产业带',
      legalVerificationStatus: 'VERIFIED',
      businessLicenseFileId: 'file-lic-0',
      businessCardFileId: 'file-card-0',
    },
  ];

  const quoteHistories: Array<{
    id: string;
    cnTaskId: string;
    warehouseSupplierId: string;
    warehouseProductId: string;
    quotedAt: Date;
    quantity: number;
    unit: string;
    unitPriceCny: Prisma.Decimal;
    tieredPrices: unknown;
    moq: number;
    incoterms: string;
    taxIncluded: boolean;
    leadTimeDays: number | null;
    warrantyTerms: string | null;
    specMatchStatus: string;
    specDiffNotes: string | null;
    quoteAttachmentFileIds: unknown;
    sourceNote: string | null;
  }> = [];

  const hydrateCnTaskProjection = (t: (typeof tasksState)[string]) => ({
    id: t.id,
    intakeSheetId: t.intakeSheetId,
    requestId: t.requestId,
    teamCode: t.teamCode,
    taskKind: t.taskKind,
    dispatchedAt: t.dispatchedAt,
    acceptedByCnUserId: t.acceptedByCnUserId,
    acceptedAt: t.acceptedAt,
    sourcingChannelsUsed: t.sourcingChannelsUsed,
    cnResultNotes: t.cnResultNotes,
    completedAt: t.completedAt,
    createdAt: t.dispatchedAt,
    updatedAt: t.acceptedAt ?? t.dispatchedAt,
    intakeSheet: {
      id: t.intakeSheetId,
      requestId: t.requestId,
      status: intakeStatus,
      slaDueAt,
      slaPausedAt: null,
      slaBreached: false,
      normalizedProductNameVi: t.productNameVi,
      normalizedProductNameZh: t.productNameZh,
      confirmedCategoryId: 'cat-lighting',
      confirmedCategory: {
        id: 'cat-lighting',
        name: 'Chiếu sáng & Thiết bị điện',
        slug: 'chieu-sang',
        nameZh: '照明与电气',
        nameEn: 'Lighting',
        cnTeamCode: t.teamCode,
      },
      targetCnTeamCode: t.teamCode,
      normalizedSpecs: [
        { key: 'power', labelVi: 'Công suất', labelZh: '功率', valueVi: '200W', valueZh: '200W' },
        { key: 'ip', labelVi: 'Chống nước', labelZh: '防护等级', valueVi: 'IP66', valueZh: 'IP66' },
      ],
      normalizedQuantity: 1000,
      normalizedUnit: '套',
      internalNotesForCn: '5年质保，中性外箱包装',
      dispatchedToCnAt: t.dispatchedAt,
      createdAt: t.dispatchedAt,
      updatedAt: t.dispatchedAt,
      request: {
        id: t.requestId,
        requestNo: t.requestNo,
        quantityUndetermined: false,
        quantityUnit: '套',
        specFilesProvided: true,
        referenceLinks: ['https://detail.1688.com/offer/sample.html'],
        createdAt: t.dispatchedAt,
        attachments: [],
      },
    },
    clarifications: clarifications.filter((c) => c.cnTaskId === t.id),
    quoteHistories: quoteHistories
      .filter((q) => q.cnTaskId === t.id)
      .map((q) => {
        const sup = warehouseSuppliers.find((s) => s.id === q.warehouseSupplierId)!;
        // Mirror CN_SOURCING_TASK_SELECT: supplier PII/contact fields are never
        // joined into the CN payload (keeps the H5.1 data-separation guard strict).
        return {
          ...q,
          warehouseSupplier: {
            id: sup.id,
            legalNameZh: sup.legalNameZh,
            displayNameVi: sup.displayNameVi,
            unifiedSocialCreditCode: sup.unifiedSocialCreditCode,
            province: sup.province,
            city: sup.city,
            industrialCluster: sup.industrialCluster,
            legalVerificationStatus: sup.legalVerificationStatus,
          },
        };
      }),
  });

  const prismaMock: Record<string, unknown> = {
    fileObject: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({
          id,
          purpose: 'general',
          declaredMime: 'image/png',
          detectedMime: 'image/png',
          sizeBytes: 122,
        })),
      count: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.length,
    },
    cnSourcingTeam: {
      findMany: async () => CN_SOURCING_TEAMS,
      findUnique: async ({ where }: { where: { code: string } }) => ({
        ...CN_SOURCING_TEAMS.find((t) => t.code === where.code),
        isActive: true,
      }),
    },
    $queryRaw: async (sql: TemplateStringsArray) =>
      sql.join('').includes('warehouse_suppliers') ? [] : [{ isActive: true }],

    sourcingStaffProfile: {
      findUnique: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const u = users[where.userId];
        if (!u?.sourcingRole) return null;
        return {
          sourcingRole: u.sourcingRole,
          cnTeamCodes: u.cnTeamCodes ?? [],
          isActive: true,
        };
      }),
    },
    userRole: {
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const u = users[where.userId];
        return (u?.roles ?? []).map((role) => ({ role }));
      }),
    },
    sourcingRequest: {
      findMany: jest.fn(async () => []),
    },
    sourcingIntakeSheet: {
      findFirst: jest.fn().mockResolvedValue({ id: 'sheet-101' }),
      updateMany: jest.fn(async ({ data }: { data: { status: string } }) => {
        intakeStatus = data.status;
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }: { data: { status?: string } }) => {
        if (data.status) intakeStatus = data.status;
        return { id: 'sheet-101', status: intakeStatus };
      }),
      findUnique: jest.fn(async () => ({
        id: 'sheet-101',
        requestId: 'rfq-101',
        status: intakeStatus,
        claimedByVnUserId: 'vn-officer-1',
        claimedAt: dispatchedAt,
        slaDueAt,
        slaPausedAt: null,
        slaPausedTotalMs: 0,
        slaBreached: false,
        normalizedProductNameVi: tasksState['cn-task-101'].productNameVi,
        normalizedProductNameZh: tasksState['cn-task-101'].productNameZh,
        confirmedCategoryId: 'cat-lighting',
        confirmedCategory: null,
        targetCnTeamCode: 'CN01',
        normalizedSpecs: [],
        normalizedQuantity: 1000,
        normalizedUnit: '套',
        internalNotesForCn: null,
        checklistState: {
          hasClearProductAndCategory: true,
          hasSufficientSpecsOrSample: true,
          hasConfirmedPurchaseDemand: true,
          hasReviewedFiles: true,
          hasProtectedCustomerData: true,
        },
        dispatchedToCnAt: dispatchedAt,
        proposalsPublishedAt: null,
        claimedByVnUser: {
          id: 'vn-officer-1',
          email: 'vn.intake@cvc.dev',
          profile: { displayName: 'VN Officer' },
        },
        contactLogs: [],
        cnTasks: [
          {
            ...tasksState['cn-task-101'],
            clarifications,
          },
        ],
        request: {
          id: 'rfq-101',
          requestNo: 'CVC-RFQ-2026-0101',
          workflow: 'STANDARD',
          status: 'OPEN',
          deletedAt: null,
          createdAt: dispatchedAt,
          productName: 'Đèn pha LED 200W',
          title: 'Đèn pha LED 200W',
          content: null,
          categoryId: 'cat-lighting',
          category: null,
          categoryUnknownByCustomer: false,
          categoryBreadcrumbSnapshot: null,
          specFilesProvided: false,
          structuredSpecs: [],
          additionalRequirements: null,
          referenceLinks: [],
          attachments: [],
          quantity: 1000,
          quantityUndetermined: false,
          quantityUnit: '套',
          targetUnitPrice: null,
          targetPrice: null,
          targetCurrency: 'VND',
          market: 'Vietnam',
          expiresAt: null,
          customerEntityType: 'BUSINESS',
          companyName: 'Cong ty TNHH Anh Sang Viet Secret',
          contactFullName: 'Secret Buyer Name',
          contactName: 'Secret Buyer Name',
          contactPhone: '0909888777',
          contactZalo: 'secret_buyer_zalo',
          contactEmail: 'secret@anhsangviet.vn',
          preferredReplyChannels: ['ZALO'],
          customerOriginalPayload: {},
          buyer: {
            id: 'buyer-1',
            email: 'secret@anhsangviet.vn',
            phone: '0909888777',
            profile: { displayName: 'Secret Buyer' },
          },
        },
      })),
    },
    sourcingRevision: { findFirst: async () => null },
    sourcingContactFile: { findMany: async () => [] },
    cnSourcingTask: {
      findMany: jest.fn(async ({ where }: { where?: { teamCode?: string | { in: string[] } } }) => {
        const all = Object.values(tasksState);
        const filtered = all.filter((t) => {
          if (!where?.teamCode) return true;
          if (typeof where.teamCode === 'string') return t.teamCode === where.teamCode;
          return where.teamCode.in.includes(t.teamCode);
        });
        return filtered.map(hydrateCnTaskProjection);
      }),
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { id: string; requestId?: string; teamCode?: { in: string[] } };
        }) => {
          const found = tasksState[where.id];
          if (!found) return null;
          if (where.requestId && found.requestId !== where.requestId) return null;
          if (where.teamCode && !where.teamCode.in.includes(found.teamCode)) return null;
          return hydrateCnTaskProjection(found);
        },
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const found = tasksState[where.id];
        if (!found) return null;
        return {
          ...found,
          updatedAt: found.acceptedAt ?? found.dispatchedAt,
          intakeSheet: {
            id: found.intakeSheetId,
            status: intakeStatus,
            claimedByVnUserId: 'vn-officer-1',
            normalizedProductNameVi: found.productNameVi,
            normalizedProductNameZh: found.productNameZh,
            confirmedCategoryId: 'cat-lighting',
            normalizedSpecs: [{ key: 'power', labelVi: 'Công suất', valueVi: '200W' }],
            normalizedUnit: '套',
            request: {
              requestNo: found.requestNo,
              quantityUnit: '套',
            },
          },
        };
      }),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; acceptedByCnUserId: null };
          data: { acceptedByCnUserId: string; acceptedAt: Date; completedAt?: Date };
        }) => {
          const found = tasksState[where.id];
          if (data.completedAt && found && !found.completedAt) {
            found.completedAt = data.completedAt;
            return { count: 1 };
          }
          if (!found || found.acceptedByCnUserId !== null) return { count: 0 };
          found.acceptedByCnUserId = data.acceptedByCnUserId;
          found.acceptedAt = data.acceptedAt;
          return { count: 1 };
        },
      ),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const found = tasksState[where.id];
          Object.assign(found, data);
          return found;
        },
      ),
    },
    cnSourcingClarification: {
      findFirst: jest.fn().mockResolvedValue({ id: 'clarification' }),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            cnTaskId: string;
            authorSide: 'VN' | 'CN';
            message: string;
            replyToId: string | null;
            resolvedAt?: Date | null;
          };
        }) => {
          const row = {
            id: `cl-${clarifications.length + 1}`,
            cnTaskId: data.cnTaskId,
            authorSide: data.authorSide,
            message: data.message,
            replyToId: data.replyToId,
            resolvedAt: data.resolvedAt ?? null,
            createdAt: new Date(),
          };
          clarifications.push(row);
          return row;
        },
      ),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    warehouseProductSpec: {
      findMany: jest.fn(async () => []),
      findFirst: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'wh-prod-200w' })),
    },
    warehouseSupplier: {
      findMany: jest.fn(async () => warehouseSuppliers),
      findUnique: jest.fn(
        async ({ where }: { where: { id: string } }) =>
          warehouseSuppliers.find((s) => s.id === where.id) ?? null,
      ),
      findFirst: jest.fn(async () => null),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            legalNameZh: string;
            displayNameVi: string | null;
            unifiedSocialCreditCode: string | null;
            province: string | null;
            city: string | null;
            industrialCluster: string | null;
            legalVerificationStatus: string;
            businessLicenseFileId: string | null;
            businessCardFileId: string | null;
          };
        }) => {
          const created = {
            id: `wh-sup-new-${warehouseSuppliers.length + 1}`,
            ...data,
          };
          warehouseSuppliers.push(created);
          return created;
        },
      ),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const target = warehouseSuppliers.find((s) => s.id === where.id)!;
          Object.assign(target, data);
          return target;
        },
      ),
    },
    warehouseQuoteHistory: {
      findMany: jest.fn(async () => []),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            cnTaskId: string;
            warehouseSupplierId: string;
            warehouseProductId: string;
            quotedAt: Date;
            quantity: number;
            unit: string;
            unitPriceCny: Prisma.Decimal;
            tieredPrices?: unknown;
            moq: number;
            incoterms: string;
            taxIncluded: boolean;
            leadTimeDays: number | null;
            warrantyTerms: string | null;
            specMatchStatus: string;
            specDiffNotes: string | null;
            quoteAttachmentFileIds?: unknown;
            sourceNote: string | null;
          };
        }) => {
          const created = {
            id: `wh-quote-${quoteHistories.length + 1}`,
            ...data,
            tieredPrices: data.tieredPrices ?? [],
            quoteAttachmentFileIds: data.quoteAttachmentFileIds ?? [],
          };
          quoteHistories.push(created);
          return created;
        },
      ),
    },
    $transaction: jest.fn(async (arg: unknown): Promise<unknown> => {
      if (typeof arg === 'function') {
        return (arg as (tx: Record<string, unknown>) => Promise<unknown>)(prismaMock);
      }
      if (Array.isArray(arg)) {
        return Promise.all(arg);
      }
      return undefined;
    }),
  };

  const auditMock = { log: jest.fn().mockResolvedValue(undefined) };
  const emit = jest.fn().mockResolvedValue(undefined);
  const notificationsMock = {
    emit,
    stage:
      async (_tx: unknown, ...args: unknown[]) =>
      () =>
        emit(...args),
  };
  const realtimeMock = { toUser: jest.fn() };

  const dataSeparation = new SourcingDataSeparationService(prismaMock as unknown as PrismaService);
  const cnService = new CnSourcingService(
    prismaMock as unknown as PrismaService,
    dataSeparation,
    auditMock as unknown as AuditService,
    notificationsMock as unknown as NotificationsService,
    realtimeMock as unknown as RealtimeService,
  );
  const vnService = new VnIntakeService(
    prismaMock as unknown as PrismaService,
    dataSeparation,
    auditMock as unknown as AuditService,
    notificationsMock as unknown as NotificationsService,
    realtimeMock as unknown as RealtimeService,
  );

  return {
    tasksState,
    warehouseSuppliers,
    quoteHistories,
    notificationsMock,
    realtimeMock,
    cnService,
    vnService,
  };
}

describe('H5.3 — China 9-Industry Sourcing Portal, 31-Province Directory, Clarifications & 3-Option Quote Submission', () => {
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
    sid: 's-cn1a',
  };
  const cnTeam1B: AccessPayload = {
    sub: 'cn-team1-b',
    email: 'cn01.b@cvc.dev',
    role: 'sales',
    sid: 's-cn1b',
  };
  const cnLead: AccessPayload = {
    sub: 'cn-lead-1',
    email: 'cn.lead@cvc.dev',
    role: 'sales',
    sid: 's-cnlead',
  };

  it('provides all 31 Mainland China provincial divisions, clusters for every CN01..CN09 team, and PII-free inquiry scripts', () => {
    expect(CN_PROVINCES).toHaveLength(31);
    expect(CN_PROVINCES.filter((p) => p.region === 'EAST_CENTRAL')).toHaveLength(15);
    expect(CN_PROVINCES.filter((p) => p.region === 'WEST_NORTHEAST')).toHaveLength(16);

    for (const code of CN_TEAM_CODES) {
      const clusters = getClustersForCnTeam(code);
      expect(clusters.length).toBeGreaterThanOrEqual(1);
    }
    expect(CN_INDUSTRIAL_CLUSTERS.some((c) => c.clusterZh.includes('古镇'))).toBe(true);

    const kw = buildSuggestedChineseKeywords({
      productNameZh: '200W LED投光灯',
      specs: [{ key: 'ip', labelVi: 'IP', valueVi: 'IP66', valueZh: 'IP66' }],
      topClusterCityZh: '中山市',
    });
    expect(kw).toEqual(
      expect.arrayContaining([
        '200W LED投光灯',
        '200W LED投光灯 IP66',
        '中山市 200W LED投光灯 厂家',
      ]),
    );

    const tpl = buildFactoryInquiryTemplate({
      productNameZh: '200W LED投光灯',
      quantity: 1000,
      unit: '套',
    });
    expect(tpl.zh).toContain('营业执照');
    expect(tpl.zh).toContain('1000 套');
  });

  it('declares @Roles(Role.Admin, Role.Sales) on CnSourcingController and enforces team scoping (CN01 cannot see CN02) with zero customer PII', async () => {
    const reflector = new Reflector();
    expect(reflector.get<Role[]>(ROLES_KEY, CnSourcingController)).toEqual([
      Role.Admin,
      Role.Sales,
    ]);

    const { cnService } = buildCnSourcingHarness();

    // VN-only intake officer cannot access CN Sourcing Portal
    await expect(
      cnService.getDashboardAndQueue(vnOfficer, {
        stage: 'ALL',
        mineOnly: false,
        page: 1,
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // CN01 officer only sees CN01 task (not CN02)
    const cn1Queue = await cnService.getDashboardAndQueue(cnTeam1A, {
      stage: 'ALL',
      mineOnly: false,
      page: 1,
      limit: 20,
    });
    expect(cn1Queue.items).toHaveLength(1);
    expect(cn1Queue.items[0].teamCode).toBe('CN01');
    const query = { stage: 'DUE_SOON' as const, mineOnly: false, page: 1, limit: 20 };
    const soon = await cnService.getDashboardAndQueue(
      cnTeam1A,
      query,
      new Date('2026-12-14T02:00:00Z'),
    );
    expect(soon.kpis.dueSoonCount).toBe(1);
    expect(soon.items.map((item) => item.teamCode)).toEqual(['CN01']);
    const overdue = await cnService.getDashboardAndQueue(
      cnTeam1A,
      query,
      new Date('2026-12-14T09:00:00Z'),
    );
    expect(overdue.total).toBe(0);

    // CN01 officer trying to open CN02 task receives 403 Forbidden
    await expect(cnService.getTaskDetail(cnTeam1A, 'cn-task-202')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // CN Sourcing Lead sees both CN01 and CN02 tasks
    const leadQueue = await cnService.getDashboardAndQueue(cnLead, {
      stage: 'ALL',
      mineOnly: false,
      page: 1,
      limit: 20,
    });
    expect(leadQueue.items).toHaveLength(2);

    // Verify 0 customer PII keys in CN task detail
    const detail = await cnService.getTaskDetail(cnTeam1A, 'cn-task-101');
    const serialized = JSON.stringify(detail);
    for (const forbidden of FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN) {
      expect(serialized).not.toContain(`"${forbidden}"`);
    }
    expect(serialized).not.toContain('0909888777');
    expect(serialized).not.toContain('secret@anhsangviet.vn');
  });

  it('records acceptedAt independently of dispatchedAt with atomic race protection (409) and supports realtime CN <-> VN technical clarifications', async () => {
    const { cnService, vnService, realtimeMock } = buildCnSourcingHarness();
    const acceptTime = new Date('2026-12-12T10:35:00.000Z');

    const race = await Promise.allSettled([
      cnService.acceptTask(cnTeam1A, 'cn-task-101', acceptTime),
      cnService.acceptTask(cnTeam1B, 'cn-task-101', acceptTime),
    ]);

    const fulfilled = race.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof cnService.acceptTask>>> =>
        r.status === 'fulfilled',
    );
    const rejected = race.filter((r): r is PromiseRejectedResult => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);

    const acceptedTask = fulfilled[0].value.task;
    expect(acceptedTask.acceptedAt?.toISOString()).toBe('2026-12-12T10:35:00.000Z');
    expect(acceptedTask.dispatchedAt.toISOString()).toBe('2026-12-12T09:00:00.000Z');
    expect(acceptedTask.intakeStatus).toBe('CN_ACCEPTED');

    // CN asks clarification to VN
    const afterAsk = await cnService.askClarificationToVn(cnTeam1A, 'cn-task-101', {
      message: '请问色温必须是 3000K 暖黄光还是 6500K 正白光？',
    });
    expect(afterAsk.task.clarifications).toHaveLength(1);
    expect(realtimeMock.toUser).toHaveBeenCalledWith(
      'vn-officer-1',
      'sourcing.clarification',
      expect.objectContaining({ taskId: 'cn-task-101', authorSide: 'CN' }),
    );

    // VN reply with accidental customer PII is rejected (422)
    await expect(
      vnService.replyClarificationToCn(vnOfficer, 'rfq-101', {
        cnTaskId: 'cn-task-101',
        message: 'Gọi trực tiếp khách số 0909888777 nhé',
        markResolved: true,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // Clean VN technical reply succeeds and notifies CN officer
    await vnService.replyClarificationToCn(vnOfficer, 'rfq-101', {
      cnTaskId: 'cn-task-101',
      message: 'Đã xác nhận: Ánh sáng vàng ấm 3000K chuẩn IP66.',
      replyToId: afterAsk.task.clarifications[0].id,
      markResolved: true,
    });
    expect(realtimeMock.toUser).toHaveBeenCalledWith(
      acceptedTask.acceptedByCnUserId,
      'sourcing.clarification',
      expect.objectContaining({ taskId: 'cn-task-101', authorSide: 'VN' }),
    );
  });

  it('DoD: submits 3 vetted supplier options (existing warehouse + 2 new factories with 营业执照 legal profiles & CNY quotes) in 1 ticket', async () => {
    const { cnService, warehouseSuppliers, quoteHistories, notificationsMock } =
      buildCnSourcingHarness();
    const tAccept = new Date('2026-12-12T10:15:00.000Z');
    const tSubmit = new Date('2026-12-12T14:20:00.000Z');

    await cnService.acceptTask(cnTeam1A, 'cn-task-101', tAccept);

    const submitted = await cnService.submitResultsToVn(
      cnTeam1A,
      'cn-task-101',
      {
        sourcingChannelsUsed: ['INTERNAL_DB', '1688', 'INDUSTRIAL_CLUSTER'],
        cnResultNotes: '已核验古镇3家源头灯具工厂，营业执照与18位信用代码均齐全。',
        options: [
          {
            existingWarehouseSupplierId: 'wh-sup-existing-1',
            legalVerificationConfirmed: true,
            companyType: 'MANUFACTURER',
            companyAddress: '古镇 12',
            mainProducts: 'LED',
            contactName: '王',
            province: '广东',
            city: '中山',
            contactWechat: 'wx-test',
            sourceChannel: 'INTERNAL_DB',
            manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
            fulfillment: {
              sample: { available: true },
              packaging: { available: true },
              documents: { available: true },
            },
            deliveryPlace: 'Shanghai',
            preliminaryPayment: { mode: 'UNCONFIRMED' },
            validUntil: '2099-12-31',
            unitPriceCny: '82.00',
            quantity: 1000,
            unit: '套',
            moq: 200,
            incoterms: 'EXW',
            taxIncluded: true,
            leadTimeDays: 14,
            warrantyTerms: '质保5年',
            product: {
              title: '灯具',
              brand: '',
              values: ['200W'],
              confirmed: true,
              link: '',
              alternative: '200W LED',
              files: [{ group: 'photo', id: 'product-photo', name: 'lamp.png' }],
            },
            specMatchStatus: 'EXACT_MATCH',
            quoteAttachmentFileIds: ['file-quote-a'],
          },
          {
            legalNameZh: '中山市古镇星辉照明电器有限公司',
            unifiedSocialCreditCode: '91442000MA5288881X',
            province: '广东省',
            city: '中山市',
            industrialCluster: '古镇灯饰照明产业带',
            source1688Url: 'https://xinghui.1688.com',
            contactName: '陈经理',
            contactWechat: 'wx_xinghui_led',
            businessLicenseFileId: 'file-lic-b',
            businessCardFileId: 'file-card-b',
            legalVerificationConfirmed: true,
            companyType: 'MANUFACTURER',
            companyAddress: '古镇 12',
            mainProducts: 'LED',
            sourceChannel: '1688',
            manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
            fulfillment: {
              sample: { available: true },
              packaging: { available: true },
              documents: { available: true },
            },
            deliveryPlace: 'Shanghai',
            preliminaryPayment: { mode: 'UNCONFIRMED' },
            validUntil: '2099-12-31',
            unitPriceCny: '79.50',
            tieredPrices: [
              { minQty: 500, maxQty: 999, unitPriceCny: '81.00' },
              { minQty: 1000, maxQty: null, unitPriceCny: '79.50' },
            ],
            quantity: 1000,
            unit: '套',
            moq: 500,
            incoterms: 'EXW',
            taxIncluded: false,
            leadTimeDays: 16,
            warrantyTerms: '质保5年，免费配防水接头',
            product: {
              title: '灯具',
              brand: '',
              values: ['200W'],
              confirmed: true,
              link: '',
              alternative: '200W LED',
              files: [{ group: 'photo', id: 'product-photo', name: 'lamp.png' }],
            },
            specMatchStatus: 'EXACT_MATCH',
            quoteAttachmentFileIds: ['file-photo-b1', 'file-quote-b2'],
          },
          {
            legalNameZh: '中山市古镇宏达光电制造厂',
            unifiedSocialCreditCode: '91442000MA5399992Y',
            province: '广东省',
            city: '中山市',
            industrialCluster: '古镇灯饰照明产业带',
            businessLicenseFileId: 'file-lic-c',
            businessCardFileId: 'file-card-c',
            legalVerificationConfirmed: true,
            companyType: 'MANUFACTURER',
            companyAddress: '古镇 12',
            mainProducts: 'LED',
            contactName: '王',
            contactWechat: 'wx-test',
            sourceChannel: 'INDUSTRIAL_CLUSTER',
            manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
            fulfillment: {
              sample: { available: true },
              packaging: { available: true },
              documents: { available: true },
            },
            deliveryPlace: 'Shanghai',
            preliminaryPayment: { mode: 'UNCONFIRMED' },
            validUntil: '2099-12-31',
            unitPriceCny: '76.00',
            quantity: 1000,
            unit: '套',
            moq: 300,
            incoterms: 'FOB',
            taxIncluded: true,
            leadTimeDays: 18,
            warrantyTerms: '质保5年',
            product: {
              title: '灯具',
              brand: '',
              values: ['190W'],
              confirmed: true,
              link: '',
              alternative: '200W LED',
              files: [{ group: 'photo', id: 'product-photo', name: 'lamp.png' }],
            },
            specMatchStatus: 'MINOR_DIFF',
            specDiffNotes: '光通量实测为 19000lm（需求 20000lm），压铸铝外壳 IP66 与 5年质保一致。',
            quoteAttachmentFileIds: ['file-quote-c1'],
          },
        ],
      },
      tSubmit,
    );

    expect(submitted.task.intakeStatus).toBe('CN_QUOTED');
    expect(submitted.task.completedAt?.toISOString()).toBe('2026-12-12T14:20:00.000Z');
    expect(submitted.task.submittedQuotes).toHaveLength(3);
    expect(quoteHistories).toHaveLength(3);
    expect(submitted.task.submittedQuotes.map((q) => q.sourceChannel).sort()).toEqual([
      '1688',
      'INDUSTRIAL_CLUSTER',
      'INTERNAL_DB',
    ]);
    // 1 pre-existing + 2 newly created warehouse suppliers
    expect(warehouseSuppliers).toHaveLength(3);
    expect(notificationsMock.emit).toHaveBeenCalledWith(
      'sourcing.cn_results_submitted',
      'vn-officer-1',
      expect.objectContaining({
        requestNo: 'CVC-RFQ-2026-0101',
        teamCode: 'CN01',
        optionCount: 3,
      }),
    );
  });
});
