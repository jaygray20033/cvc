import type { Role } from '@cvc/shared';
import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';

import type { RequestMeta } from '../auth/auth.constants';
import { TokenService } from '../auth/token.service';
import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { PrismaService } from '../prisma/prisma.service';
import type { AcceptTermsInput } from './me.dto';

// Profile summary and multi-role handling (P2.9). A user may hold several
// roles (e.g. participant + retailer); one session has exactly one active
// role, carried in the access token and switchable without a new login.
@Injectable()
export class MeService {
  private readonly logger = new Logger(MeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  // GET /me: who am I, which roles do I hold, which one is active now.
  async getMe(user: AccessPayload): Promise<{
    id: string;
    email: string;
    status: string;
    emailVerifiedAt: Date | null;
    termsVersion: string | null;
    termsAcceptedAt: Date | null;
    roles: string[];
    activeRole: string;
  }> {
    const [userRow, roleRows, session] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: user.sub },
        select: {
          id: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
          termsVersion: true,
          termsAcceptedAt: true,
          sourcingStaffProfile: { select: { sourcingRole: true, isActive: true } },
        },
      }),
      this.prisma.userRole.findMany({
        where: { userId: user.sub },
        orderBy: { createdAt: 'asc' },
        select: { role: true },
      }),
      this.prisma.session.findUnique({
        where: { id: user.sid },
        select: { activeRole: true, revokedAt: true },
      }),
    ]);
    if (!userRow || !session || session.revokedAt) {
      throw new UnauthorizedException({
        code: ErrorCode.Unauthorized,
        message: 'Phiên không hợp lệ. Vui lòng đăng nhập lại.',
      });
    }
    const { sourcingStaffProfile, ...identity } = userRow;
    const roles = new Set(roleRows.map((row) => row.role));
    // Include sourcing groups from legacy staff profiles, as resolveStaffContext does.
    if (sourcingStaffProfile?.isActive && roles.has('sales'))
      roles.add(sourcingStaffProfile.sourcingRole.toLowerCase());
    return {
      ...identity,
      roles: [...roles],
      activeRole: session.activeRole,
    };
  }

  async acceptTerms(
    user: AccessPayload,
    input: AcceptTermsInput,
    meta?: RequestMeta,
  ): Promise<{ termsVersion: string; documentScope: string; acceptedAt: string }> {
    const acceptedAt = new Date();
    const documentScope = input.documentScope ?? 'ALL';
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.sub },
        data: {
          termsVersion: input.termsVersion,
          termsAcceptedAt: acceptedAt,
        },
      }),
      this.prisma.termsConsent.create({
        data: {
          userId: user.sub,
          version: input.termsVersion,
          documentScope,
          ip: meta?.ip,
          userAgent: meta?.userAgent?.slice(0, 500),
          acceptedAt,
        },
      }),
    ]);
    await this.audit.log({
      actorId: user.sub,
      actorRole: user.role,
      action: 'user.terms_accepted',
      entityType: 'User',
      entityId: user.sub,
      after: {
        termsVersion: input.termsVersion,
        documentScope,
        termsAcceptedAt: acceptedAt.toISOString(),
      },
      ip: meta?.ip ?? undefined,
      userAgent: meta?.userAgent ?? undefined,
      requestId: user.sid,
    });
    return {
      termsVersion: input.termsVersion,
      documentScope,
      acceptedAt: acceptedAt.toISOString(),
    };
  }

  // POST /me/active-role: switch roles, re-issue the access token (no re-login
  // needed) and write an audit line (P2.9; the AuditLog table lands in P2.16).
  async switchActiveRole(
    user: AccessPayload,
    role: Role,
  ): Promise<{ accessToken: string; activeRole: string }> {
    const session = await this.prisma.session.findUnique({
      where: { id: user.sid },
      select: { id: true, userId: true, activeRole: true, revokedAt: true },
    });
    if (!session || session.revokedAt || session.userId !== user.sub) {
      throw new UnauthorizedException({
        code: ErrorCode.Unauthorized,
        message: 'Phiên không hợp lệ. Vui lòng đăng nhập lại.',
      });
    }
    const assigned = await this.prisma.userRole.findFirst({
      where: { userId: user.sub, role },
      select: { id: true },
    });
    if (!assigned) {
      throw new BadRequestException({
        code: ErrorCode.Forbidden,
        message: 'Tài khoản không có vai trò này.',
      });
    }

    // Idempotent: switching to the current role just re-issues the token.
    if (session.activeRole !== role) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { activeRole: role },
      });
      // Audit (P2.16 AuditLog) + a pino line for dev visibility.
      await this.audit.log({
        actorId: user.sub,
        actorRole: session.activeRole,
        action: 'user.role_switched',
        entityType: 'user',
        entityId: user.sub,
        before: { activeRole: session.activeRole },
        after: { activeRole: role },
        requestId: user.sid,
      });
      this.logger.warn(
        {
          event: 'role_switched',
          userId: user.sub,
          sessionId: session.id,
          from: session.activeRole,
          to: role,
        },
        'active role switched',
      );
    }
    return {
      accessToken: this.tokens.accessToken({
        sub: user.sub,
        email: user.email,
        sid: user.sid,
        role,
      }),
      activeRole: role,
    };
  }
}
