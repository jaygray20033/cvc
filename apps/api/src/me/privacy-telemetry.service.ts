import { randomUUID } from 'node:crypto';

import { CURRENT_TERMS_VERSION } from '@cvc/shared';
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

import type { RequestMeta } from '../auth/auth.constants';
import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export const cookieConsentSchema = z.object({
  necessary: z.literal(true).default(true),
  functional: z.boolean().default(true),
  analytics: z.boolean().default(false),
  version: z.string().trim().min(1).max(32).default(CURRENT_TERMS_VERSION),
});
export type CookieConsentInput = z.infer<typeof cookieConsentSchema>;

export const deletionRequestSchema = z.object({
  reason: z.string().trim().min(5, 'Vui lòng nêu lý do tối thiểu 5 ký tự.').max(1000),
  confirmEmail: z.string().trim().email().max(191).optional(),
});
export type DeletionRequestInput = z.infer<typeof deletionRequestSchema>;

export const clientErrorSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  code: z.string().trim().max(100).optional(),
  requestId: z.string().trim().max(128).optional(),
  url: z.string().trim().max(500).optional(),
  release: z.string().trim().max(64).optional(),
  stack: z.string().max(4000).optional(),
  context: z.record(z.unknown()).optional(),
});
export type ClientErrorInput = z.infer<typeof clientErrorSchema>;

const CLIENT_ERROR_REDIS_KEY = 'telemetry:client-errors:v1';
const SENSITIVE_KEY_RE =
  /password|secret|token|authorization|cookie|cccd|accountno|card|cvv|otp|pin/i;
const SENSITIVE_VALUE_RE =
  /(Bearer\s+[A-Za-z0-9._-]+)|(\b\d{9,19}\b)|([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi;

export function scrubSensitiveText(input: string): string {
  return input.replace(SENSITIVE_VALUE_RE, '[REDACTED]');
}

function scrubContext(raw?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = scrubSensitiveText(v).slice(0, 300);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    }
  }
  return out;
}

