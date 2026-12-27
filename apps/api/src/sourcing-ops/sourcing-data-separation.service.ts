import {
  type CnTeamCode,
  computeInitialSlaDueAt,
  EMPTY_INTAKE_CHECKLIST,
  isCnTeamCode,
  type SourcingStaffRoleCode,
} from '@cvc/shared';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { PrismaService } from '../prisma/prisma.service';
import { buyerBoard } from './buyer-board';
import { safePublishedFile } from './buyer-materials';
import { hasWarehouseEvidence } from './sourcing-data-access';
import {
  assertNoCustomerPiiInCnPayload,
  assertNoSupplierSecretsInBuyerPayload,
  BUYER_OPTION_PROPOSAL_SELECT,
  CN_SOURCING_TASK_SELECT,
  normalizeAssignedCnTeams,
} from './sourcing-data-access';

export interface StaffSourcingContext {
  userId: string;
  platformRole: string;
  sourcingRole: SourcingStaffRoleCode | null;
  cnTeamCodes: CnTeamCode[];
  isVnSide: boolean;
  isVnLead: boolean;
  isCnSide: boolean;
  isCnLead: boolean;
  isCnOnly: boolean;
}

// H5.1 — Central service enforcing VN <-> CN <-> Buyer data separation and
// initializing the 1-1 SourcingIntakeSheet on every SourcingRequest.
@Injectable()
export class SourcingDataSeparationService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveStaffContext(actor: AccessPayload): Promise<StaffSourcingContext> {
    if (actor.role === 'admin') {
      if (
        !(await this.prisma.userRole.count({
          where: { userId: actor.sub, role: { in: ['admin_super', 'admin_ops'] } },
        }))
      )
        throw new ForbiddenException();
      return {
        userId: actor.sub,
        platformRole: actor.role,
        sourcingRole: null,
        cnTeamCodes: [],
        isVnSide: true,
        isVnLead: true,
        isCnSide: true,
        isCnLead: true,
        isCnOnly: false,
      };
    }

    const [profile, roleRows] = await Promise.all([
      this.prisma.sourcingStaffProfile.findUnique({
        where: { userId: actor.sub },
        select: { sourcingRole: true, cnTeamCodes: true, isActive: true },
      }),
      this.prisma.userRole.findMany({
        where: {
          userId: actor.sub,
          role: { in: ['vn_intake', 'vn_intake_lead', 'cn_sourcing', 'cn_sourcing_lead'] },
        },
        select: { role: true },
      }),
    ]);

    if (profile && !profile.isActive) throw new ForbiddenException();
    const heldGroups = new Set<string>(roleRows.map((r) => r.role));
    const activeProfileRole = profile?.isActive ? profile.sourcingRole : null;
    if (activeProfileRole) {
      heldGroups.add(activeProfileRole.toLowerCase());
    }

    const isVnLead = heldGroups.has('vn_intake_lead');
    const isCnLead = heldGroups.has('cn_sourcing_lead');
    const hasVn = heldGroups.has('vn_intake') || isVnLead;
    const hasCn = heldGroups.has('cn_sourcing') || isCnLead;
    // Legacy `sales` accounts without an explicit CN profile default to VN intake/sales.
    const isVnSide = hasVn || (!hasCn && actor.role === 'sales');
    const isCnSide = hasCn;

