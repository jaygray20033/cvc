jest.mock('./sourcing-write', () => ({
  ...jest.requireActual('./sourcing-write'),
  recordBatch: jest.fn(),
}));
import {
  CN_SOURCING_TEAMS,
  EMPTY_INTAKE_CHECKLIST,
  FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN,
  Role,
} from '@cvc/shared';
import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma, PrismaClient } from '@prisma/client';

import type { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { AdminSourcingController } from '../sourcing/admin-sourcing.controller';
import type { SourcingRequestsService } from '../sourcing/sourcing-requests.service';
import { SourcingDataSeparationService } from './sourcing-data-separation.service';
import { VnIntakeController } from './vn-intake.controller';
import { VnIntakeService } from './vn-intake.service';

interface InMemoryIntakeState {
  sheet: {
    id: string;
    requestId: string;
    status: string;
    claimedByVnUserId: string | null;
    claimedAt: Date | null;
    slaDueAt: Date;
    slaPausedAt: Date | null;
    slaPausedTotalMs: number;
    slaBreached: boolean;
    normalizedProductNameVi: string | null;
    normalizedProductNameZh: string | null;
    confirmedCategoryId: string | null;
    targetCnTeamCode: string | null;
    normalizedSpecs: unknown;
    normalizedQuantity: number | null;
    normalizedUnit: string | null;
    internalNotesForCn: string | null;
    checklistState: unknown;
    dispatchedToCnAt: Date | null;
    proposalsPublishedAt: Date | null;
  };
  assignedToId: string | null;
  contactLogs: Array<{
    id: string;
    intakeSheetId: string;
    channel: string;
    staffUserId: string;
    contactedAt: Date;
    summary: string;
  }>;
  cnTasks: Array<{
    id: string;
    intakeSheetId: string;
    requestId: string;
    teamCode: string;
    taskKind: string;
    dispatchedByVnUserId: string | null;
    dispatchedAt: Date;
    acceptedByCnUserId: string | null;
    acceptedAt: Date | null;
    completedAt: Date | null;
  }>;
}

function buildStatefulVnIntakeHarness() {
  const baseCreated = new Date('2026-12-12T08:00:00.000Z');
  const baseDue = new Date('2026-12-14T08:00:00.000Z');

  const users: Record<
    string,
    {
      id: string;
      email: string;
      status: string;
      phone: string | null;
      displayName: string;
      roles: string[];
      sourcingRole: 'VN_INTAKE' | 'VN_INTAKE_LEAD' | 'CN_SOURCING' | 'CN_SOURCING_LEAD' | null;
      cnTeamCodes?: string[];
    }
  > = {
    'vn-staff-a': {
      id: 'vn-staff-a',
      email: 'vn.a@cvc.dev',
      status: 'ACTIVE',
      phone: null,
      displayName: 'Nguyen Van A',
      roles: ['sales', 'vn_intake'],
      sourcingRole: 'VN_INTAKE',
    },
    'vn-staff-b': {
      id: 'vn-staff-b',
      email: 'vn.b@cvc.dev',
      status: 'ACTIVE',
      phone: null,
      displayName: 'Tran Thi B',
      roles: ['sales', 'vn_intake'],
      sourcingRole: 'VN_INTAKE',
    },
    'vn-lead-1': {
      id: 'vn-lead-1',
      email: 'vn.lead@cvc.dev',
      status: 'ACTIVE',
      phone: null,
      displayName: 'Le Truong Nhom VN',
      roles: ['sales', 'vn_intake_lead'],
      sourcingRole: 'VN_INTAKE_LEAD',
    },
    'cn-staff-1': {
      id: 'cn-staff-1',
      email: 'cn.lighting@cvc.dev',
      status: 'ACTIVE',
      phone: null,
      displayName: 'Zhang Wei',
      roles: ['sales', 'cn_sourcing'],
      sourcingRole: 'CN_SOURCING',
      cnTeamCodes: ['CN01'],
    },
    'buyer-secret-1': {
      id: 'buyer-secret-1',
      email: 'ceo@minhphat-trading.vn',
      status: 'ACTIVE',
      phone: '0909888777',
      displayName: 'Pham Minh Phat',
      roles: ['buyer'],
      sourcingRole: null,
    },
  };

  const categories: Record<
    string,
    {
      id: string;
      parentId: null;
      name: string;
      slug: string;
      nameZh: string;
      nameEn: string;
      cnTeamCode: string;
    }
  > = {
    'cat-lighting': {
      id: 'cat-lighting',
      parentId: null,
      name: 'Chiếu sáng & Đèn LED',
      slug: 'chieu-sang-den-led',
      nameZh: '照明与灯具',
      nameEn: 'Lighting & LED',
      cnTeamCode: 'CN01',
    },
    'cat-solar': {
      id: 'cat-solar',
      parentId: null,
      name: 'Pin & Năng lượng mới',
      slug: 'pin-nang-luong-moi',
      nameZh: '电池与新能源',
      nameEn: 'Battery & New Energy',
      cnTeamCode: 'CN02',
    },
  };

  const customerOriginalFrozen = {
    productName: 'Đèn pha LED năng lượng mặt trời 100W',
    contactPhone: '0909888777',
    contactZalo: 'minhphat_zalo_vip',
    companyName: 'Cong ty TNHH Thuong Mai Minh Phat',
  };

  const state: InMemoryIntakeState = {
    sheet: {
      id: 'sheet-101',
      requestId: 'rfq-101',
      status: 'NEW',
      claimedByVnUserId: null,
      claimedAt: null,
      slaDueAt: baseDue,
      slaPausedAt: null,
      slaPausedTotalMs: 0,
      slaBreached: false,
      normalizedProductNameVi: 'Đèn pha LED năng lượng mặt trời 100W',
      normalizedProductNameZh: null,
      confirmedCategoryId: null,
      targetCnTeamCode: null,
      normalizedSpecs: [
        { key: 'power', labelVi: 'Công suất', labelZh: '功率', valueVi: '100W', valueZh: '100W' },
      ],
      normalizedQuantity: 500,
      normalizedUnit: 'Bộ',
      internalNotesForCn: null,
      checklistState: { ...EMPTY_INTAKE_CHECKLIST },
      dispatchedToCnAt: null,
      proposalsPublishedAt: null,
    },
    assignedToId: null,
    contactLogs: [],
    cnTasks: [],
  };

  const hydrateSheetRecord = () => {
    const claimer = state.sheet.claimedByVnUserId ? users[state.sheet.claimedByVnUserId] : null;
    const cat = state.sheet.confirmedCategoryId
      ? categories[state.sheet.confirmedCategoryId]
      : null;
    const buyer = users['buyer-secret-1'];

    return {
      updatedAt: new Date(),
      ...state.sheet,
      claimedByVnUser: claimer
        ? { id: claimer.id, email: claimer.email, profile: { displayName: claimer.displayName } }
        : null,
      confirmedCategory: cat,
      contactLogs: state.contactLogs.map((l) => ({
        ...l,
        staffUser: {
          id: l.staffUserId,
          email: users[l.staffUserId]?.email ?? 'staff@cvc.dev',
          profile: { displayName: users[l.staffUserId]?.displayName ?? null },
        },
      })),
      cnTasks: state.cnTasks.map((t) => ({ ...t, clarifications: [] })),
      request: {
        id: 'rfq-101',
        requestNo: 'CVC-RFQ-2026-0101',
        workflow: 'STANDARD',
        status: 'OPEN',
        assignedToId: state.assignedToId,
        deletedAt: null,
        createdAt: baseCreated,
        productName: customerOriginalFrozen.productName,
        title: customerOriginalFrozen.productName,
        content: 'Cần vỏ nhôm đúc chống nước ngoài trời IP66',
        categoryId: null,
        category: null,
        categoryUnknownByCustomer: true,
        categoryBreadcrumbSnapshot: null,
        specFilesProvided: true,
        structuredSpecs: [{ label: 'Công suất', value: '100W' }],
        additionalRequirements: 'In logo OEM trên thân đèn',
        referenceLinks: ['https://example.com/ref-solar-lamp'],
        quantity: 500,
        quantityUndetermined: false,
        quantityUnit: 'Bộ',
        targetUnitPrice: new Prisma.Decimal('420000'),
        targetPrice: new Prisma.Decimal('420000'),
        targetCurrency: 'VND',
        market: 'Việt Nam',
        expiresAt: null,
        customerEntityType: 'BUSINESS',
        companyName: customerOriginalFrozen.companyName,
        contactFullName: 'Pham Minh Phat',
        contactName: 'Pham Minh Phat',
        contactPhone: customerOriginalFrozen.contactPhone,
        contactZalo: customerOriginalFrozen.contactZalo,
        contactEmail: 'ceo@minhphat-trading.vn',
        preferredReplyChannels: ['ZALO', 'PHONE'],
        customerOriginalPayload: { ...customerOriginalFrozen },
        buyer: {
          id: buyer.id,
          email: buyer.email,
          phone: buyer.phone,
          profile: { displayName: buyer.displayName },
        },
        attachments: [
          {
            id: 'att-1',
            fileObjectId: 'file-spec-1',
            kind: 'SPEC_DOCUMENT',
            sortIndex: 0,
            fileObject: {
              id: 'file-spec-1',
              s3Key: 'rfq/spec-100w.pdf',
              declaredMime: 'application/pdf',
              sizeBytes: 124000,
            },
          },
        ],
      },
    };
  };

  const prismaMock: Record<string, unknown> = {
    cnSourcingTeam: {
      findMany: async () => CN_SOURCING_TEAMS,
      findUnique: async ({ where }: { where: { code: string } }) => ({
        ...CN_SOURCING_TEAMS.find((t) => t.code === where.code),
        isActive: true,
      }),
    },
    $queryRaw: async () => [{ isActive: true }],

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
      findMany: jest.fn(async () => [
        {
          userId: 'cn-staff-1',
          sourcingRole: 'CN_SOURCING',
          cnTeamCodes: ['CN01'],
          isActive: true,
        },
      ]),
    },
    userRole: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const u = users[where.userId];
        return (u?.roles ?? []).map((role) => ({ role }));
      }),
    },
    user: {
      findMany: jest.fn(async () =>
        Object.values(users)
          .filter((u) => u.id !== 'buyer-secret-1')
          .map((u) => ({
            id: u.id,
            email: u.email,
            profile: { displayName: u.displayName },
            userRoles: u.roles.map((r) => ({ role: r })),
            sourcingStaffProfile: u.sourcingRole
              ? { sourcingRole: u.sourcingRole, isActive: true }
              : null,
          })),
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const u = users[where.id];
        if (!u) return null;
        return {
          id: u.id,
          email: u.email,
          status: u.status,
          userRoles: u.roles.map((r) => ({ role: r })),
          sourcingStaffProfile: u.sourcingRole
            ? { sourcingRole: u.sourcingRole, isActive: true }
            : null,
        };
      }),
    },
    category: {
      findMany: jest.fn(async () => Object.values(categories)),
      findFirst: jest.fn(
        async ({ where }: { where: { id: string } }) => categories[where.id] ?? null,
      ),
      findUnique: jest.fn(
        async ({ where }: { where: { id: string } }) => categories[where.id] ?? null,
      ),
    },
    sourcingRequest: {
      findMany: jest.fn(async () => []),
      update: jest.fn(async ({ data }: { data: { assignedToId: string } }) => {
        state.assignedToId = data.assignedToId;
        return { id: 'rfq-101', assignedToId: state.assignedToId };
      }),
    },
    auditLog: { findMany: async () => [] },
    sourcingRequestAttachment: { findMany: async () => [] },
    sourcingContactFile: { findMany: async () => [] },
    sourcingRevision: { findFirst: async () => null },
    sourcingIntakeSheet: {
      groupBy: jest.fn(async () => []),
      findMany: jest.fn(async () => [hydrateSheetRecord()]),
      findUnique: jest.fn(async ({ where }: { where: { requestId?: string; id?: string } }) => {
        if (where.requestId && where.requestId !== state.sheet.requestId) return null;
        if (where.id && where.id !== state.sheet.id) return null;
        return hydrateSheetRecord();
      }),
      findUniqueOrThrow: async () => hydrateSheetRecord(),
      // Atomic single-statement lock check mirroring SQL `WHERE requestId = ? AND claimedByVnUserId IS NULL`
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: {
            requestId?: string;
            id?: string;
            claimedByVnUserId: string | null;
            status?: string;
          };
          data: Partial<InMemoryIntakeState['sheet']>;
        }) => {
          if (where.requestId !== state.sheet.requestId && where.id !== state.sheet.id)
            return { count: 0 };
          if (state.sheet.claimedByVnUserId !== where.claimedByVnUserId) return { count: 0 };
          if (where.status && state.sheet.status !== where.status) return { count: 0 };
          Object.assign(state.sheet, data);
          return { count: 1 };
        },
      ),
      update: jest.fn(async ({ data }: { data: Partial<InMemoryIntakeState['sheet']> }) => {
        Object.assign(state.sheet, data);
        return hydrateSheetRecord();
      }),
    },
    sourcingCustomerContactLog: {
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            intakeSheetId: string;
            channel: string;
            staffUserId: string;
            contactedAt: Date;
            summary: string;
          };
        }) => {
          const row = { id: `log-${state.contactLogs.length + 1}`, ...data };
          state.contactLogs.unshift(row);
          return row;
        },
      ),
    },
    warehouseProductSpec: {
      findMany: jest.fn(async () => [
        {
          id: 'wh-prod-1',
          categoryId: 'cat-lighting',
          nameVi: 'Đèn pha LED năng lượng mặt trời 100W nhôm đúc',
          nameZh: '100W压铸铝太阳能投光灯',
          canonicalSpecs: { power: '100W', ip: 'IP66' },
          defaultUnit: 'Bộ',
          category: categories['cat-lighting'],
          quoteHistories: [
            {
              id: 'wh-q-1',
              quotedAt: new Date('2026-12-01T10:00:00.000Z'),
              quantity: 500,
              unit: 'Bộ',
              unitPriceCny: new Prisma.Decimal('48.5000'),
              moq: 200,
              incoterms: 'EXW',
              taxIncluded: true,
              leadTimeDays: 14,
              specMatchStatus: 'EXACT_MATCH',
              warehouseSupplier: {
                id: 'wh-sup-1',
                legalNameZh: '中山市古镇光耀照明科技有限公司',
                displayNameVi: 'Nhà máy Chiếu sáng Quang Diệu Cổ Trấn',
                province: 'Guangdong',
                city: 'Zhongshan',
                industrialCluster: 'Guzhen Lighting Cluster',
                legalVerificationStatus: 'VERIFIED',
              },
            },
          ],
        },
      ]),
    },
    cnSourcingTask: {
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            intakeSheetId: string;
            requestId: string;
            teamCode: string;
            taskKind: string;
            dispatchedByVnUserId: string;
            dispatchedAt: Date;
            acceptedAt: null;
          };
        }) => {
          const task = {
            id: `cn-task-${state.cnTasks.length + 1}`,
            ...data,
            acceptedByCnUserId: null,
            completedAt: null,
          };
          state.cnTasks.push(task);

          const cat = state.sheet.confirmedCategoryId
            ? categories[state.sheet.confirmedCategoryId]
            : null;

          // Strictly returns only fields allowed in CN_SOURCING_TASK_SELECT (zero customer PII).
          return {
            id: task.id,
            intakeSheetId: task.intakeSheetId,
            requestId: task.requestId,
            teamCode: task.teamCode,
            taskKind: task.taskKind,
            dispatchedAt: task.dispatchedAt,
            acceptedByCnUserId: null,
            acceptedAt: null,
            sourcingChannelsUsed: null,
            cnResultNotes: null,
            completedAt: null,
            createdAt: task.dispatchedAt,
            updatedAt: task.dispatchedAt,
            intakeSheet: {
              id: state.sheet.id,
              requestId: state.sheet.requestId,
              status: state.sheet.status,
              slaDueAt: state.sheet.slaDueAt,
              slaPausedAt: state.sheet.slaPausedAt,
              slaBreached: state.sheet.slaBreached,
              normalizedProductNameVi: state.sheet.normalizedProductNameVi,
              normalizedProductNameZh: state.sheet.normalizedProductNameZh,
              confirmedCategoryId: state.sheet.confirmedCategoryId,
              confirmedCategory: cat,
              targetCnTeamCode: state.sheet.targetCnTeamCode,
              normalizedSpecs: state.sheet.normalizedSpecs,
              normalizedQuantity: state.sheet.normalizedQuantity,
              normalizedUnit: state.sheet.normalizedUnit,
              internalNotesForCn: state.sheet.internalNotesForCn,
              dispatchedToCnAt: state.sheet.dispatchedToCnAt,
              createdAt: baseCreated,
              updatedAt: task.dispatchedAt,
              request: {
                id: 'rfq-101',
                requestNo: 'CVC-RFQ-2026-0101',
                quantityUndetermined: false,
                quantityUnit: 'Bộ',
                specFilesProvided: true,
                referenceLinks: ['https://example.com/ref-solar-lamp'],
                createdAt: baseCreated,
                attachments: [],
              },
            },
            clarifications: [],
            quoteHistories: [],
          };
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

  const dataSeparation = new SourcingDataSeparationService(prismaMock as unknown as PrismaService);
  const service = new VnIntakeService(
    prismaMock as unknown as PrismaService,
    dataSeparation,
    auditMock as unknown as AuditService,
    notificationsMock as unknown as NotificationsService,
  );

  return {
    state,
    customerOriginalFrozen,
    prismaMock,
    auditMock,
    notificationsMock,
    service,
  };
}