@Injectable()
export class PrivacyTelemetryService {
  private readonly logger = new Logger(PrivacyTelemetryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  // F61 — Privacy overview (active obligations, consent history, deletion eligibility)
  async getPrivacyOverview(user: AccessPayload) {
    const [userRow, consents, activeOrders, activeParticipations, wallet, deletionAudit] =
      await Promise.all([
        this.prisma.user.findUnique({
          where: { id: user.sub },
          select: {
            id: true,
            email: true,
            status: true,
            termsVersion: true,
            termsAcceptedAt: true,
            createdAt: true,
          },
        }),
        this.prisma.termsConsent.findMany({
          where: { userId: user.sub },
          orderBy: { acceptedAt: 'desc' },
          take: 20,
        }),
        this.prisma.order.count({
          where: {
            buyerId: user.sub,
            status: { notIn: ['COMPLETED', 'CANCELLED'] },
          },
        }),
        this.prisma.participation.count({
          where: {
            userId: user.sub,
            status: { in: ['PENDING', 'PENDING_SIGN', 'PENDING_PAYMENT', 'PAID', 'CONFIRMED'] },
          },
        }),
        this.prisma.wallet.findUnique({
          where: { userId: user.sub },
          select: { balance: true, heldBalance: true, currency: true },
        }),
        this.prisma.auditLog.findFirst({
          where: { actorId: user.sub, action: 'privacy.deletion_requested' },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

    const walletTotal = wallet?.balance ?? new Prisma.Decimal(0);
    const hasOpenObligations =
      activeOrders > 0 || activeParticipations > 0 || walletTotal.gt(new Prisma.Decimal(0));

    return {
      user: userRow,
      consents,
      obligations: {
        activeOrders,
        activeParticipations,
        walletBalance: walletTotal.toFixed(0),
        hasOpenObligations,
      },
      pendingDeletionRequest: deletionAudit
        ? {
            id: deletionAudit.id,
            requestedAt: deletionAudit.createdAt,
            details: deletionAudit.after,
          }
        : null,
    };
  }

  // F61 — Personal Data Export (GDPR / Decree 13/2023/ND-CP compliant, zero raw secrets)
  async exportPersonalData(user: AccessPayload) {
    const [
      userRow,
      profile,
      addresses,
      bankAccounts,
      kycSubmissions,
      consents,
      notificationPref,
      orders,
      participations,
      tickets,
      wallet,
    ] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: user.sub },
        select: {
          id: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
          termsVersion: true,
          termsAcceptedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.profile.findUnique({ where: { userId: user.sub } }),
      this.prisma.address.findMany({ where: { userId: user.sub } }),
      this.prisma.bankAccount.findMany({
        where: { userId: user.sub },
        select: {
          id: true,
          bankName: true,
          holderName: true,
          accountNoLast4: true,
          isDefault: true,
          verificationStatus: true,
          createdAt: true,
        },
      }),
      this.prisma.kycSubmission.findMany({
        where: { userId: user.sub },
        select: {
          id: true,
          status: true,
          documentType: true,
          reviewedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.termsConsent.findMany({
        where: { userId: user.sub },
        orderBy: { acceptedAt: 'desc' },
      }),
      this.prisma.notificationPreference.findUnique({ where: { userId: user.sub } }),
      this.prisma.order.findMany({
        where: { buyerId: user.sub },
        select: {
          id: true,
          orderNo: true,
          status: true,
          totalAmount: true,
          currency: true,
          createdAt: true,
        },
      }),
      this.prisma.participation.findMany({
        where: { userId: user.sub },
        select: {
          id: true,
          campaignId: true,
          unitsBought: true,
          amountPaid: true,
          currency: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.supportTicket.findMany({
        where: { userId: user.sub },
        select: {
          id: true,
          ticketNo: true,
          subject: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.wallet.findUnique({
        where: { userId: user.sub },
        select: { balance: true, heldBalance: true, currency: true, updatedAt: true },
      }),
    ]);

    await this.audit.log({
      actorId: user.sub,
      actorRole: user.role,
      action: 'privacy.data_exported',
      entityType: 'User',
      entityId: user.sub,
      after: { exportedAt: new Date().toISOString() },
    });

    return {
      exportedAt: new Date().toISOString(),
      platform: 'CVC Mua Hộ - Bán Giùm',
      user: userRow,
      profile,
      addresses,
      bankAccounts: bankAccounts.map((b) => ({
        ...b,
        accountNoMasked: `****${b.accountNoLast4}`,
      })),
      kycSubmissions,
      consents,
      notificationPreferences: notificationPref,
      orders,
      participations,
      supportTickets: tickets,
      wallet,
    };
  }

  // F61 — Account Deletion Request (preserves statutory financial/invoice records per law)
  async requestAccountDeletion(
    user: AccessPayload,
    input: DeletionRequestInput,
    meta?: RequestMeta,
  ) {
    const overview = await this.getPrivacyOverview(user);
    if (overview.obligations.hasOpenObligations) {
      throw new ConflictException({
        code: 'ACCOUNT_HAS_ACTIVE_OBLIGATIONS',
        message:
          'Tài khoản đang có đơn hàng, lượt tham gia lô hoặc số dư ví chưa tất toán. Vui lòng hoàn tất đối soát/rút tiền trước khi gửi yêu cầu xóa dữ liệu cá nhân.',
        details: overview.obligations,
      });
    }

    const ticketNo = `DEL-${Date.now().toString(36).toUpperCase()}`;
    const ticket = await this.prisma.supportTicket.create({
      data: {
        ticketNo,
        userId: user.sub,
        category: 'PRIVACY_DELETION',
        subject: 'Yêu cầu xóa tài khoản & dữ liệu cá nhân (F61)',
        status: 'OPEN',
        priority: 'HIGH',
        messages: {
          create: {
            authorId: user.sub,
            body: `Lý do yêu cầu xóa tài khoản: ${input.reason}`,
          },
        },
      },
      select: { id: true, ticketNo: true, status: true, createdAt: true },
    });

    await this.audit.log({
      actorId: user.sub,
      actorRole: user.role,
      action: 'privacy.deletion_requested',
      entityType: 'User',
      entityId: user.sub,
      ip: meta?.ip ?? undefined,
      userAgent: meta?.userAgent ?? undefined,
      after: {
        ticketId: ticket.id,
        ticketNo: ticket.ticketNo,
        reason: input.reason,
      },
    });

    return {
      requested: true,
      ticketId: ticket.id,
      ticketNo: ticket.ticketNo,
      status: 'PENDING_REVIEW',
      requestedAt: ticket.createdAt.toISOString(),
    };
  }

  // F61 — Record granular cookie consent (anonymous or authenticated)
  async recordCookieConsent(input: CookieConsentInput, user?: AccessPayload, meta?: RequestMeta) {
    const scope = `COOKIES:necessary=1,functional=${input.functional ? 1 : 0},analytics=${input.analytics ? 1 : 0}`;
    if (user?.sub) {
      await this.prisma.termsConsent.create({
        data: {
          userId: user.sub,
          version: input.version,
          documentScope: scope,
          ip: meta?.ip ?? null,
          userAgent: meta?.userAgent ?? null,
        },
      });
    }
    return {
      recorded: true,
      consent: {
        necessary: true,
        functional: input.functional,
        analytics: input.analytics,
        version: input.version,
        updatedAt: new Date().toISOString(),
      },
    };
  }

  // F60 — Sentry-compatible sanitized client error ingestion with requestId correlation
  async captureClientError(input: ClientErrorInput, headerRequestId?: string) {
    const eventId = randomUUID();
    const entry = {
      eventId,
      requestId: input.requestId ?? headerRequestId ?? null,
      code: input.code ?? 'CLIENT_ERROR',
      message: scrubSensitiveText(input.message),
      url: input.url ? scrubSensitiveText(input.url) : null,
      release: input.release ?? 'web@0.0.0',
      stack: input.stack ? scrubSensitiveText(input.stack).slice(0, 1500) : null,
      context: scrubContext(input.context),
      capturedAt: new Date().toISOString(),
    };

    this.logger.error({ telemetry: 'client_error', ...entry }, entry.message);

    try {
      const raw = await this.redis.get(CLIENT_ERROR_REDIS_KEY);
      const current = raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : [];
      const next = [entry, ...current].slice(0, 100);
      await this.redis.setWithTtl(CLIENT_ERROR_REDIS_KEY, JSON.stringify(next), 7 * 86_400_000);
    } catch {
      // Best-effort telemetry buffer; never fail client request.
    }

    return {
      recorded: true,
      eventId,
      requestId: entry.requestId,
    };
  }
}