    return {
      userId: actor.sub,
      platformRole: actor.role,
      sourcingRole: activeProfileRole,
      cnTeamCodes: normalizeAssignedCnTeams(profile?.isActive ? profile.cnTeamCodes : null),
      isVnSide,
      isVnLead,
      isCnSide,
      isCnLead,
      isCnOnly: isCnSide && !isVnSide,
    };
  }

  /**
   * Blocks CN_SOURCING / CN_SOURCING_LEAD accounts from calling VN customer-PII
   * endpoints (`/admin/sourcing-requests*`, `/admin/concierge*`).
   */
  async assertVnIntakeOrAdmin(actor?: AccessPayload): Promise<void> {
    if (!actor || actor.role === 'admin') return;
    const ctx = await this.resolveStaffContext(actor);
    if (ctx.isCnOnly) {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message:
          'Tài khoản đội tìm nguồn Trung Quốc không được truy cập dữ liệu khách hàng Việt Nam.',
      });
    }
  }

  /**
   * Ensures every SourcingRequest has its 1-1 SourcingIntakeSheet initialized
   * with the 48h SLA clock and category -> CN team routing suggestion.
   */
  async createInitialIntakeSheet(
    tx: Prisma.TransactionClient,
    input: {
      requestId: string;
      createdAt: Date;
      productNameVi: string | null;
      categoryId: string | null;
      quantity: number | null;
      quantityUnit: string;
      structuredSpecs?: Array<{ label: string; value: string; unit?: string }>;
    },
  ) {
    let targetCnTeamCode: CnTeamCode | null = null;
    if (input.categoryId) {
      const cat = await tx.category.findUnique({
        where: { id: input.categoryId },
        select: { cnTeamCode: true },
      });
      if (cat?.cnTeamCode && isCnTeamCode(cat.cnTeamCode)) {
        targetCnTeamCode = cat.cnTeamCode;
      }
    }

    return tx.sourcingIntakeSheet.create({
      data: {
        requestId: input.requestId,
        status: 'NEW',
        slaDueAt: computeInitialSlaDueAt(input.createdAt),
        normalizedProductNameVi: input.productNameVi,
        normalizedSpecs: input.structuredSpecs?.map((s, i) => ({
          key: 'spec_' + (i + 1),
          labelVi: s.label,
          valueVi: s.value,
          ...(s.unit ? { unit: s.unit } : {}),
        })),
        confirmedCategoryId: input.categoryId,
        targetCnTeamCode,
        normalizedQuantity: input.quantity,
        normalizedUnit: input.quantityUnit,
        checklistState: EMPTY_INTAKE_CHECKLIST as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * CN-safe task query: enforces CN role + team scoping (`CN01..CN09`) and
   * uses `CN_SOURCING_TASK_SELECT` so customer PII is never joined or returned.
   */
  async listTasksForCnActor(
    actor: AccessPayload,
    filter?: { teamCode?: CnTeamCode; pendingOnly?: boolean },
  ) {
    const ctx = await this.resolveStaffContext(actor);
    if (!ctx.isCnSide && actor.role !== 'admin') {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Chỉ nhân sự tìm nguồn Trung Quốc hoặc admin mới truy cập hàng đợi này.',
      });
    }

    const isLeadOrAdmin = actor.role === 'admin' || ctx.sourcingRole === 'CN_SOURCING_LEAD';

    if (!isLeadOrAdmin && ctx.cnTeamCodes.length === 0) {
      return [];
    }
    if (filter?.teamCode && !isLeadOrAdmin && !ctx.cnTeamCodes.includes(filter.teamCode)) {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: `Bạn không thuộc đội ngành hàng ${filter.teamCode}.`,
      });
    }

    const rows = await this.prisma.cnSourcingTask.findMany({
      where: {
        request: { deletedAt: null },
        ...(!isLeadOrAdmin
          ? { OR: [{ acceptedByCnUserId: null }, { acceptedByCnUserId: actor.sub }] }
          : {}),
        ...(filter?.teamCode
          ? { teamCode: filter.teamCode }
          : !isLeadOrAdmin
            ? { teamCode: { in: ctx.cnTeamCodes } }
            : {}),
        ...(filter?.pendingOnly ? { completedAt: null } : {}),
      },
      orderBy: { dispatchedAt: 'desc' },
      select: CN_SOURCING_TASK_SELECT,
    });

    return assertNoCustomerPiiInCnPayload(rows);
  }

  async getTaskForCnActor(actor: AccessPayload, taskId: string) {
    const ctx = await this.resolveStaffContext(actor);
    if (!ctx.isCnSide && actor.role !== 'admin') {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Chỉ nhân sự tìm nguồn Trung Quốc hoặc admin mới truy cập phiếu này.',
      });
    }
    const isLeadOrAdmin = actor.role === 'admin' || ctx.sourcingRole === 'CN_SOURCING_LEAD';

    const task = await this.prisma.cnSourcingTask.findFirst({
      where: {
        id: taskId,
        request: { deletedAt: null },
        ...(!isLeadOrAdmin
          ? {
              teamCode: { in: ctx.cnTeamCodes },
              OR: [{ acceptedByCnUserId: null }, { acceptedByCnUserId: actor.sub }],
            }
          : {}),
      },
      select: CN_SOURCING_TASK_SELECT,
    });
    if (!task) {
      throw new NotFoundException('Phiếu tìm nguồn không tồn tại.');
    }
    return assertNoCustomerPiiInCnPayload(task);
  }

  /**
   * Buyer-safe proposal query: strictly verifies RFQ ownership (404 on IDOR)
   * and uses `BUYER_OPTION_PROPOSAL_SELECT` so WarehouseSupplier WeChat /
   * phone / 1688 links / legal credit codes are never joined or returned.
   */
  async listProposalsForBuyer(buyerId: string, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      const board = await buyerBoard(tx, buyerId, requestId);
      const proposals = await tx.sourcingOptionProposal.findMany({
        where: {
          requestId,
          status: { in: ['PUBLISHED', 'SELECTED'] },
          publishedAt: { not: null },
          flowRevisions: board
            ? { some: { kind: 'PUBLICATION', id: { in: board.ids } } }
            : { none: { kind: 'PUBLICATION' } },
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: BUYER_OPTION_PROPOSAL_SELECT,
      });

      for (const proposal of proposals) {
        if (!Array.isArray(proposal.mediaFileIds) || !proposal.mediaFileIds.length) continue;
        const rev = await tx.sourcingRevision.findFirst({
          where: {
            requestId,
            kind: 'PUBLICATION',
            proposalId: proposal.id,
            id: { in: board?.ids ?? [] },
          },
          orderBy: { version: 'desc' },
          select: {
            files: {
              select: {
                fileId: true,
                file: true,
                grants: { where: { target: 'BUYER' }, orderBy: { sequence: 'desc' }, take: 1 },
              },
            },
          },
        });
        const visible: string[] = [];
        for (const row of rev?.files ?? []) {
          if (
            proposal.mediaFileIds.includes(row.fileId) &&
            safePublishedFile(row.file, row.grants[0]) &&
            !(await hasWarehouseEvidence(tx, [row.fileId]))
          )
            visible.push(row.fileId);
        }
        proposal.mediaFileIds = proposal.mediaFileIds.filter(
          (id) => typeof id === 'string' && visible.includes(id),
        );
      }
      return assertNoSupplierSecretsInBuyerPayload(
        proposals.map((p) => ({ ...p, boardVersion: board?.version })),
      );
    });
  }
}
