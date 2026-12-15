import { ADMIN_GROUPS, Role, ROLE_VALUES } from '@cvc/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { NOTIFICATION_TEMPLATES } from '../notifications/notification-templates';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { RedisService } from '../redis/redis.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type {
  AdminDashboardQueryInput,
  AdminUsersQueryInput,
  UpdateUserRolesInput,
  UpdateUserStatusInput,
} from './admin-portal.dto';

const CLIENT_ERROR_REDIS_KEY = 'telemetry:client-errors:v1';

@Injectable()
export class AdminPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly queue: QueueService,
    private readonly settings: SystemSettingsService,
  ) {}

  // F49 — Unified Admin Dashboard: KPIs match report ledger/domain figures,
  // alerts link directly to target queues, and time-series buckets render real data.
  async getDashboard(query: AdminDashboardQueryInput) {
    const to = query.to ?? new Date();
    const from = query.from ?? new Date(to.getTime() - 30 * 86_400_000);
    const staleOrderCutoff = new Date(Date.now() - 7 * 86_400_000);
    const slaHours =
      (await this.settings.get<number>('payments.reviewSlaHours').catch(() => 4)) || 4;
    const proofSlaCutoff = new Date(Date.now() - slaHours * 3_600_000);

    const [
      revenueEntries,
      paymentsIn,
      payoutsOut,
      withdrawalsOut,
      walletsHeld,
      activeCampaigns,
      pendingRfqs,
      overdueOrders,
      latestConservation,
      overdueProofs,
      suspectedFakeProofs,
      pendingKyc,
      discrepancyTransfers,
      pendingAdjustments,
      ordersInPeriod,
      dlqCounts,
    ] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where: {
          account: { type: 'REVENUE', currency: 'VND' },
          createdAt: { gte: from, lte: to },
        },
        select: { side: true, amount: true, createdAt: true },
      }),
      this.prisma.payment.findMany({
        where: {
          currency: 'VND',
          status: { in: ['CONFIRMED', 'APPROVED', 'PARTIAL'] },
          createdAt: { gte: from, lte: to },
        },
        select: { amount: true, approvedAmount: true, createdAt: true },
      }),
      this.prisma.payout.findMany({
        where: {
          currency: 'VND',
          status: 'COMPLETED',
          createdAt: { gte: from, lte: to },
        },
        select: { amount: true, createdAt: true },
      }),
      this.prisma.withdrawal.findMany({
        where: {
          currency: 'VND',
          status: 'COMPLETED',
          createdAt: { gte: from, lte: to },
        },
        select: { amount: true, createdAt: true },
      }),
      this.prisma.wallet.aggregate({
        _sum: { balance: true, heldBalance: true },
      }),
      this.prisma.campaign.count({
        where: {
          status: { in: ['ACTIVE', 'CLOSED'] },
          stage: { not: 'DISTRIBUTION' },
        },
      }),
      this.prisma.sourcingRequest.count({
        where: {
          deletedAt: null,
          status: { in: ['OPEN', 'QUOTED'] },
        },
      }),
      this.prisma.order.count({
        where: {
          status: { notIn: ['COMPLETED', 'CANCELLED', 'RECEIVED'] },
          updatedAt: { lt: staleOrderCutoff },
        },
      }),
      this.prisma.moneyConservationRun.findFirst({
        orderBy: { checkedAt: 'desc' },
        select: { id: true, status: true, ledgerBalanced: true, checkedAt: true },
      }),
      this.prisma.payment.count({
        where: {
          status: 'PROOF_SUBMITTED',
          updatedAt: { lt: proofSlaCutoff },
        },
      }),
      this.prisma.payment.count({
        where: {
          fakeProofAlertedAt: { not: null },
          reversedAt: null,
        },
      }),
      this.prisma.kycSubmission.count({ where: { status: 'PENDING' } }),
      this.prisma.transfer.count({ where: { status: 'DISCREPANCY' } }),
      this.prisma.inventoryAdjustment.count({ where: { status: 'PENDING' } }),
      this.prisma.order.findMany({
        where: { createdAt: { gte: from, lte: to } },
        select: { createdAt: true },
      }),
      this.queue
        .counts('dead-letter')
        .then((c) => (c.waiting ?? 0) + (c.failed ?? 0))
        .catch(() => 0),
    ]);

    let feeRevenue = new Prisma.Decimal(0);
    for (const entry of revenueEntries) {
      feeRevenue =
        entry.side === 'CREDIT' ? feeRevenue.add(entry.amount) : feeRevenue.sub(entry.amount);
    }

    let moneyIn = new Prisma.Decimal(0);
    for (const p of paymentsIn) {
      moneyIn = moneyIn.add(p.approvedAmount ?? p.amount);
    }

    let moneyOut = new Prisma.Decimal(0);
    for (const p of payoutsOut) moneyOut = moneyOut.add(p.amount);
    for (const w of withdrawalsOut) moneyOut = moneyOut.add(w.amount);

    const moneyHeld = walletsHeld._sum.balance ?? new Prisma.Decimal(0);

    const ledgerMismatchCount =
      latestConservation &&
      (latestConservation.status === 'MISMATCH' || !latestConservation.ledgerBalanced)
        ? 1
        : 0;

    // Build daily series buckets across [from, to] (max 31 buckets)
    const bucketMap = new Map<
      string,
      {
        bucket: string;
        feeRevenue: Prisma.Decimal;
        moneyIn: Prisma.Decimal;
        moneyOut: Prisma.Decimal;
        ordersCount: number;
      }
    >();
    const daySpan = Math.max(
      1,
      Math.min(31, Math.ceil((to.getTime() - from.getTime()) / 86_400_000)),
    );
    for (let i = daySpan - 1; i >= 0; i -= 1) {
      const d = new Date(to.getTime() - i * 86_400_000).toISOString().slice(0, 10);
      bucketMap.set(d, {
        bucket: d,
        feeRevenue: new Prisma.Decimal(0),
        moneyIn: new Prisma.Decimal(0),
        moneyOut: new Prisma.Decimal(0),
        ordersCount: 0,
      });
    }

    for (const entry of revenueEntries) {
      const key = entry.createdAt.toISOString().slice(0, 10);
      const b = bucketMap.get(key);
      if (b) {
        b.feeRevenue =
          entry.side === 'CREDIT' ? b.feeRevenue.add(entry.amount) : b.feeRevenue.sub(entry.amount);
      }
    }
    for (const p of paymentsIn) {
      const key = p.createdAt.toISOString().slice(0, 10);
      const b = bucketMap.get(key);
      if (b) b.moneyIn = b.moneyIn.add(p.approvedAmount ?? p.amount);
    }
    for (const p of payoutsOut) {
      const key = p.createdAt.toISOString().slice(0, 10);
      const b = bucketMap.get(key);
      if (b) b.moneyOut = b.moneyOut.add(p.amount);
    }
    for (const w of withdrawalsOut) {
      const key = w.createdAt.toISOString().slice(0, 10);
      const b = bucketMap.get(key);
      if (b) b.moneyOut = b.moneyOut.add(w.amount);
    }
    for (const o of ordersInPeriod) {
      const key = o.createdAt.toISOString().slice(0, 10);
      const b = bucketMap.get(key);
      if (b) b.ordersCount += 1;
    }

    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      currency: 'VND',
      kpis: {
        feeRevenue: feeRevenue.toFixed(0),
        activeCampaigns,
        pendingRfqs,
        overdueOrders,
        moneyIn: moneyIn.toFixed(0),
        moneyOut: moneyOut.toFixed(0),
        moneyHeld: moneyHeld.toFixed(0),
      },
      alerts: [
        {
          key: 'ledgerMismatch',
          severity: ledgerMismatchCount > 0 ? 'critical' : 'info',
          count: ledgerMismatchCount,
          targetPath: '/admin/finance?tab=ledger',
        },
        {
          key: 'overdueProofs',
          severity: overdueProofs > 0 || suspectedFakeProofs > 0 ? 'critical' : 'info',
          count: overdueProofs + suspectedFakeProofs,
          targetPath: '/admin/finance?tab=payments',
        },
        {
          key: 'deadLetterJobs',
          severity: dlqCounts > 0 ? 'warning' : 'info',
          count: dlqCounts,
          targetPath: '/admin/settings?tab=jobs',
        },
        {
          key: 'pendingKyc',
          severity: pendingKyc > 0 ? 'warning' : 'info',
          count: pendingKyc,
          targetPath: '/admin/users?tab=kyc',
        },
        {
          key: 'overdueOrders',
          severity: overdueOrders > 0 ? 'warning' : 'info',
          count: overdueOrders,
          targetPath: '/admin/operations?tab=claims',
        },
        {
          key: 'inventoryDiscrepancy',
          severity: discrepancyTransfers + pendingAdjustments > 0 ? 'warning' : 'info',
          count: discrepancyTransfers + pendingAdjustments,
          targetPath: '/admin/operations?tab=inventory',
        },
      ],
      series: [...bucketMap.values()].map((b) => ({
        bucket: b.bucket,
        feeRevenue: Number(b.feeRevenue.toFixed(0)),
        moneyIn: Number(b.moneyIn.toFixed(0)),
        moneyOut: Number(b.moneyOut.toFixed(0)),
        ordersCount: b.ordersCount,
      })),
    };
  }

  // F50 — Admin Users Management + Audit-logged lock/unlock & role updates
  async listUsers(query: AdminUsersQueryInput) {
    const where: Prisma.UserWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.role ? { userRoles: { some: { role: query.role } } } : {}),
      ...(query.q
        ? {
            OR: [
              { email: { contains: query.q } },
              { profile: { displayName: { contains: query.q } } },
            ],
          }
        : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          profile: { select: { displayName: true, orgType: true } },
          userRoles: { select: { role: true } },
          kycSubmissions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, status: true, duplicateFlag: true },
          },
          sessions: {
            orderBy: { lastUsedAt: 'desc' },
            take: 1,
            select: { lastUsedAt: true },
          },
        },
      }),
    ]);

    return {
      items: rows.map((u) => {
        const allRoles = u.userRoles.map((r) => r.role);
        return {
          id: u.id,
          email: u.email,
          status: u.status,
          emailVerifiedAt: u.emailVerifiedAt,
          displayName: u.profile?.displayName ?? null,
          orgType: u.profile?.orgType ?? null,
          roles: allRoles.filter((r) => (ROLE_VALUES as readonly string[]).includes(r)),
          adminGroups: allRoles.filter((r) => (ADMIN_GROUPS as readonly string[]).includes(r)),
          kycStatus: u.kycSubmissions[0]?.status ?? 'NONE',
          kycSubmissionId: u.kycSubmissions[0]?.id ?? null,
          lastLoginAt: u.sessions[0]?.lastUsedAt ?? null,
          createdAt: u.createdAt,
        };
      }),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async getUserDetail(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        addresses: { orderBy: { createdAt: 'desc' } },
        bankAccounts: {
          select: {
            id: true,
            bankName: true,
            holderName: true,
            accountNoLast4: true,
            isDefault: true,
            verificationStatus: true,
            verifiedAt: true,
            createdAt: true,
          },
        },
        userRoles: { select: { role: true, createdAt: true } },
        kycSubmissions: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            status: true,
            duplicateFlag: true,
            reviewedAt: true,
            createdAt: true,
          },
        },
        termsConsents: {
          orderBy: { acceptedAt: 'desc' },
          take: 10,
        },
      },
    });
    if (!user) throw new NotFoundException('Người dùng không tồn tại.');
    const allRoles = user.userRoles.map((r) => r.role);
    return {
      id: user.id,
      email: user.email,
      status: user.status,
      emailVerifiedAt: user.emailVerifiedAt,
      termsVersion: user.termsVersion,
      termsAcceptedAt: user.termsAcceptedAt,
      roles: allRoles.filter((r) => (ROLE_VALUES as readonly string[]).includes(r)),
      adminGroups: allRoles.filter((r) => (ADMIN_GROUPS as readonly string[]).includes(r)),
      profile: user.profile,
      addresses: user.addresses,
      bankAccounts: user.bankAccounts.map((b) => ({
        ...b,
        accountNoMasked: `****${b.accountNoLast4}`,
      })),
      kycSubmissions: user.kycSubmissions,
      termsConsents: user.termsConsents,
      createdAt: user.createdAt,
    };
  }

  async updateUserStatus(actor: AccessPayload, userId: string, input: UpdateUserStatusInput) {
    if (actor.sub === userId && input.status === 'DISABLED') {
      throw new BadRequestException('Không thể tự khóa tài khoản đang đăng nhập.');
    }
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, status: true },
    });
    if (!existing) throw new NotFoundException('Người dùng không tồn tại.');

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { status: input.status },
      }),
      ...(input.status === 'DISABLED'
        ? [
            this.prisma.session.updateMany({
              where: { userId, revokedAt: null },
              data: { revokedAt: now },
            }),
          ]
        : []),
    ]);

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: input.status === 'DISABLED' ? 'user.locked' : 'user.unlocked',
      entityType: 'User',
      entityId: userId,
      before: { status: existing.status },
      after: { status: input.status, reason: input.reason },
    });

    return { id: userId, status: input.status };
  }

  async updateUserRoles(actor: AccessPayload, userId: string, input: UpdateUserRolesInput) {
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        userRoles: { select: { role: true } },
        sourcingStaffProfile: { select: { sourcingRole: true, isActive: true } },
      },
    });
    if (!existing) throw new NotFoundException('Người dùng không tồn tại.');

    const hasAdmin = input.roles.includes(Role.Admin);
    const desiredGroups = hasAdmin ? (input.adminGroups ?? []) : [];
    const desiredAll = [...new Set<string>([...input.roles, ...desiredGroups])];
    // Platform role edits must not silently detach the CN workspace from an active profile.
    if (
      input.roles.includes(Role.Sales) &&
      existing.sourcingStaffProfile?.isActive &&
      existing.sourcingStaffProfile.sourcingRole === 'CN_SOURCING'
    ) {
      desiredAll.push('cn_sourcing');
    }

    if (actor.sub === userId && !desiredAll.includes('admin_super')) {
      throw new BadRequestException('Không thể tự gỡ quyền admin_super của chính mình.');
    }

    const beforeRoles = existing.userRoles.map((r) => r.role);
    await this.prisma.$transaction([
      this.prisma.userRole.deleteMany({
        where: { userId, role: { notIn: desiredAll } },
      }),
      ...desiredAll
        .filter((r) => !beforeRoles.includes(r))
        .map((role) =>
          this.prisma.userRole.create({
            data: { userId, role },
          }),
        ),
      // Revoke active sessions whose activeRole was removed
      this.prisma.session.updateMany({
        where: {
          userId,
          revokedAt: null,
          activeRole: { notIn: input.roles },
        },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'user.roles_updated',
      entityType: 'User',
      entityId: userId,
      before: { roles: beforeRoles },
      after: { roles: desiredAll, reason: input.reason ?? null },
    });

    return { id: userId, roles: input.roles, adminGroups: desiredGroups };
  }

  async getUserLoginHistory(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    if (!user) throw new NotFoundException('Người dùng không tồn tại.');

    const [sessions, auditEvents] = await Promise.all([
      this.prisma.session.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          activeRole: true,
          ip: true,
          userAgent: true,
          createdAt: true,
          lastUsedAt: true,
          expiresAt: true,
          revokedAt: true,
        },
      }),
      this.prisma.auditLog.findMany({
        where: {
          OR: [
            { actorId: userId, action: { startsWith: 'auth.' } },
            { entityType: 'User', entityId: userId },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);

    return {
      userId,
      email: user.email,
      sessions,
      auditEvents,
    };
  }

  // F55 — Notification Templates Catalog (in-app + email, mandatory flags)
  listNotificationTemplates() {
    const items = Object.entries(NOTIFICATION_TEMPLATES).map(([eventKey, tpl]) => {
      const sample = tpl.render({
        status: 'APPROVED',
        campaignName: 'Lô mẫu CVC',
        orderNo: 'ORD-0001',
        requestNo: 'RFQ-0001',
        amount: '1.000.000',
        referenceCode: 'CVC-REF-01',
      });
      return {
        eventKey,
        channels: tpl.channels,
        mandatory: Boolean(tpl.mandatory),
        sampleTitle: sample.title,
        sampleBody: sample.body,
        sampleSubject: sample.emailSubject ?? null,
      };
    });
    return { items };
  }

  // F60 — Recent Sanitized Client Error Telemetry Events (with requestId)
  async listClientErrors() {
    const raw = await this.redis.get(CLIENT_ERROR_REDIS_KEY).catch(() => null);
    const items = raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : [];
    return { items };
  }
}