describe('H5.2 — Vietnam Sourcing Intake Portal, Atomic Claim Lock, 48h SLA & PII-Free CN Dispatch', () => {
  const staffA: AccessPayload = {
    sub: 'vn-staff-a',
    email: 'vn.a@cvc.dev',
    role: 'sales',
    sid: 's-a',
  };
  const staffB: AccessPayload = {
    sub: 'vn-staff-b',
    email: 'vn.b@cvc.dev',
    role: 'sales',
    sid: 's-b',
  };
  const vnLead: AccessPayload = {
    sub: 'vn-lead-1',
    email: 'vn.lead@cvc.dev',
    role: 'sales',
    sid: 's-lead',
  };
  const cnOfficer: AccessPayload = {
    sub: 'cn-staff-1',
    email: 'cn.lighting@cvc.dev',
    role: 'sales',
    sid: 's-cn',
  };
  const adminActor: AccessPayload = {
    sub: 'admin-1',
    email: 'admin@cvc.dev',
    role: 'admin',
    sid: 's-adm',
  };

  it('declares @Roles(Role.Admin, Role.Sales) on VnIntakeController for T5 RBAC compliance', () => {
    const reflector = new Reflector();
    const roles = reflector.get<Role[]>(ROLES_KEY, VnIntakeController);
    expect(roles).toEqual([Role.Admin, Role.Sales]);
  });

  it('blocks CN_SOURCING staff from accessing the VN Intake queue or customer detail (403)', async () => {
    const { service } = buildStatefulVnIntakeHarness();

    await expect(
      service.getDashboardAndQueue(cnOfficer, { slaFilter: 'ALL', page: 1, limit: 20 }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(service.getSheetDetail(cnOfficer, 'rfq-101')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('DoD #1: enforces atomic concurrency lock when 2 staff click Claim simultaneously (1 succeeds, 1 gets 409 Conflict)', async () => {
    const { service, state } = buildStatefulVnIntakeHarness();
    const now = new Date('2026-12-12T09:00:00.000Z');

    const results = await Promise.allSettled([
      service.claimSheet(staffA, 'rfq-101', now),
      service.claimSheet(staffB, 'rfq-101', now),
    ]);

    const fulfilled = results.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof service.claimSheet>>> =>
        r.status === 'fulfilled',
    );
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect((rejected[0].reason as ConflictException).getStatus()).toBe(409);

    const winnerId = fulfilled[0].value.intakeSheet.claimedBy?.id;
    expect(winnerId).toBe(state.sheet.claimedByVnUserId);
    expect(state.assignedToId).toBe(winnerId);
    expect(state.sheet.status).toBe('IN_REVIEW');

    // Idempotent repeat claim by the winner succeeds without error
    const repeat = await service.claimSheet(
      winnerId === 'vn-staff-a' ? staffA : staffB,
      'rfq-101',
      now,
    );
    expect(repeat.intakeSheet.claimedBy?.id).toBe(winnerId);
  });

  it('J1.1 enforces both assignment routes and withdraws the previous owner access', async () => {
    const { service, state, notificationsMock, auditMock } = buildStatefulVnIntakeHarness();
    const legacy = new AdminSourcingController(
      { getAdmin: jest.fn() } as unknown as SourcingRequestsService,
      service,
    );
    const intake = new VnIntakeController(service);
    const id = 'rfq-101';
    const due = state.sheet.slaDueAt.getTime();
    await service.claimSheet(staffA, id);
    for (const actor of [staffA, staffB, cnOfficer]) {
      await expect(legacy.assign(actor, id, { assigneeId: staffB.sub })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        intake.reassignSheet(actor, id, { assigneeUserId: staffB.sub }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(legacy.listStaff(actor)).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(notificationsMock.emit).not.toHaveBeenCalled();
    await legacy.assign(adminActor, id, { assigneeId: staffB.sub, note: 'handover' });
    expect(state.assignedToId).toBe(staffB.sub);
    expect(state.sheet.claimedByVnUserId).toBe(staffB.sub);
    expect(state.sheet.slaDueAt.getTime()).toBe(due);
    await expect(service.getSheetDetail(staffA, id)).rejects.toBeInstanceOf(ForbiddenException);
    expect(notificationsMock.emit).toHaveBeenCalledWith(
      'sourcing.intake_assigned',
      staffB.sub,
      expect.anything(),
    );
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        before: expect.objectContaining({ claimedByVnUserId: staffA.sub }),
        after: expect.objectContaining({ note: 'handover' }),
      }),
    );
    await intake.reassignSheet(vnLead, id, { assigneeUserId: staffB.sub });
    expect(notificationsMock.emit).toHaveBeenCalledTimes(1);
  });
  // Opt in only against the disposable MySQL instance in the test container's network namespace.
  const isolatedClient = () => {
    const url = process.env.DATABASE_URL;
    if (url && process.env.NODE_ENV === 'development') {
      const db = new URL(url);
      if (
        [
          'cvc-k13-test/cvc_k13',
          'cvc-k14-test/cvc_k14',
          'cvc-k15-test/cvc_k15',
          'cvc-k21-test/cvc_k21',
          'cvc-k22-test/cvc_k22',
          'cvc-k23-test/cvc_k23',
          'cvc-k24-test/cvc_k24',
          'cvc-k25-test/cvc_k25',
          'cvc-k26-test/cvc_k26',
          'cvc-k42-test/cvc_k42',
          'cvc-k43-test/cvc_k43',
          'cvc-k44-test/cvc_k44',
          'k61-db/k61',
          'k62-db/k62',
          'k63-db/k63',
          'k64-db/k64',
          'k65-db/k65',
          'k71-db/k71',
          'k72-db/k72',
          'k73-db/k73',
          'k74-db/k74',
          'k75-db/k75',
          'k76-db/k76',
          'k81-db/k81',
          'k82-db/k82',
          'k83-db/k83',
          'k84-db/k84',
          'k91-db/k91',
        ].includes(db.hostname + db.pathname)
      )
        return new PrismaClient({ datasourceUrl: url });
    }
    return new PrismaClient({ datasourceUrl: 'mysql://root@127.0.0.1:3306/j11' });
  };
  const mysqlTest = process.env.J11_MYSQL === '1' ? it : it.skip;
  mysqlTest(
    'J1.1 MySQL serializes claims and keeps both owners in sync after transfer',
    async () => {
      const db = isolatedClient();
      try {
        const prisma = db as unknown as PrismaService;
        const { auditMock, notificationsMock } = buildStatefulVnIntakeHarness();
        const service = new VnIntakeService(
          prisma,
          new SourcingDataSeparationService(prisma),
          auditMock as unknown as AuditService,
          notificationsMock as unknown as NotificationsService,
        );
        const key = Date.now().toString();
        const actors = await Promise.all(
          [staffA, staffB].map(async (actor, i) => {
            const email = key + i + '@example.invalid';
            const u = await db.user.create({
              data: { email, status: 'ACTIVE', userRoles: { create: { role: 'sales' } } },
            });
            return { ...actor, email, sub: u.id };
          }),
        );
        const buyer = await db.user.create({ data: { email: key + '@example.invalid' } });
        const due = new Date(Date.now() + 48 * 3600000);
        const { id } = await db.sourcingRequest.create({
          data: {
            requestNo: key,
            title: 'J1.1',
            buyerId: buyer.id,
            status: 'OPEN',
            intakeSheet: { create: { slaDueAt: due } },
          },
        });
        const results = await Promise.allSettled(actors.map((a) => service.claimSheet(a, id)));
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({
          reason: expect.any(ConflictException),
        });
        const current = await db.sourcingRequest.findUniqueOrThrow({
          where: { id },
          include: { intakeSheet: true },
        });
        expect(current.assignedToId).toBe(current.intakeSheet?.claimedByVnUserId);
        const next = actors.find((a) => a.sub !== current.assignedToId)!;
        const admin = await db.user.create({
          data: {
            email: 'ops' + key + '@example.invalid',
            status: 'ACTIVE',
            userRoles: { create: [{ role: 'admin' }, { role: 'admin_ops' }] },
          },
        });
        await service.reassignSheet({ ...adminActor, sub: admin.id }, id, {
          assigneeUserId: next.sub,
        });
        const after = await db.sourcingRequest.findUniqueOrThrow({
          where: { id },
          include: { intakeSheet: true },
        });
        expect(after.assignedToId).toBe(next.sub);
        expect(after.intakeSheet?.claimedByVnUserId).toBe(next.sub);
        expect(after.intakeSheet?.slaDueAt).toEqual(due);
      } finally {
        await db.$disconnect();
      }
    },
    30000,
  );
  mysqlTest(
    'J1.2 routes converted RFQs without quotes only to an existing accessible room',
    async () => {
      const db = isolatedClient();
      try {
        const prisma = db as unknown as PrismaService;
        const { auditMock, notificationsMock } = buildStatefulVnIntakeHarness();
        const service = new VnIntakeService(
          prisma,
          new SourcingDataSeparationService(prisma),
          auditMock as unknown as AuditService,
          notificationsMock as unknown as NotificationsService,
        );
        const key = 'route' + Date.now();
        const staff = await db.user.create({
          data: {
            email: key + '@example.invalid',
            status: 'ACTIVE',
            userRoles: { create: { role: 'sales' } },
          },
        });
        const actor = { ...staffA, sub: staff.id, email: staff.email };
        const buyer = await db.user.create({ data: { email: key + 'buyer@example.invalid' } });
        const { id } = await db.sourcingRequest.create({
          data: {
            requestNo: key,
            title: 'J1.2',
            buyerId: buyer.id,
            status: 'CONVERTED',
            assignedToId: staff.id,
          },
        });
        const missing = await service.getSheetDetail(actor, id);
        expect(missing.customerOriginal.dealRoomId).toBeNull();
        expect(missing.viewerContext.canEdit).toBe(false);
        expect(await db.dealRoom.count({ where: { sourcingRequestId: id } })).toBe(0);
        const room = await db.dealRoom.create({ data: { sourcingRequestId: id } });
        expect((await service.getSheetDetail(actor, id)).customerOriginal).toMatchObject({
          roomAccessDenied: true,
          dealRoomId: null,
        });
        const admin = await db.user.create({
          data: {
            email: 'super' + key + '@example.invalid',
            status: 'ACTIVE',
            userRoles: { create: [{ role: 'admin' }, { role: 'admin_super' }] },
          },
        });
        expect(
          (await service.getSheetDetail({ ...adminActor, sub: admin.id }, id)).customerOriginal
            .dealRoomId,
        ).toBe(room.id);
        await db.dealRoomMember.create({
          data: { roomId: room.id, userId: staff.id, role: 'sales' },
        });
        expect((await service.getSheetDetail(actor, id)).customerOriginal.dealRoomId).toBe(room.id);
      } finally {
        await db.$disconnect();
      }
    },
    30000,
  );
  it('restricts ticket reassignment to VN_INTAKE_LEAD / Admin and blocks assigning to CN staff', async () => {
    const { service } = buildStatefulVnIntakeHarness();

    await expect(
      service.reassignSheet(staffA, 'rfq-101', { assigneeUserId: 'vn-staff-b' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.reassignSheet(vnLead, 'rfq-101', { assigneeUserId: 'cn-staff-1' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    const reassigned = await service.reassignSheet(vnLead, 'rfq-101', {
      assigneeUserId: 'vn-staff-b',
      note: 'Ưu tiên xử lý trong ca sáng',
    });
    expect(reassigned.intakeSheet.claimedBy?.id).toBe('vn-staff-b');
    expect(reassigned.intakeSheet.status).toBe('IN_REVIEW');
  });

  it('pauses 48h SLA on WAITING_CUSTOMER_INFO and shifts slaDueAt forward upon resuming IN_REVIEW while keeping customerOriginal immutable', async () => {
    const { service, state, customerOriginalFrozen } = buildStatefulVnIntakeHarness();
    const tClaim = new Date('2026-12-12T10:00:00.000Z');
    const originalDueMs = state.sheet.slaDueAt.getTime();

    await service.claimSheet(staffA, 'rfq-101', tClaim);

    const tPause = new Date('2026-12-12T12:00:00.000Z');
    const paused = await service.addContactLog(
      staffA,
      'rfq-101',
      {
        channel: 'ZALO',
        summary: 'Đã nhắn Zalo hỏi lại khách về tiêu chuẩn chống nước IP66 và ảnh mẫu vỏ đèn.',
        markWaitingCustomerInfo: true,
        manualContactConfirmed: true,
      },
      tPause,
    );

    expect(paused.intakeSheet.status).toBe('WAITING_CUSTOMER_INFO');
    expect(paused.intakeSheet.sla.isPaused).toBe(true);
    expect(paused.intakeSheet.contactLogs).toHaveLength(1);

    // Customer replies 6 hours later -> SLA deadline must shift forward by +6h
    const sixHoursMs = 6 * 60 * 60 * 1000;
    const tResume = new Date(tPause.getTime() + sixHoursMs);
    const resumed = await service.addContactLog(
      staffA,
      'rfq-101',
      {
        channel: 'ZALO',
        summary: 'Khách xác nhận vỏ nhôm đúc IP66 và gửi bản vẽ kích thước.',
        resumeInReview: true,
      },
      tResume,
    );

    expect(resumed.intakeSheet.status).toBe('IN_REVIEW');
    expect(resumed.intakeSheet.sla.isPaused).toBe(false);
    expect(new Date(resumed.intakeSheet.sla.slaDueAt).getTime()).toBe(originalDueMs + sixHoursMs);
    // Immutable original customer submission was never mutated
    expect(resumed.customerOriginal.customerOriginalPayload).toEqual(customerOriginalFrozen);
  });

  it('auto-maps confirmed category to CN01..CN09, omits warehouse suggestions, enforces 5-item checklist, and strips 100% customer PII on CN dispatch (DoD #2 & #3)', async () => {
    const { service, notificationsMock } = buildStatefulVnIntakeHarness();
    const now = new Date('2026-12-12T11:00:00.000Z');

    await service.claimSheet(staffA, 'rfq-101', now);

    // Selecting category `cat-lighting` auto-maps to CN01 without disclosing quote history
    const updatedPartial = await service.updateSheet(
      staffA,
      'rfq-101',
      {
        normalizedProductNameVi: 'Đèn pha LED năng lượng mặt trời 100W nhôm đúc IP66',
        normalizedProductNameZh: '100W太阳能压铸铝户外防水投光灯 IP66',
        confirmedCategoryId: 'cat-lighting',
        checklistState: {
          hasClearProductAndCategory: true,
          hasSufficientSpecsOrSample: true,
          hasConfirmedPurchaseDemand: true,
          hasReviewedFiles: false,
          hasProtectedCustomerData: false, // 3/5 only!
        },
      },
      now,
    );

    expect(updatedPartial.intakeSheet.targetCnTeamCode).toBe('CN01');
    expect(updatedPartial).not.toHaveProperty('warehouseSuggestions');

    // DoD #2: 3/5 checklist items -> dispatchToCn MUST fail with 422
    await expect(
      service.dispatchToCn(staffA, 'rfq-101', { taskKind: 'FULL_SOURCING' }, now),
    ).rejects.toThrow(UnprocessableEntityException);

    // Pasting customer phone / Zalo / email / company name into CN notes MUST be blocked with 422
    await expect(
      service.updateSheet(
        staffA,
        'rfq-101',
        { internalNotesForCn: 'Liên hệ khách 0909888777 để chốt hộp carton' },
        now,
      ),
    ).rejects.toThrow(UnprocessableEntityException);

    await expect(
      service.updateSheet(
        staffA,
        'rfq-101',
        { internalNotesForCn: 'Đơn của Cong ty TNHH Thuong Mai Minh Phat' },
        now,
      ),
    ).rejects.toThrow(UnprocessableEntityException);

    // Complete 5/5 checklist items + clean technical notes -> dispatch succeeds!
    await service.updateSheet(
      staffA,
      'rfq-101',
      {
        internalNotesForCn:
          'In laser logo 1 màu trên thân đèn, đóng thùng carton 5 lớp chuẩn xuất khẩu.',
        checklistState: {
          hasClearProductAndCategory: true,
          hasSufficientSpecsOrSample: true,
          hasConfirmedPurchaseDemand: true,
          hasReviewedFiles: true,
          hasProtectedCustomerData: true,
        },
      },
      now,
    );

    await service.updateSheet(
      staffA,
      'rfq-101',
      {
        checklistState: {
          hasClearProductAndCategory: true,
          hasSufficientSpecsOrSample: true,
          hasConfirmedPurchaseDemand: true,
          hasReviewedFiles: true,
          hasProtectedCustomerData: true,
        },
      },
      now,
    );
    const dispatched = await service.dispatchToCn(
      adminActor,
      'rfq-101',
      { taskKind: 'FULL_SOURCING' },
      now,
    );

    expect(dispatched.detail.intakeSheet.status).toBe('SENT_TO_CN');
    expect(dispatched.dispatchedTask.teamCode).toBe('CN01');
    expect(dispatched.dispatchedTask.acceptedAt).toBeNull();
    expect(notificationsMock.emit).toHaveBeenCalledWith(
      'sourcing.cn_task_dispatched',
      'cn-staff-1',
      expect.objectContaining({ teamCode: 'CN01', requestNo: 'CVC-RFQ-2026-0101' }),
    );

    // DoD #3: Verify ZERO customer PII keys or values exist anywhere in CN task or bilingual handoff sheet!
    const serializedCnPayload = JSON.stringify({
      task: dispatched.dispatchedTask,
      handoff: dispatched.bilingualHandoffSheet,
    });

    for (const forbiddenKey of FORBIDDEN_CUSTOMER_PII_KEYS_FOR_CN) {
      expect(serializedCnPayload).not.toContain(`"${forbiddenKey}"`);
    }
    expect(serializedCnPayload).not.toContain('0909888777');
    expect(serializedCnPayload).not.toContain('minhphat_zalo_vip');
    expect(serializedCnPayload).not.toContain('ceo@minhphat-trading.vn');
    expect(serializedCnPayload).not.toContain('Cong ty TNHH Thuong Mai Minh Phat');
    expect(serializedCnPayload).not.toContain('Pham Minh Phat');
    expect(dispatched.bilingualHandoffSheet.customerPiiStripped).toBe(true);
  });
});
