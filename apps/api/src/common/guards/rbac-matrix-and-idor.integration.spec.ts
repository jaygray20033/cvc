import { randomBytes, randomUUID } from 'node:crypto';

import { Role } from '@cvc/shared';
import {
  type ExecutionContext,
  ForbiddenException,
  INestApplication,
  RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { DiscoveryModule, DiscoveryService, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';

import { AppModule } from '../../app.module';
import { TokenService } from '../../auth/token.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { PrismaService as PrismaServiceToken } from '../../prisma/prisma.service';
import { WalletService } from '../../wallet/wallet.service';
import { ADMIN_GROUPS_KEY } from '../decorators/admin-groups.decorator';
import type { AccessPayload } from '../decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { ConservationService } from '../ledger/conservation.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';

// T5 — Metadata-Driven 7-Role × Endpoint Matrix & Unified IDOR Suite:
// 1. Boots AppModule + DiscoveryModule and enumerates EVERY controller + route method.
// 2. Asserts 0 routes lack @Public() or @Roles(...).
// 3. Asserts every @Roles('admin') mutating route on money/settings controllers also declares @AdminGroups(...).
// 4. Evaluates JwtAuthGuard (unauthenticated -> 401 on non-Public) and RolesGuard across all 7 roles
//    (`buyer`, `participant`, `retailer`, `supplier`, `sales`, `inspector`, `admin` × 4 AdminGroups + bare admin).
// 5. Exercises real HTTP IDOR (`User B` vs `User A`) across Order, DealRoom/messages, Contract/PDF,
//    Wallet/Withdrawal, KYC/CCCD & private FileObject, ReportExport, and SupportTicket:
//    cross-owner access strictly returns 404 (never leaks existence), while wrong-role access returns 403.

const RUN_DB_TESTS = process.env.RUN_DB_TESTS === '1';
const describeDb = RUN_DB_TESTS ? describe : describe.skip;

jest.setTimeout(120_000);

const ADMIN_GROUPS = ['admin_super', 'admin_finance', 'admin_ops', 'admin_support'] as const;
type AdminGroup = (typeof ADMIN_GROUPS)[number];

const MUTATING_METHODS = new Set<number>([
  RequestMethod.POST,
  RequestMethod.PUT,
  RequestMethod.PATCH,
  RequestMethod.DELETE,
]);

// Money & system-settings route prefixes that MUST declare @AdminGroups(...) on @Roles('admin') mutations
const MONEY_AND_SETTINGS_PREFIXES = [
  'admin/payments',
  'admin/payouts',
  'admin/orders/:id/supplier-payouts',
  'admin/withdrawals',
  'admin/receiving-accounts',
  'admin/fx-rates',
  'admin/fx-settlements',
  'admin/reconciliation',
  'admin/bank-statements',
  'admin/ledger',
  'admin/invoices',
  'admin/claims/:id/execute-refund',
  'admin/system-settings',
];

type RouteHandler = (...args: unknown[]) => unknown;

interface DiscoveredRoute {
  id: string;
  controllerClass: Type<unknown>;
  controllerName: string;
  handler: RouteHandler;
  handlerName: string;
  httpMethod: RequestMethod;
  httpMethodName: string;
  fullPath: string;
  isPublic: boolean;
  roles: Role[] | undefined;
  adminGroups: string[] | undefined;
}

function joinRoutePath(ctrlPath: unknown, methodPath: unknown): string {
  const c = Array.isArray(ctrlPath) ? ctrlPath[0] : String(ctrlPath ?? '');
  const m = Array.isArray(methodPath) ? methodPath[0] : String(methodPath ?? '');
  return [c, m]
    .map((part) => String(part).replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

function buildMockExecutionContext(
  controllerClass: Type<unknown>,
  handler: RouteHandler,
  user?: AccessPayload,
  authHeader?: string,
): ExecutionContext {
  const req: { headers: Record<string, string>; user?: AccessPayload } = {
    headers: authHeader ? { authorization: authHeader } : {},
    ...(user ? { user } : {}),
  };
  return {
    getClass: () => controllerClass as Type<unknown>,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext;
}

type Type<T> = new (...args: unknown[]) => T;

const RUN = Date.now().toString(36).toUpperCase();
const EMAIL_PREFIX = `t5idor-${RUN.toLowerCase()}-`;
const ORDER_PREFIX = `CVC-T5-${RUN}-`;
const FILE_PREFIX = `t5idor/${RUN}/`;
const SUP_PREFIX = `T5 Supplier ${RUN} `;

interface TestUser {
  id: string;
  email: string;
  role: string;
  accessToken: string;
  actor: AccessPayload;
}

describeDb('T5 — Metadata-Driven 7-Role × Endpoint Matrix & Unified IDOR Suite', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  let wallet: WalletService;
  let conservation: ConservationService;
  let reflector: Reflector;
  let jwtGuard: JwtAuthGuard;
  const routes: DiscoveredRoute[] = [];

  let userA: TestUser;
  let userB: TestUser;
  let participantUser: TestUser;
  let adminOps: TestUser;
  let adminFinance: TestUser;
  let supplierId: string;

  const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.accessToken}` });
  const api = () => request(app.getHttpServer());

  async function createUser(roles: string[], displayName: string): Promise<TestUser> {
    const email = `${EMAIL_PREFIX}${Date.now()}-${Math.floor(Math.random() * 1e9)}@example.com`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: 'x',
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        profile: {
          create: {
            displayName,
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
    await prisma.kycSubmission.create({
      data: { userId: user.id, status: 'APPROVED' },
    });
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

  async function makePrivateFile(ownerId: string, mime = 'application/pdf'): Promise<string> {
    const file = await prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId,
        bucket: 'cvc-private',
        s3Key: `${FILE_PREFIX}${randomUUID()}`,
        purpose: 'general',
        declaredMime: mime,
        detectedMime: mime,
        sizeBytes: 256,
        isPublic: false,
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

    const ledgerTxs = await prisma.ledgerTransaction.findMany({
      where: { refType: 't5_seed_wallet', refId: { in: userIds } },
      select: { id: true },
    });
    const txIds = ledgerTxs.map((t) => t.id);

    if (txIds.length > 0) {
      await withUnlock(async (tx) => {
        await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: txIds } } });
        await tx.ledgerTransaction.deleteMany({ where: { id: { in: txIds } } });
      });
    }

    const tickets = await prisma.supportTicket.findMany({
      where: { userId: { in: userIds } },
      select: { id: true },
    });
    const ticketIds = tickets.map((t) => t.id);
    if (ticketIds.length > 0) {
      await prisma.supportMessageAttachment.deleteMany({
        where: { message: { ticketId: { in: ticketIds } } },
      });
      await prisma.supportTicketEvent.deleteMany({ where: { ticketId: { in: ticketIds } } });
      await prisma.supportMessage.deleteMany({ where: { ticketId: { in: ticketIds } } });
      await prisma.supportTicket.deleteMany({ where: { id: { in: ticketIds } } });
    }

    await prisma.reportExport.deleteMany({ where: { ownerId: { in: userIds } } });

    const contracts = await prisma.contract.findMany({
      where: { ownerType: 'sourcing_order', ownerId: { in: orderIds } },
      select: { id: true },
    });
    const contractIds = contracts.map((c) => c.id);
    if (contractIds.length > 0) {
      await prisma.contractSignature.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.contractParty.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.contractVersion.deleteMany({ where: { contractId: { in: contractIds } } });
      await prisma.contract.deleteMany({ where: { id: { in: contractIds } } });
    }
    await prisma.contractTemplate.deleteMany({
      where: { title: { startsWith: `T5Tpl ${RUN}` } },
    });

    const rooms = await prisma.dealRoom.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true },
    });
    const roomIds = rooms.map((r) => r.id);
    if (roomIds.length > 0) {
      await prisma.message.deleteMany({ where: { roomId: { in: roomIds } } });
      await prisma.dealRoomMember.deleteMany({ where: { roomId: { in: roomIds } } });
      await prisma.dealRoom.deleteMany({ where: { id: { in: roomIds } } });
    }
    await prisma.orderEvent.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });

    await prisma.withdrawal.deleteMany({ where: { wallet: { userId: { in: userIds } } } });
    await prisma.bankAccount.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.kycDocument.deleteMany({
      where: { submission: { userId: { in: userIds } } },
    });
    await prisma.kycEvent.deleteMany({
      where: { submission: { userId: { in: userIds } } },
    });
    await prisma.kycSubmission.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.wallet.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.fileObject.deleteMany({ where: { s3Key: { startsWith: FILE_PREFIX } } });
    await prisma.supplier.deleteMany({ where: { name: { startsWith: SUP_PREFIX } } });
    await prisma.ledgerAccount.deleteMany({
      where: {
        code: { in: userIds.map((uid) => `CUS-${uid}`) },
        entries: { none: {} },
      },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await conservation.run({ source: `t5-cleanup-${RUN}` });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, DiscoveryModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
    await app.init();

    prisma = app.get(PrismaServiceToken);
    tokens = app.get(TokenService);
    wallet = app.get(WalletService);
    conservation = app.get(ConservationService);
    await conservation.run({ source: `t5-init-${RUN}` });
    reflector = app.get(Reflector);
    jwtGuard = new JwtAuthGuard(new JwtService({}), app.get(ConfigService), reflector);

    const discovery = moduleRef.get(DiscoveryService);
    for (const wrapper of discovery.getControllers()) {
      if (!wrapper.instance || !wrapper.metatype) continue;
      const ctrlClass = wrapper.metatype as Type<unknown>;
      const ctrlPath = Reflect.getMetadata(PATH_METADATA, ctrlClass);
      const prototype = Object.getPrototypeOf(wrapper.instance) as Record<string, unknown>;

      for (const key of Object.getOwnPropertyNames(prototype)) {
        if (key === 'constructor') continue;
        const handler = prototype[key];
        if (typeof handler !== 'function') continue;
        const typedHandler = handler as RouteHandler;
        const methodPath = Reflect.getMetadata(PATH_METADATA, typedHandler);
        const httpMethod = Reflect.getMetadata(METHOD_METADATA, typedHandler) as
          RequestMethod | undefined;
        if (methodPath === undefined || httpMethod === undefined) continue;

        const isPublic =
          reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, ctrlClass]) === true;
        const rolesMeta = reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
          handler,
          ctrlClass,
        ]);
        const adminGroupsMeta = reflector.getAllAndOverride<string[] | undefined>(
          ADMIN_GROUPS_KEY,
          [handler, ctrlClass],
        );

        const httpMethodName = RequestMethod[httpMethod] ?? String(httpMethod);
        const fullPath = joinRoutePath(ctrlPath, methodPath);
        routes.push({
          id: `${httpMethodName} /${fullPath} (${ctrlClass.name}.${key})`,
          controllerClass: ctrlClass,
          controllerName: ctrlClass.name,
          handler: typedHandler,
          handlerName: key,
          httpMethod,
          httpMethodName,
          fullPath,
          isPublic,
          roles: rolesMeta,
          adminGroups: adminGroupsMeta,
        });
      }
    }

    userA = await createUser(['buyer'], 'NGUYEN OWNER A');
    userB = await createUser(['buyer'], 'TRAN ATTACKER B');
    participantUser = await createUser(['participant'], 'LE PARTICIPANT');
    adminOps = await createUser(['admin', 'admin_ops'], 'ADMIN OPS');
    adminFinance = await createUser(['admin', 'admin_finance'], 'ADMIN FINANCE');

    const sup = await prisma.supplier.create({
      data: {
        name: `${SUP_PREFIX}Main`,
        contactName: `${SUP_PREFIX}Main`,
        status: 'ACTIVE',
      },
    });
    supplierId = sup.id;
  });

  afterAll(async () => {
    await cleanup();
    await conservation.run({ source: `t5-cleanup-${RUN}` });
    await app.close();
  });

  // =========================================================================
  // 1. Route Access & @AdminGroups Metadata Declarations
  // =========================================================================
  it('discovers all application routes and verifies 0 routes lack @Public() or @Roles(...)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(150);
    const undeclared = routes.filter((r) => !r.isPublic && r.roles === undefined).map((r) => r.id);
    expect(undeclared).toEqual([]);
  });

  it('verifies every @Roles("admin") mutating route on money and system-settings controllers declares @AdminGroups(...)', () => {
    const adminMoneyOrSettingsMutations = routes.filter((r) => {
      if (r.isPublic) return false;
      if (!MUTATING_METHODS.has(r.httpMethod)) return false;
      const isAdminOnly = Array.isArray(r.roles) && r.roles.length === 1 && r.roles[0] === 'admin';
      if (!isAdminOnly) return false;
      return MONEY_AND_SETTINGS_PREFIXES.some(
        (prefix) => r.fullPath === prefix || r.fullPath.startsWith(`${prefix}/`),
      );
    });

    expect(adminMoneyOrSettingsMutations.length).toBeGreaterThanOrEqual(25);

    const missingGroups = adminMoneyOrSettingsMutations
      .filter((r) => !Array.isArray(r.adminGroups) || r.adminGroups.length === 0)
      .map((r) => r.id);
    expect(missingGroups).toEqual([]);
  });

  // =========================================================================
  // 2. Programmatic 7-Role × 4-AdminGroup × Every Route Guard Matrix
  // =========================================================================
  it('enforces JwtAuthGuard (401 unauthenticated on non-Public) across every discovered route', async () => {
    let publicAllowed = 0;
    let protectedDenied = 0;

    for (const route of routes) {
      const ctx = buildMockExecutionContext(route.controllerClass, route.handler);
      if (route.isPublic) {
        await expect(jwtGuard.canActivate(ctx)).resolves.toBe(true);
        publicAllowed += 1;
      } else {
        await expect(jwtGuard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
        protectedDenied += 1;
      }
    }

    expect(publicAllowed).toBeGreaterThan(0);
    expect(protectedDenied).toBeGreaterThan(100);
    expect(publicAllowed + protectedDenied).toBe(routes.length);
  });

  it('evaluates RolesGuard across all 7 roles (buyer, participant, retailer, supplier, sales, inspector, admin × 4 AdminGroups + bare admin) for every route', async () => {
    expect(Object.values(Role)).toEqual([
      'buyer',
      'participant',
      'retailer',
      'supplier',
      'sales',
      'inspector',
      'admin',
    ]);

    const groupMap = new Map<string, Set<string>>([
      ['u-bare-admin', new Set()],
      ['u-admin_super', new Set(['admin_super'])],
      ['u-admin_finance', new Set(['admin_finance'])],
      ['u-admin_ops', new Set(['admin_ops'])],
      ['u-admin_support', new Set(['admin_support'])],
    ]);

    const fastGuard = new RolesGuard(reflector, {
      userRole: {
        count: jest.fn(({ where }: { where: { userId: string; role: { in: string[] } } }) => {
          const held = groupMap.get(where.userId) ?? new Set<string>();
          const matches = where.role.in.filter((g) => held.has(g)).length;
          return Promise.resolve(matches);
        }),
      },
    } as unknown as PrismaService);

    const profiles: Array<{
      label: string;
      payload: AccessPayload;
      groups: Set<string>;
    }> = [
      ...(['buyer', 'participant', 'retailer', 'supplier', 'sales', 'inspector'] as const).map(
        (role) => ({
          label: role,
          payload: { sub: `u-${role}`, email: `${role}@cvc.test`, sid: `s-${role}`, role },
          groups: new Set<string>(),
        }),
      ),
      {
        label: 'admin(no-group)',
        payload: { sub: 'u-bare-admin', email: 'bare@cvc.test', sid: 's-bare', role: 'admin' },
        groups: new Set<string>(),
      },
      ...ADMIN_GROUPS.map((group: AdminGroup) => ({
        label: `admin(${group})`,
        payload: {
          sub: `u-${group}`,
          email: `${group}@cvc.test`,
          sid: `s-${group}`,
          role: 'admin',
        },
        groups: new Set<string>([group]),
      })),
    ];

    let totalEvaluations = 0;
    for (const route of routes) {
      for (const profile of profiles) {
        const expectedAllow = (() => {
          if (route.isPublic) return true;
          if (route.roles === undefined) return false;
          if (route.roles.length > 0 && !route.roles.includes(profile.payload.role as Role)) {
            return false;
          }
          if (route.adminGroups && route.adminGroups.length > 0) {
            return route.adminGroups.some((g) => profile.groups.has(g));
          }
          return true;
        })();

        const ctx = buildMockExecutionContext(
          route.controllerClass,
          route.handler,
          profile.payload,
        );
        if (expectedAllow) {
          await expect(fastGuard.canActivate(ctx)).resolves.toBe(true);
        } else {
          await expect(fastGuard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
        }
        totalEvaluations += 1;
      }
    }

    // 11 actor profiles × >= 150 routes
    expect(totalEvaluations).toBe(routes.length * profiles.length);
  });

  // =========================================================================
  // 3. Real HTTP 401 vs 403 vs 404 Unified IDOR Suite
  // =========================================================================
  it('enforces 401 unauthenticated and 403 wrong-role / wrong-admin-group over HTTP', async () => {
    // 401 when missing Bearer token
    await api().get('/api/v1/orders').expect(401);
    await api().get('/api/v1/me/wallet').expect(401);
    await api().get('/api/v1/admin/payments').expect(401);

    // 403 when valid user has wrong role
    await api().get('/api/v1/admin/payments').set(auth(userA)).expect(403);
    await api().get('/api/v1/orders').set(auth(participantUser)).expect(403);
    await api().get('/api/v1/reports/admin-finance').set(auth(userA)).expect(403);
    await api().get('/api/v1/reports/retailer').set(auth(userA)).expect(403);

    // 403 when admin has wrong AdminGroup (admin_ops touching finance/super-only routes)
    await api().get('/api/v1/admin/payments').set(auth(adminOps)).expect(403);
    await api()
      .put('/api/v1/admin/system-settings/payments.reviewSlaHours')
      .set(auth(adminOps))
      .send({ value: 24 })
      .expect(403);
  });

  it('enforces strict 404 (anti-IDOR, zero existence leak) when User B accesses/mutates User A Order, DealRoom, Contract/PDF, Wallet/Withdrawal, KYC/CCCD/File, ReportExport, and SupportTicket', async () => {
    // --- 1. Order + DealRoom + Messages ---
    const orderA = await prisma.order.create({
      data: {
        orderNo: `${ORDER_PREFIX}ORD-A`,
        buyerId: userA.id,
        supplierId,
        status: 'NEGOTIATING',
        stageIndex: 0,
        totalAmount: 10_000_000,
        currency: 'VND',
      },
    });
    const roomA = await prisma.dealRoom.create({
      data: {
        orderId: orderA.id,
        title: `Private Room A ${RUN}`,
        members: { create: [{ userId: userA.id, role: 'buyer' }] },
      },
    });
    await prisma.message.create({
      data: {
        roomId: roomA.id,
        senderId: userA.id,
        body: 'Bí mật thương lượng của User A',
      },
    });

    // User A sees Order & DealRoom (200); User B gets 404 on every read/write!
    await api().get(`/api/v1/orders/${orderA.id}`).set(auth(userA)).expect(200);
    await api().get(`/api/v1/orders/${orderA.id}`).set(auth(userB)).expect(404);
    await api()
      .post(`/api/v1/orders/${orderA.id}/transition`)
      .set(auth(userB))
      .send({ to: 'CANCELLED', reason: 'IDOR cancel attempt' })
      .expect(404);

    await api().get(`/api/v1/deal-rooms/${roomA.id}`).set(auth(userA)).expect(200);
    await api().get(`/api/v1/deal-rooms/${roomA.id}`).set(auth(userB)).expect(404);
    await api().get(`/api/v1/deal-rooms/${roomA.id}/messages`).set(auth(userB)).expect(404);
    await api()
      .post(`/api/v1/deal-rooms/${roomA.id}/messages`)
      .set(auth(userB))
      .send({ body: 'IDOR intrude' })
      .expect(404);
    await api()
      .put(`/api/v1/deal-rooms/${roomA.id}/terms`)
      .set(auth(userB))
      .send({ terms: { productName: 'Tampered' } })
      .expect(404);

    // --- 2. Contract & PDF Download ---
    const signedPdfA = await makePrivateFile(userA.id, 'application/pdf');
    const tpl = await prisma.contractTemplate.create({
      data: {
        type: 'SOURCING',
        version: Math.floor(Math.random() * 900_000) + 100_000,
        title: `T5Tpl ${RUN}`,
        content: 'HĐ riêng của User A',
      },
    });
    const contractA = await prisma.contract.create({
      data: {
        ownerType: 'sourcing_order',
        ownerId: orderA.id,
        templateId: tpl.id,
        templateVersion: 1,
        status: 'PENDING_SIGNATURE',
        valueAmount: 10_000_000,
        currency: 'VND',
        documentFileKey: `${FILE_PREFIX}doc-a.pdf`,
        signedFileObjectId: signedPdfA,
        parties: {
          create: [
            {
              role: 'buyer',
              displayName: 'NGUYEN OWNER A',
              userId: userA.id,
              signOrder: 1,
            },
          ],
        },
      },
    });

    await api().get(`/api/v1/contracts/${contractA.id}`).set(auth(userA)).expect(200);
    await api().get(`/api/v1/contracts/${contractA.id}`).set(auth(userB)).expect(404);
    await api().get(`/api/v1/contracts/${contractA.id}/document`).set(auth(userB)).expect(404);
    await api().get(`/api/v1/contracts/${contractA.id}/signed-file`).set(auth(userB)).expect(404);
    const pdfB = await makePrivateFile(userB.id, 'application/pdf');
    await api()
      .post(`/api/v1/contracts/${contractA.id}/signed-file`)
      .set(auth(userB))
      .send({ fileId: pdfB })
      .expect(404);

    // --- 3. Wallet & Withdrawal ---
    await prisma.$transaction(async (tx) => {
      await wallet.credit(tx, {
        userId: userA.id,
        amount: 500_000,
        currency: 'VND',
        createdById: adminFinance.id,
        refType: 't5_seed_wallet',
        refId: userA.id,
        idempotencyKey: `t5-seed:${userA.id}`,
        note: 'Seed User A wallet',
      });
    });
    const bankA = await prisma.bankAccount.create({
      data: {
        userId: userA.id,
        bankName: 'Vietcombank',
        holderName: 'NGUYEN OWNER A',
        accountNoEnc: 'enc',
        accountNoLast4: '5566',
        accountNoHash: `t5-banka-${RUN}-${randomUUID()}`,
        isDefault: true,
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
      },
    });
    const wdRes = await api()
      .post('/api/v1/me/withdrawals')
      .set(auth(userA))
      .send({ amount: 200_000, bankAccountId: bankA.id })
      .expect(201);
    const withdrawalAId = wdRes.body.id as string;

    // User B wallet never leaks User A's 500,000 balance
    const walletB = await api().get('/api/v1/me/wallet').set(auth(userB)).expect(200);
    expect(walletB.body.balance).toBe('0.00');

    // User B targeting User A's withdrawal gets 404
    await api().get(`/api/v1/me/withdrawals/${withdrawalAId}`).set(auth(userA)).expect(200);
    await api().get(`/api/v1/me/withdrawals/${withdrawalAId}`).set(auth(userB)).expect(404);
    await api().get(`/api/v1/me/withdrawals/${withdrawalAId}/proof`).set(auth(userB)).expect(404);
    await api()
      .post(`/api/v1/me/withdrawals/${withdrawalAId}/cancel`)
      .set(auth(userB))
      .send({ reason: 'IDOR cancel' })
      .expect(404);
    await api()
      .post(`/api/v1/me/withdrawals/${withdrawalAId}/confirm-received`)
      .set(auth(userB))
      .send({})
      .expect(404);

    // --- 4. KycSubmission / CCCD Document & Private FileObject ---
    const kycSubA = await prisma.kycSubmission.findFirstOrThrow({ where: { userId: userA.id } });
    const cccdDocA = await prisma.kycDocument.create({
      data: {
        submissionId: kycSubA.id,
        type: 'CCCD_FRONT',
        mime: 'image/jpeg',
        sizeBytes: 1024,
        s3Key: `${FILE_PREFIX}cccd-front-a.jpg`,
        bucket: 'cvc-private',
        uploadStatus: 'READY',
      },
    });
    const privateFileA = await makePrivateFile(userA.id, 'image/png');

    await api()
      .get(`/api/v1/me/kyc/documents/${cccdDocA.id}/download`)
      .set(auth(userA))
      .expect(200);
    await api()
      .get(`/api/v1/me/kyc/documents/${cccdDocA.id}/download`)
      .set(auth(userB))
      .expect(404);

    await api().get(`/api/v1/files/${privateFileA}`).set(auth(userA)).expect(200);
    await api().get(`/api/v1/files/${privateFileA}`).set(auth(userB)).expect(404);
    await api().get(`/api/v1/files/${privateFileA}/download`).set(auth(userB)).expect(404);
    // Public CDN endpoint strictly blocks cvc-private objects with 404
    await api().get(`/api/v1/files/public/${privateFileA}`).expect(404);

    // --- 5. ReportExport ---
    const exportA = await prisma.reportExport.create({
      data: {
        ownerId: userA.id,
        reportType: 'customer',
        format: 'pdf',
        status: 'READY',
        periodFrom: new Date('2026-01-01T00:00:00Z'),
        periodTo: new Date('2026-01-31T00:00:00Z'),
        fileName: 'cvc-customer.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 8,
        body: Buffer.from('%PDF-1.4'),
        readyAt: new Date(),
      },
    });

    await api().get(`/api/v1/reports/exports/${exportA.id}`).set(auth(userA)).expect(200);
    await api().get(`/api/v1/reports/exports/${exportA.id}`).set(auth(userB)).expect(404);
    await api().get(`/api/v1/reports/exports/${exportA.id}/download`).set(auth(userB)).expect(404);

    // --- 6. SupportTicket & Attachment ---
    const ticketFileA = await makePrivateFile(userA.id, 'image/png');
    const ticketRes = await api()
      .post('/api/v1/support/tickets')
      .set(auth(userA))
      .send({
        subject: `Hỗ trợ đơn riêng ${RUN}`,
        category: 'ORDER',
        message: 'Đính kèm chứng từ riêng của User A',
        attachmentFileIds: [ticketFileA],
      })
      .expect(201);
    const ticketAId = ticketRes.body.id as string;
    const attachmentAId = ticketRes.body.messages[0]?.attachments?.[0]?.id as string | undefined;

    await api().get(`/api/v1/support/tickets/${ticketAId}`).set(auth(userA)).expect(200);
    await api().get(`/api/v1/support/tickets/${ticketAId}`).set(auth(userB)).expect(404);
    await api()
      .post(`/api/v1/support/tickets/${ticketAId}/messages`)
      .set(auth(userB))
      .send({ body: 'IDOR reply attempt' })
      .expect(404);
    if (attachmentAId) {
      await api()
        .get(`/api/v1/support/tickets/${ticketAId}/attachments/${attachmentAId}/download`)
        .set(auth(userB))
        .expect(404);
    }
  });
});
