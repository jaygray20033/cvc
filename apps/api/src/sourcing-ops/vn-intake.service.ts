import {
  type CnTeamCode,
  computeInitialSlaDueAt,
  computeSourcingSlaState,
  EMPTY_INTAKE_CHECKLIST,
  type IntakeChecklistState,
  isCnTeamCode,
  isIntakeChecklistComplete,
  type NormalizedBilingualSpec,
  normalizeIntakeChecklist,
  quoteTotal,
  type SourcingIntakeStatusCode,
  sourcingIntakeTransition,
  vnUnitPrice,
} from '@cvc/shared';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { currentQuote, revisionInfo, revisionSelect } from './cn-revision';
import {
  approvalReader,
  checkApproval,
  proposalVersion,
  saveApproval,
  saveUpdateDraft,
} from './proposal-approval';
import { publicationHistory } from './proposal-history';
import { assertContactFile, contactFile, dispatchFiles, reviewedFiles } from './rfq-file-review';
import { checkTechnicalFields, RfqTranslationService } from './rfq-translation.service';
import {
  assertNoCustomerPiiInCnPayload,
  assertNoSupplierSecretsInBuyerPayload,
  assertPiiFreeNotesForCn,
  buildAnonymizedSupplierSummary,
  CN_SOURCING_TASK_SELECT,
  cnReferenceLinks,
  proposalText,
} from './sourcing-data-access';
import {
  SourcingDataSeparationService,
  type StaffSourcingContext,
} from './sourcing-data-separation.service';
import { mayDeliver, queueTeamNotices } from './sourcing-notice';
import { editVersion, mapWriteConflict, recordBatch, staleWrite } from './sourcing-write';
import { lockActiveTeam } from './team-registry';
import { vnComparison } from './vn-comparison';
import type {
  ApprovalInput,
  ApproveUpdateInput,
  SendUpdateInput,
  UpdateDraftInput,
} from './vn-intake.dto';
import type {
  AddCustomerContactLogInput,
  DispatchToCnInput,
  PublishOptionsInput,
  ReassignVnIntakeInput,
  UpdateVnIntakeSheetInput,
  VnIntakeQueueQueryInput,
  VnReplyClarificationInput,
} from './vn-intake.dto';
import { warehouseRights } from './warehouse-access';

const POST_SLA_STATUSES = new Set<string>(['PROPOSALS_PUBLISHED', 'DEAL_ROOM_OPENED']);

type ReviewQuote = Prisma.WarehouseQuoteHistoryGetPayload<{ include: { warehouseSupplier: true } }>;

function supplierSecrets(quote: ReviewQuote) {
  const s = quote.warehouseSupplier;
  return [
    s.legalNameZh,
    s.displayNameVi,
    s.unifiedSocialCreditCode,
    s.contactName,
    s.contactPhone,
    s.contactWechat,
    s.websiteUrl,
    s.source1688Url,
    quote.sourceNote,
    quote.sourceChannel,
    s.internalNotes,
  ].filter((value) => value && value.trim().length >= 2);
}

function validateOption(
  option: ApprovalInput['option'],
  index: number,
  allSecrets: ReturnType<typeof supplierSecrets>,
  demand: number | null,
  specs: NormalizedBilingualSpec[],
) {
  const privateField = Object.entries({
    deliveryConditions: option.terms.deliveryConditions,
    paymentTerms: option.terms.paymentTerms,
    warrantyTerms: option.terms.warrantyTerms,
    notes: option.notes,
  }).find(([, value]) => value && !proposalText(value, allSecrets))?.[0];
  if (privateField || option.specs.some((s) => !proposalText(s.offered, allSecrets)))
    throw new UnprocessableEntityException({
      code: 'PROPOSAL_PRIVATE_DATA',
      details: { index, field: privateField ?? 'specs' },
      message: 'Hãy bỏ tên NCC, thông tin liên hệ và dữ liệu nội bộ khỏi nội dung gửi khách.',
    });
  const price = new Prisma.Decimal(option.priceCny);
  const rate = new Prisma.Decimal(option.exchangeRate);
  const terms = option.terms;
  const unit = vnUnitPrice(option.priceCny, option.exchangeRate);
  if (!unit || (demand !== null && terms.moq > demand))
    throw new UnprocessableEntityException({
      code: 'INVALID_PROPOSAL_TERMS',
      message: !unit ? 'Đơn giá quy đổi ngoài phạm vi.' : 'MOQ vượt số lượng khách yêu cầu.',
      details: { index, field: !unit ? 'priceCny' : 'terms.moq' },
    });
  const displayVnd = new Prisma.Decimal(unit);
  if (option.specs.length !== specs.length)
    throw new UnprocessableEntityException('Review all requested specifications');
  const rows = specs.map((spec) => {
    const offered = option.specs.find((s) => s.key === spec.key)?.offered;
    if (!offered) throw new UnprocessableEntityException('Missing offered specification');
    return {
      key: spec.key,
      label: spec.labelVi,
      requested: spec.valueVi,
      unit: spec.unit ?? '',
      offered,
      matches: offered === spec.valueVi,
    };
  });

  return { price, rate, terms, unit, displayVnd, rows };
}
function parseNormalizedSpecs(raw: unknown): NormalizedBilingualSpec[] {
  if (!Array.isArray(raw)) return [];
  const rows: NormalizedBilingualSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const labelVi = typeof obj.labelVi === 'string' ? obj.labelVi.trim() : '';
    const valueVi = typeof obj.valueVi === 'string' ? obj.valueVi.trim() : '';
    if (!labelVi || !valueVi) continue;
    rows.push({
      key:
        typeof obj.key === 'string' && obj.key.trim() ? obj.key.trim() : `spec_${rows.length + 1}`,
      labelVi,
      labelZh:
        typeof obj.labelZh === 'string' && obj.labelZh.trim() ? obj.labelZh.trim() : undefined,
      valueVi,
      valueZh:
        typeof obj.valueZh === 'string' && obj.valueZh.trim() ? obj.valueZh.trim() : undefined,
      unit: typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim() : undefined,
    });
  }
  return rows;
}

function buildInitialSpecsFromCustomerStructuredSpecs(raw: unknown): NormalizedBilingualSpec[] {
  if (!Array.isArray(raw)) return [];
  const rows: NormalizedBilingualSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label =
      typeof obj.label === 'string'
        ? obj.label.trim()
        : typeof obj.name === 'string'
          ? obj.name.trim()
          : '';
    const value = typeof obj.value === 'string' ? obj.value.trim() : '';
    if (!label || !value) continue;
    rows.push({
      key: `spec_${rows.length + 1}`,
      labelVi: label,
      valueVi: value,
      unit: typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim() : undefined,
    });
  }
  return rows;
}

// H5.2 — Vietnam Intake Portal service:
// - 6 daily shift KPIs & 48h SLA queue
// - Atomic concurrency claim lock (`409 Conflict` when two staff click simultaneously)
// - Team Lead (`VN_INTAKE_LEAD` / `admin`) backlog filtering & reassignment
// - Read-only immutable customer original submission + Customer Contact Log (SLA pause/resume)
// - Internal normalized sheet + automatic 40-category -> CN01..CN09 mapping
// - Mandatory 5-item checklist gate + PII-stripped bilingual handoff sheet to China
@Injectable()
export class VnIntakeService {
  private readonly logger = new Logger(VnIntakeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dataSeparation: SourcingDataSeparationService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly translations?: RfqTranslationService,
  ) {}

  private async requireVnActorContext(actor: AccessPayload): Promise<StaffSourcingContext> {
    await this.dataSeparation.assertVnIntakeOrAdmin(actor);
    const ctx = await this.dataSeparation.resolveStaffContext(actor);
    if (!ctx.isVnSide && actor.role !== 'admin') {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Chỉ nhân viên bộ phận Tiếp nhận Việt Nam hoặc Admin mới được truy cập.',
      });
    }
    return ctx;
  }

  private actorTransitionRole(ctx: StaffSourcingContext): string {
    if (ctx.platformRole === 'admin') return 'admin';
    if (ctx.isVnLead) return 'vn_intake_lead';
    if (ctx.sourcingRole === 'VN_INTAKE') return 'vn_intake';
    return 'sales';
  }

  /**
   * Lazy backfill so any legacy or seeded SourcingRequest without a 1-1
   * SourcingIntakeSheet automatically gets one on first queue/detail access.
   */
  private async ensureMissingIntakeSheets(requestId?: string): Promise<void> {
    const missing = await this.prisma.sourcingRequest.findMany({
      where: {
        deletedAt: null,
        ...(requestId ? { id: requestId } : {}),
        intakeSheet: { is: null },
      },
      take: 100,
      select: {
        id: true,
        productName: true,
        title: true,
        categoryId: true,
        quantity: true,
        quantityUnit: true,
        structuredSpecs: true,
        assignedToId: true,
        createdAt: true,
        updatedAt: true,
        category: { select: { cnTeamCode: true } },
      },
    });

    for (const req of missing) {
      const targetCnTeamCode =
        req.category?.cnTeamCode && isCnTeamCode(req.category.cnTeamCode)
          ? req.category.cnTeamCode
          : null;
      const initialSpecs = buildInitialSpecsFromCustomerStructuredSpecs(req.structuredSpecs);
      try {
        await this.prisma.sourcingIntakeSheet.create({
          data: {
            requestId: req.id,
            status: req.assignedToId ? 'IN_REVIEW' : 'NEW',
            claimedByVnUserId: req.assignedToId,
            claimedAt: req.assignedToId ? req.updatedAt : null,
            slaDueAt: computeInitialSlaDueAt(req.createdAt),
            normalizedProductNameVi: req.productName ?? req.title,
            confirmedCategoryId: req.categoryId,
            targetCnTeamCode,
            normalizedSpecs:
              initialSpecs.length > 0
                ? (initialSpecs as unknown as Prisma.InputJsonValue)
                : undefined,
            normalizedQuantity: req.quantity,
            normalizedUnit: req.quantityUnit,
            checklistState: EMPTY_INTAKE_CHECKLIST as unknown as Prisma.InputJsonValue,
          },
        });
      } catch {
        // Ignore unique race if another request backfilled concurrently.
      }
    }
  }

  async listCategoriesAndTeams(actor: AccessPayload) {
    await this.requireVnActorContext(actor);
    const categories = await this.prisma.category.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortIndex: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        parentId: true,
        name: true,
        slug: true,
        nameZh: true,
        nameEn: true,
        cnTeamCode: true,
      },
    });
    return {
      categories,
      cnTeams: await this.prisma.cnSourcingTeam.findMany({ orderBy: { code: 'asc' } }),
    };
  }

  private canReceiveSheet(u: {
    userRoles: { role: string }[];
    sourcingStaffProfile: { isActive: boolean; sourcingRole: string } | null;
  }) {
    if (u.sourcingStaffProfile?.isActive === false) return false;
    const roles = new Set(u.userRoles.map((r) => r.role));
    const profileRole = u.sourcingStaffProfile?.isActive
      ? u.sourcingStaffProfile.sourcingRole
      : null;
    const isCn =
      roles.has('cn_sourcing') ||
      roles.has('cn_sourcing_lead') ||
      profileRole === 'CN_SOURCING' ||
      profileRole === 'CN_SOURCING_LEAD';
    const isVn =
      roles.has('admin') ||
      roles.has('vn_intake') ||
      roles.has('vn_intake_lead') ||
      profileRole === 'VN_INTAKE' ||
      profileRole === 'VN_INTAKE_LEAD' ||
      (!isCn && roles.has('sales'));
    return isVn;
  }
  async listVnIntakeStaff(actor: AccessPayload) {
    const ctx = await this.requireVnActorContext(actor);
    if (!ctx.isVnLead)
      throw new ForbiddenException('Chỉ trưởng nhóm VN hoặc admin được chọn nhân sự.');
    const users = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: {
          some: {
            role: { in: ['sales', 'admin', 'vn_intake', 'vn_intake_lead'] },
          },
        },
      },
      orderBy: { email: 'asc' },
      select: {
        id: true,
        email: true,
        profile: { select: { displayName: true } },
        userRoles: { select: { role: true } },
        sourcingStaffProfile: {
          select: { sourcingRole: true, isActive: true },
        },
      },
    });

    // Exclude CN-only accounts from VN intake assignee picker.
    const eligible = users.filter((u) => {
      return this.canReceiveSheet(u);
    });

    const workloadCounts = await this.prisma.sourcingIntakeSheet.groupBy({
      by: ['claimedByVnUserId'],
      where: {
        claimedByVnUserId: { in: eligible.map((u) => u.id) },
        status: { notIn: ['PROPOSALS_PUBLISHED', 'DEAL_ROOM_OPENED'] },
      },
      _count: { _all: true },
    });
    const countByUser = new Map<string, number>();
    for (const row of workloadCounts) {
      if (row.claimedByVnUserId) {
        countByUser.set(row.claimedByVnUserId, row._count._all);
      }
    }

    return {
      items: eligible.map((u) => ({
        roles: u.userRoles.map((r) => r.role),
        id: u.id,
        email: u.email,
        displayName: u.profile?.displayName ?? null,
        sourcingRole: u.sourcingStaffProfile?.isActive ? u.sourcingStaffProfile.sourcingRole : null,
        activeSheetCount: countByUser.get(u.id) ?? 0,
      })),
    };
  }

  async getDashboardAndQueue(
    actor: AccessPayload,
    query: VnIntakeQueueQueryInput,
    now = new Date(),
  ) {
    const ctx = await this.requireVnActorContext(actor);
    await this.ensureMissingIntakeSheets();

    // Base visibility scope:
    // - VN_INTAKE_LEAD / admin see the entire department queue and can filter by any assignee.
    // - VN_INTAKE / sales see unclaimed tickets + their own claimed tickets.
    const visibilityWhere: Prisma.SourcingIntakeSheetWhereInput = {
      request: { deletedAt: null },
      ...(!ctx.isVnLead
        ? {
            OR: [{ claimedByVnUserId: null }, { claimedByVnUserId: actor.sub }],
          }
        : {}),
    };

    const allVisibleForKpi = await this.prisma.sourcingIntakeSheet.findMany({
      where: visibilityWhere,
      select: {
        id: true,
        status: true,
        claimedByVnUserId: true,
        slaDueAt: true,
        slaPausedAt: true,
        slaBreached: true,
        proposalsPublishedAt: true,
      },
    });

    let unclaimedNewCount = 0;
    let inReviewCount = 0;
    let waitingCustomerCount = 0;
    let warningUnder12hCount = 0;
    let breachedOver48hCount = 0;
    let cnQuotedReadyCount = 0;

    for (const row of allVisibleForKpi) {
      const completedAt =
        row.proposalsPublishedAt ?? (POST_SLA_STATUSES.has(row.status) ? row.slaDueAt : null);
      const sla = computeSourcingSlaState(
        {
          slaDueAt: row.slaDueAt,
          slaPausedAt: row.slaPausedAt,
          completedOrPublishedAt: completedAt,
        },
        now,
      );
      const isOpenSla = !completedAt;

      if (row.status === 'NEW' && !row.claimedByVnUserId) unclaimedNewCount += 1;
      if (row.status === 'IN_REVIEW') inReviewCount += 1;
      if (row.status === 'WAITING_CUSTOMER_INFO') waitingCustomerCount += 1;
      if (row.status === 'CN_QUOTED') cnQuotedReadyCount += 1;
      if (isOpenSla && !sla.isPaused && sla.isWarning) warningUnder12hCount += 1;
      if (isOpenSla && (sla.isBreached || row.slaBreached)) breachedOver48hCount += 1;
    }

    // Build filtered queue query
    const whereAnd: Prisma.SourcingIntakeSheetWhereInput[] = [visibilityWhere];

    if (query.status) {
      whereAnd.push({ status: query.status });
    }
    if (query.teamCode) {
      whereAnd.push({ targetCnTeamCode: query.teamCode });
    }
    if (query.claimedBy) {
      if (query.claimedBy === 'unclaimed') {
        whereAnd.push({ claimedByVnUserId: null });
      } else if (query.claimedBy === 'me') {
        whereAnd.push({ claimedByVnUserId: actor.sub });
      } else if (ctx.isVnLead) {
        whereAnd.push({ claimedByVnUserId: query.claimedBy });
      } else {
        throw new ForbiddenException({
          code: ErrorCode.Forbidden,
          message:
            'Chỉ Trưởng nhóm Tiếp nhận VN hoặc Admin mới được lọc tồn đọng theo nhân viên khác.',
        });
      }
    }

    if (query.q) {
      const q = query.q;
      whereAnd.push({
        OR: [
          { normalizedProductNameVi: { contains: q } },
          { normalizedProductNameZh: { contains: q } },
          { request: { requestNo: { contains: q } } },
          { request: { productName: { contains: q } } },
          { request: { title: { contains: q } } },
          { request: { companyName: { contains: q } } },
          { request: { contactFullName: { contains: q } } },
        ],
      });
    }

    const rows = await this.prisma.sourcingIntakeSheet.findMany({
      where: { AND: whereAnd },
      orderBy: [{ slaDueAt: 'asc' }, { createdAt: 'desc' }],
      include: {
        claimedByVnUser: {
          select: {
            id: true,
            email: true,
            profile: { select: { displayName: true } },
          },
        },
        confirmedCategory: {
          select: {
            id: true,
            name: true,
            slug: true,
            nameZh: true,
            cnTeamCode: true,
          },
        },
        request: {
          select: {
            id: true,
            requestNo: true,
            status: true,
            productName: true,
            title: true,
            quantity: true,
            quantityUndetermined: true,
            quantityUnit: true,
            categoryUnknownByCustomer: true,
            customerEntityType: true,
            companyName: true,
            contactFullName: true,
            contactName: true,
            preferredReplyChannels: true,
            createdAt: true,
            category: {
              select: { id: true, name: true, nameZh: true, cnTeamCode: true },
            },
          },
        },
      },
    });

    const mapped = rows
      .map((sheet) => {
        const completedAt =
          sheet.proposalsPublishedAt ??
          (POST_SLA_STATUSES.has(sheet.status) ? sheet.slaDueAt : null);
        const sla = computeSourcingSlaState(
          {
            slaDueAt: sheet.slaDueAt,
            slaPausedAt: sheet.slaPausedAt,
            completedOrPublishedAt: completedAt,
          },
          now,
        );
        const checklist = normalizeIntakeChecklist(sheet.checklistState);
        const checklistCheckedCount = Object.values(checklist).filter(Boolean).length;
        const isOpenSla = !completedAt;

        return {
          id: sheet.id,
          requestId: sheet.requestId,
          requestNo: sheet.request.requestNo,
          rfqStatus: sheet.request.status,
          status: sheet.status,
          productDisplayVi:
            sheet.normalizedProductNameVi ?? sheet.request.productName ?? sheet.request.title,
          productDisplayZh: sheet.normalizedProductNameZh,
          customerProductOriginal: sheet.request.productName ?? sheet.request.title,
          categoryUnknownByCustomer: sheet.request.categoryUnknownByCustomer,
          confirmedCategory: sheet.confirmedCategory ?? sheet.request.category,
          targetCnTeamCode: sheet.targetCnTeamCode,
          quantity: sheet.normalizedQuantity ?? sheet.request.quantity,
          quantityUndetermined: sheet.request.quantityUndetermined,
          unit: sheet.normalizedUnit ?? sheet.request.quantityUnit,
          customerDisplayName:
            sheet.request.companyName ??
            sheet.request.contactFullName ??
            sheet.request.contactName ??
            null,
          customerEntityType: sheet.request.customerEntityType,
          preferredReplyChannels: Array.isArray(sheet.request.preferredReplyChannels)
            ? sheet.request.preferredReplyChannels
            : [],
          claimedBy: sheet.claimedByVnUser
            ? {
                id: sheet.claimedByVnUser.id,
                email: sheet.claimedByVnUser.email,
                displayName: sheet.claimedByVnUser.profile?.displayName ?? null,
              }
            : null,
          claimedAt: sheet.claimedAt,
          checklistCheckedCount,
          checklistComplete: checklistCheckedCount === 5,
          sla: {
            slaDueAt: sla.slaDueAt,
            isPaused: sla.isPaused,
            remainingMs: sla.remainingMs,
            isWarning: isOpenSla && !sla.isPaused && sla.isWarning,
            isBreached: sla.isBreached || sheet.slaBreached,
            completedAt,
          },
          createdAt: sheet.request.createdAt,
          dispatchedToCnAt: sheet.dispatchedToCnAt,
        };
      })
      .filter((item) => {
        switch (query.slaFilter) {
          case 'UNCLAIMED':
            return !item.claimedBy && item.status === 'NEW';
          case 'IN_REVIEW':
            return item.status === 'IN_REVIEW';
          case 'WAITING_CUSTOMER':
            return item.status === 'WAITING_CUSTOMER_INFO';
          case 'WARNING_12H':
            return item.sla.isWarning;
          case 'BREACHED':
            return !item.sla.completedAt && item.sla.isBreached;
          case 'CN_QUOTED':
            return item.status === 'CN_QUOTED';
          case 'ALL':
          default:
            return true;
        }
      });

    const total = mapped.length;
    const start = (query.page - 1) * query.limit;
    const items = mapped.slice(start, start + query.limit);

    return {
      viewerContext: {
        userId: actor.sub,
        platformRole: actor.role,
        sourcingRole: ctx.sourcingRole,
        isLeadOrAdmin: ctx.isVnLead,
      },
      kpis: {
        unclaimedNewCount,
        inReviewCount,
        waitingCustomerCount,
        warningUnder12hCount,
        breachedOver48hCount,
        cnQuotedReadyCount,
      },
      items,
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  private async buildBilingualHandoffPreview(
    sheet: {
      requestId: string;
      requestNo: string;
      targetCnTeamCode: string | null;
      normalizedProductNameVi: string | null;
      normalizedProductNameZh: string | null;
      confirmedCategory: {
        id: string;
        name: string;
        nameZh: string | null;
        cnTeamCode: string | null;
      } | null;
      normalizedSpecs: NormalizedBilingualSpec[];
      normalizedQuantity: number | null;
      quantityUndetermined: boolean;
      normalizedUnit: string | null;
      internalNotesForCn: string | null;
      targetUnitPrice: string | null;
      targetCurrency: string;
      referenceLinks: string[];
      technicalAttachments: Array<{
        id: string;
        fileObjectId: string;
        kind: string;
        declaredMime: string;
        sizeBytes: number;
      }>;
      slaDueAt: Date;
      dispatchedToCnAt: Date | null;
    },
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const teamDef = sheet.targetCnTeamCode
      ? await db.cnSourcingTeam.findUnique({ where: { code: sheet.targetCnTeamCode } })
      : null;

    // Strictly technical, bilingual & 100% free of customer PII keys/values.
    return assertNoCustomerPiiInCnPayload({
      documentCode: `HANDOFF-${sheet.requestNo}`,
      requestId: sheet.requestId,
      requestNo: sheet.requestNo,
      targetCnTeam: teamDef
        ? {
            code: teamDef.code,
            nameVi: teamDef.nameVi,
            nameZh: teamDef.nameZh,
          }
        : null,
      productNameVi: sheet.normalizedProductNameVi,
      productNameZh: sheet.normalizedProductNameZh,
      category: sheet.confirmedCategory
        ? {
            id: sheet.confirmedCategory.id,
            nameVi: sheet.confirmedCategory.name,
            nameZh: sheet.confirmedCategory.nameZh,
          }
        : null,
      quantity: sheet.normalizedQuantity,
      quantityUndetermined: sheet.quantityUndetermined,
      unit: sheet.normalizedUnit,
      specifications: sheet.normalizedSpecs,
      technicalNotesForCn: sheet.internalNotesForCn,
      targetUnitPrice: sheet.targetUnitPrice,
      targetCurrency: sheet.targetCurrency,
      referenceLinks: sheet.referenceLinks,
      attachments: sheet.technicalAttachments,
      slaDueAt: sheet.slaDueAt,
      dispatchedToCnAt: sheet.dispatchedToCnAt,
      customerPiiStripped: true,
    });
  }

  async authorizeTechnicalReview(
    actor: AccessPayload,
    requestId: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const ctx = await this.requireVnActorContext(actor);
    if (actor.role !== 'sales') throw new ForbiddenException();
    const sheet = await db.sourcingIntakeSheet.findUnique({
      where: { requestId },
      select: {
        claimedByVnUserId: true,
        request: { select: { deletedAt: true, assignedToId: true } },
      },
    });
    if (!sheet || sheet.request.deletedAt) throw new NotFoundException();
    if (
      !ctx.isVnLead &&
      (sheet.claimedByVnUserId !== actor.sub || sheet.request.assignedToId !== actor.sub)
    )
      throw new ForbiddenException();
  }

  async getSheetDetail(actor: AccessPayload, requestId: string, now = new Date()) {
    const ctx = await this.requireVnActorContext(actor);
    await this.ensureMissingIntakeSheets(requestId);

    const sheet = await this.prisma.sourcingIntakeSheet.findUnique({
      where: { requestId },
      include: {
        claimedByVnUser: {
          select: {
            id: true,
            email: true,
            profile: { select: { displayName: true } },
          },
        },
        confirmedCategory: {
          select: {
            id: true,
            name: true,
            slug: true,
            nameZh: true,
            nameEn: true,
            cnTeamCode: true,
          },
        },
        contactLogs: {
          orderBy: [{ contactedAt: 'desc' }, { sheetVersion: 'desc' }],
          include: {
            files: {
              include: {
                fileObject: { select: { declaredMime: true, detectedMime: true, sizeBytes: true } },
              },
            },
            staffUser: {
              select: {
                id: true,
                email: true,
                profile: { select: { displayName: true } },
              },
            },
          },
        },
        cnTasks: {
          orderBy: { dispatchedAt: 'desc' },
          include: {
            clarifications: {
              orderBy: { createdAt: 'asc' },
            },
          },
        },
        request: {
          include: {
            dealRoom: {
              select: {
                id: true,
                members: { where: { userId: actor.sub }, select: { id: true } },
                order: { select: { currency: true } },
              },
            },
            buyer: {
              select: {
                id: true,
                email: true,
                phone: true,
                profile: { select: { displayName: true } },
              },
            },
            category: {
              select: {
                id: true,
                name: true,
                slug: true,
                nameZh: true,
                cnTeamCode: true,
              },
            },
            attachments: {
              orderBy: { sortIndex: 'asc' },
              include: {
                fileObject: {
                  select: {
                    id: true,
                    s3Key: true,
                    declaredMime: true,
                    sizeBytes: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!sheet || sheet.request.deletedAt) {
      throw new NotFoundException('Phiếu yêu cầu tìm nguồn không tồn tại.');
    }

    if (!ctx.isVnLead && sheet.claimedByVnUserId && sheet.claimedByVnUserId !== actor.sub)
      throw new ForbiddenException('Phiếu này đang do nhân viên khác phụ trách.');
    const completedAt =
      sheet.proposalsPublishedAt ?? (POST_SLA_STATUSES.has(sheet.status) ? sheet.slaDueAt : null);
    const sla = computeSourcingSlaState(
      {
        slaDueAt: sheet.slaDueAt,
        slaPausedAt: sheet.slaPausedAt,
        completedOrPublishedAt: completedAt,
      },
      now,
    );
    const isOpenSla = !completedAt;

    const checklistState = normalizeIntakeChecklist(sheet.checklistState);
    const checklistComplete = isIntakeChecklistComplete(checklistState);
    const normalizedSpecs = parseNormalizedSpecs(sheet.normalizedSpecs);
    const initialFallbackSpecs = Array.isArray(sheet.normalizedSpecs)
      ? normalizedSpecs
      : buildInitialSpecsFromCustomerStructuredSpecs(sheet.request.structuredSpecs);

    const effectiveCategoryId = sheet.confirmedCategoryId ?? sheet.request.categoryId;
    const effectiveProductVi =
      sheet.normalizedProductNameVi ?? sheet.request.productName ?? sheet.request.title;

    const referenceLinks = Array.isArray(sheet.request.referenceLinks)
      ? sheet.request.referenceLinks.filter((u): u is string => typeof u === 'string')
      : [];

    const internal = new Set<string>();
    const reviewed = await reviewedFiles(
      this.prisma,
      [
        ...sheet.request.attachments,
        ...sheet.contactLogs.flatMap((log) => (log.files ?? []).filter((file) => file.addedAt)),
      ],
      requestId,
      sheet.cnTasks[0]?.id,
      internal,
    );
    const attachments = sheet.request.attachments
      .filter(
        (
          att,
        ): att is typeof att & {
          fileObjectId: string;
          fileObject: NonNullable<typeof att.fileObject>;
        } => Boolean(att.fileObjectId && att.fileObject),
      )
      .map((att) => ({
        id: att.id,
        fileObjectId: att.fileObjectId,
        kind: att.kind,
        approvedForCn: reviewed.has(att.id),
        internalOnly: internal.has(att.id),
        reviewTaskId: sheet.cnTasks[0]?.id ?? null,
        sortIndex: att.sortIndex,
        fileName: att.fileObject.s3Key.split('/').pop() ?? att.fileObjectId,
        declaredMime: att.fileObject.declaredMime,
        sizeBytes: att.fileObject.sizeBytes,
      }));

    const sentRevision = sheet.dispatchedToCnAt
      ? await this.prisma.sourcingRevision.findFirst({
          where: { requestId, kind: 'VN_DISPATCH', approvedAt: { not: null } },
          orderBy: { version: 'desc' },
          select: { fields: true },
        })
      : null;
    const stored = sentRevision?.fields;
    const dispatchedHandoff =
      stored && typeof stored === 'object' && !Array.isArray(stored)
        ? (stored.handoff ?? null)
        : null;
    const bilingualHandoffPreview = await this.buildBilingualHandoffPreview({
      requestId: sheet.requestId,
      requestNo: sheet.request.requestNo,
      targetCnTeamCode: sheet.targetCnTeamCode,
      normalizedProductNameVi: effectiveProductVi,
      normalizedProductNameZh: sheet.normalizedProductNameZh,
      confirmedCategory: sheet.confirmedCategory ?? sheet.request.category,
      normalizedSpecs: initialFallbackSpecs,
      normalizedQuantity: sheet.normalizedQuantity ?? sheet.request.quantity,
      quantityUndetermined: sheet.request.quantityUndetermined,
      normalizedUnit: sheet.normalizedUnit ?? sheet.request.quantityUnit,
      internalNotesForCn: sheet.internalNotesForCn,
      targetUnitPrice:
        (sheet.request.targetUnitPrice ?? sheet.request.targetPrice)?.toString() ?? null,
      targetCurrency: sheet.request.targetCurrency,
      referenceLinks: cnReferenceLinks(referenceLinks, sheet.request),
      technicalAttachments: [
        ...attachments
          .filter((a) => a.approvedForCn)
          .map(({ id, fileObjectId, kind, declaredMime, sizeBytes }) => ({
            id,
            fileObjectId,
            kind,
            declaredMime,
            sizeBytes,
          })),
        ...sheet.contactLogs.flatMap((log) =>
          (log.files ?? [])
            .filter((f) => f.addedAt && reviewed.has(f.id))
            .map((f) => ({
              id: f.id,
              fileObjectId: f.fileObjectId,
              kind: f.fileObject.declaredMime === 'application/pdf' ? 'SPEC_DOCUMENT' : 'MEDIA',
              declaredMime: f.fileObject.declaredMime,
              sizeBytes: f.fileObject.sizeBytes,
            })),
        ),
      ],
      slaDueAt: sheet.slaDueAt,
      dispatchedToCnAt: sheet.dispatchedToCnAt,
    });

    const linkedRoom = sheet.request.dealRoom;
    const roomAccessDenied = !!linkedRoom && actor.role !== 'admin' && !linkedRoom.members.length;
    const isClaimedByMe = sheet.claimedByVnUserId === actor.sub;
    const canClaim =
      !sheet.claimedByVnUserId &&
      sheet.status === 'NEW' &&
      ['OPEN', 'QUOTED'].includes(sheet.request.status);
    const active = ['OPEN', 'QUOTED'].includes(sheet.request.status);
    const canEdit = active && (ctx.isVnLead || isClaimedByMe);

    return {
      viewerContext: {
        userId: actor.sub,
        isLeadOrAdmin: ctx.isVnLead,
        isClaimedByMe,
        canClaim,
        canEdit,
        canReassign: active && ctx.isVnLead,
      },
      // Left Column — Read-only 100% immutable customer submission
      customerOriginal: {
        requestId: sheet.request.id,
        requestNo: sheet.request.requestNo,
        workflow: sheet.request.workflow,
        rfqStatus: sheet.request.status,
        roomAccessDenied,
        dealRoomId: roomAccessDenied ? null : (linkedRoom?.id ?? null),
        orderCurrency: roomAccessDenied ? null : (linkedRoom?.order?.currency ?? null),
        createdAt: sheet.request.createdAt,
        productName: sheet.request.productName ?? sheet.request.title,
        title: sheet.request.title,
        content: sheet.request.content,
        category: sheet.request.category,
        categoryUnknownByCustomer: sheet.request.categoryUnknownByCustomer,
        categoryBreadcrumbSnapshot: sheet.request.categoryBreadcrumbSnapshot,
        specFilesProvided: sheet.request.specFilesProvided,
        structuredSpecs: Array.isArray(sheet.request.structuredSpecs)
          ? sheet.request.structuredSpecs
          : [],
        additionalRequirements: sheet.request.additionalRequirements,
        referenceLinks,
        attachments,
        quantity: sheet.request.quantity,
        quantityUndetermined: sheet.request.quantityUndetermined,
        quantityUnit: sheet.request.quantityUnit,
        targetUnitPrice:
          sheet.request.targetUnitPrice?.toString() ??
          sheet.request.targetPrice?.toString() ??
          null,
        targetCurrency: sheet.request.targetCurrency,
        market: sheet.request.market,
        expiresAt: sheet.request.expiresAt,
        customerEntityType: sheet.request.customerEntityType,
        companyName: sheet.request.companyName,
        contactFullName:
          sheet.request.contactFullName ??
          sheet.request.contactName ??
          sheet.request.buyer.profile?.displayName ??
          null,
        contactPhone: sheet.request.contactPhone ?? sheet.request.buyer.phone ?? null,
        contactZalo: sheet.request.contactZalo,
        contactEmail: sheet.request.contactEmail ?? sheet.request.buyer.email,
        preferredReplyChannels: Array.isArray(sheet.request.preferredReplyChannels)
          ? sheet.request.preferredReplyChannels
          : [],
        customerOriginalPayload: sheet.request.customerOriginalPayload,
      },
      // Right Column — Internal normalized sheet, 48h SLA, Contact Logs & 5-item Checklist
      intakeSheet: {
        version: sheet.updatedAt,
        id: sheet.id,
        requestId: sheet.requestId,
        status: sheet.status,
        claimedBy: sheet.claimedByVnUser
          ? {
              id: sheet.claimedByVnUser.id,
              email: sheet.claimedByVnUser.email,
              displayName: sheet.claimedByVnUser.profile?.displayName ?? null,
            }
          : null,
        claimedAt: sheet.claimedAt,
        sla: {
          slaDueAt: sla.slaDueAt,
          slaPausedAt: sheet.slaPausedAt,
          slaPausedTotalMs: Number(sheet.slaPausedTotalMs),
          isPaused: sla.isPaused,
          remainingMs: sla.remainingMs,
          isWarning: isOpenSla && !sla.isPaused && sla.isWarning,
          isBreached: sla.isBreached || sheet.slaBreached,
          completedAt,
        },
        normalizedProductNameVi: effectiveProductVi,
        normalizedProductNameZh: sheet.normalizedProductNameZh,
        confirmedCategoryId: effectiveCategoryId,
        confirmedCategory: sheet.confirmedCategory ?? sheet.request.category,
        targetCnTeamCode: sheet.targetCnTeamCode,
        normalizedSpecs: initialFallbackSpecs,
        normalizedQuantity: sheet.normalizedQuantity ?? sheet.request.quantity,
        normalizedUnit: sheet.normalizedUnit ?? sheet.request.quantityUnit,
        internalNotesForCn: sheet.internalNotesForCn,
        checklistState,
        checklistComplete,
        dispatchedToCnAt: sheet.dispatchedToCnAt,
        proposalsPublishedAt: sheet.proposalsPublishedAt,
        contactLogs: sheet.contactLogs.map((log) => ({
          speaker:
            log.slaAction === 'CUSTOMER' || log.slaAction === 'RESUME' ? 'CUSTOMER' : 'STAFF',
          files: (log.files ?? []).map((link) => ({
            id: link.id,
            fileObjectId: link.fileObjectId,
            mime: link.fileObject.detectedMime ?? link.fileObject.declaredMime,
            sizeBytes: link.fileObject.sizeBytes,
            addedAt: link.addedAt,
            approvedForCn: reviewed.has(link.id),
            internalOnly: internal.has(link.id),
            reviewTaskId: sheet.cnTasks[0]?.id ?? null,
          })),
          id: log.id,
          channel: log.channel,
          summary: log.summary,
          contactedAt: log.contactedAt,
          slaAction: log.slaAction,
          sheetVersion: log.sheetVersion,
          replyAt: log.replyAt,
          staff: {
            id: log.staffUser.id,
            email: log.staffUser.email,
            displayName: log.staffUser.profile?.displayName ?? null,
          },
        })),
        cnTasks: sheet.cnTasks.map((t) => ({
          id: t.id,
          teamCode: t.teamCode,
          taskKind: t.taskKind,
          dispatchedAt: t.dispatchedAt,
          acceptedAt: t.acceptedAt,
          completedAt: t.completedAt,
          clarifications: t.clarifications,
        })),
      },
      bilingualHandoffPreview,
      dispatchedHandoff,
    };
  }

  /**
   * H5.2 DoD #1 — Atomic concurrency claim lock:
   * Uses a single SQL `UPDATE ... WHERE requestId = ? AND claimedByVnUserId IS NULL`
   * so if two VN intake officers click Claim at the exact same millisecond,
   * exactly ONE gets `count = 1` and the second receives `409 Conflict`.
   */
  async claimSheet(actor: AccessPayload, requestId: string, now = new Date()) {
    await this.requireVnActorContext(actor);
    await this.ensureMissingIntakeSheets(requestId);

    // Atomic conditional lock for NEW unclaimed sheets (transitions NEW -> IN_REVIEW).
    const atomicResult = await this.prisma.$transaction(async (tx) => {
      const result = await tx.sourcingIntakeSheet.updateMany({
        where: {
          requestId,
          claimedByVnUserId: null,
          status: 'NEW',
          request: { deletedAt: null, status: { in: ['OPEN', 'QUOTED'] }, assignedToId: null },
        },
        data: { claimedByVnUserId: actor.sub, claimedAt: now, status: 'IN_REVIEW' },
      });
      if (result.count)
        await tx.sourcingRequest.update({
          where: { id: requestId, assignedToId: null, deletedAt: null },
          data: { assignedToId: actor.sub, slaRemindedAt: null },
        });
      return result;
    });
    if (atomicResult.count === 0) {
      const existing = await this.prisma.sourcingIntakeSheet.findUnique({
        where: { requestId },
        include: {
          request: { select: { deletedAt: true } },
          claimedByVnUser: {
            select: {
              id: true,
              email: true,
              profile: { select: { displayName: true } },
            },
          },
        },
      });

      if (!existing || existing.request.deletedAt) {
        throw new NotFoundException('Phiếu yêu cầu tìm nguồn không tồn tại.');
      }

      if (existing.claimedByVnUserId === actor.sub) {
        return this.getSheetDetail(actor, requestId, now);
      }

      if (!existing.claimedByVnUserId)
        throw new ConflictException('Phiếu không còn đủ điều kiện nhận.');
      const claimerLabel =
        existing.claimedByVnUser?.profile?.displayName ??
        existing.claimedByVnUser?.email ??
        existing.claimedByVnUserId;

      throw new ConflictException({
        code: 'INTAKE_ALREADY_CLAIMED',
        message: `Phiếu này vừa được nhân viên ${claimerLabel} nhận xử lý trước. Vui lòng chọn phiếu khác trong hàng đợi.`,
        claimedByUserId: existing.claimedByVnUserId,
        claimedByName: claimerLabel,
        claimedAt: existing.claimedAt,
      });
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing_intake.claimed',
      entityType: 'SourcingIntakeSheet',
      entityId: requestId,
      after: { claimedByVnUserId: actor.sub, claimedAt: now.toISOString(), status: 'IN_REVIEW' },
    });

    return this.getSheetDetail(actor, requestId, now);
  }

  /**
   * Team Lead (`VN_INTAKE_LEAD`) or `admin` reassigns an intake sheet to another VN officer.
   */
  async reassignSheet(
    actor: AccessPayload,
    requestId: string,
    input: ReassignVnIntakeInput,
    now = new Date(),
  ) {
    const ctx = await this.requireVnActorContext(actor);
    if (!ctx.isVnLead) {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message:
          'Chỉ Trưởng nhóm Tiếp nhận Việt Nam hoặc Admin mới có quyền phân công/chuyển người phụ trách.',
      });
    }

    await this.ensureMissingIntakeSheets(requestId);

    const sheet = await this.prisma.sourcingIntakeSheet.findUnique({
      where: { requestId },
      include: {
        request: {
          select: {
            id: true,
            requestNo: true,
            productName: true,
            title: true,
            deletedAt: true,
            status: true,
            assignedToId: true,
          },
        },
      },
    });
    if (!sheet || sheet.request.deletedAt) {
      throw new NotFoundException('Phiếu yêu cầu tìm nguồn không tồn tại.');
    }

    const assignee = await this.prisma.user.findUnique({
      where: { id: input.assigneeUserId },
      select: {
        id: true,
        email: true,
        status: true,
        userRoles: { select: { role: true } },
        sourcingStaffProfile: { select: { sourcingRole: true, isActive: true } },
      },
    });
    if (!assignee || assignee.status !== 'ACTIVE') {
      throw new NotFoundException(
        'Nhân viên được phân công không tồn tại hoặc đã ngừng hoạt động.',
      );
    }

    if (!this.canReceiveSheet(assignee)) {
      throw new UnprocessableEntityException({
        code: 'INVALID_VN_INTAKE_ASSIGNEE',
        message: 'Tài khoản không đủ quyền tiếp nhận phiếu Việt Nam.',
      });
    }

    if (
      !['OPEN', 'QUOTED'].includes(sheet.request.status) ||
      sheet.request.assignedToId !== sheet.claimedByVnUserId
    )
      throw new ConflictException(
        'Phiếu đã đóng hoặc người phụ trách không đồng bộ. Vui lòng kiểm tra lại.',
      );
    if (sheet.claimedByVnUserId === assignee.id) return this.getSheetDetail(actor, requestId, now);
    const nextStatus = sheet.status === 'NEW' ? 'IN_REVIEW' : sheet.status;

    const deliver = await this.prisma
      .$transaction(async (tx) => {
        const changed = await tx.sourcingIntakeSheet.updateMany({
          where: {
            id: sheet.id,
            updatedAt: sheet.updatedAt,
            claimedByVnUserId: sheet.claimedByVnUserId,
            status: sheet.status,
          },
          data: {
            claimedByVnUserId: assignee.id,
            claimedAt: now,
            status: nextStatus,
          },
        });
        if (!changed.count) staleWrite();
        await tx.sourcingRequest.update({
          where: {
            id: requestId,
            assignedToId: sheet.claimedByVnUserId,
            deletedAt: null,
            status: sheet.request.status,
          },
          data: { assignedToId: assignee.id, slaRemindedAt: null },
        });
        if (assignee.id === actor.sub) return null;
        return this.notifications.stage(tx, 'sourcing.intake_assigned', assignee.id, {
          requestId,
          requestNo: sheet.request.requestNo,
          productName:
            sheet.normalizedProductNameVi ?? sheet.request.productName ?? sheet.request.title,
          note: input.note ?? undefined,
        });
      })
      .catch(mapWriteConflict);

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing_intake.reassigned',
      entityType: 'SourcingIntakeSheet',
      entityId: sheet.id,
      before: { claimedByVnUserId: sheet.claimedByVnUserId, status: sheet.status },
      after: {
        claimedByVnUserId: assignee.id,
        status: nextStatus,
        note: input.note ?? null,
      },
    });

    if (deliver) await deliver();
    return this.getSheetDetail(actor, requestId, now);
  }

  async proposalCandidates(actor: AccessPayload, requestId: string) {
    const ctx = await this.requireVnActorContext(actor);
    const sheet = await this.prisma.sourcingIntakeSheet.findFirst({
      where: { requestId, request: { deletedAt: null } },
      select: { claimedByVnUserId: true, request: { select: { status: true } } },
    });
    if (!sheet) throw new NotFoundException('Không tìm thấy phiếu.');
    if (!ctx.isVnLead && sheet.claimedByVnUserId !== actor.sub) throw new ForbiddenException();
    this.assertCanMutateSheet(ctx, actor.sub, sheet);
    const quotes = await this.prisma.warehouseQuoteHistory.findMany({
      where: { rfqId: requestId, ...currentQuote },
      orderBy: { quotedAt: 'desc' },
      include: {
        optionProposals: { where: { publishedAt: { not: null } }, select: { id: true }, take: 1 },
        flowRevisions: {
          where: { kind: 'CN_HANDOFF' },
          take: 1,
          select: {
            ...revisionSelect,

            fields: true,
            members: {
              take: 1,
              select: { batchId: true, position: true, batch: { select: { revision: true } } },
            },
          },
        },
        quotedByUser: { select: { profile: { select: { displayName: true } } } },
        warehouseSupplier: true,
      },
    });
    const read = await approvalReader(this.prisma, requestId);
    return quotes
      .map((q) => {
        const context = read(q);
        const revision = q.flowRevisions[0];
        const member = revision?.members[0];
        const fields = revision?.fields;
        const notes =
          fields &&
          typeof fields === 'object' &&
          !Array.isArray(fields) &&
          typeof fields.handoffNotes === 'string'
            ? fields.handoffNotes
            : null;
        const secrets = supplierSecrets(q);
        return {
          position: context?.position,
          comparison: vnComparison(fields, q.offeredProduct, q.warehouseSupplier, [
            ...secrets,
            q.sourceChannel,
            notes,
          ]),
          updateReview: context?.updateReview,
          updatedAfterPublication: context?.updatedAfterPublication,
          sentToBuyer: !!context?.published || q.optionProposals.length > 0,
          supplierKey: q.warehouseSupplierId,
          companyFiles: q.companyFiles,
          handoffRevision: revisionInfo(revision),
          approval: context?.view ?? null,
          reviewFiles: context?.files ?? [],
          batch: member
            ? {
                id: member.batchId,
                revision: member.batch.revision,
                position: member.position,
                handoffNotes: notes,
              }
            : null,
          model: q.supplierModel,
          id: q.id,
          unitPriceCny: q.unitPriceCny,
          exchangeRateVnd: q.exchangeRateVnd,
          quantity: q.quantity,
          unit: q.unit,
          moq: q.moq,
          incoterms: q.incoterms,
          deliveryPlace: q.deliveryPlace,
          preliminaryPayment: q.preliminaryPayment,
          fulfillment: q.fulfillment,
          manualReview: q.manualReview,
          leadTimeDays: q.leadTimeDays,
          warrantyTerms: proposalText(q.warrantyTerms, secrets),
          specMatchStatus: q.specMatchStatus,
          actualDetails:
            q.specMatchStatus === 'NEEDS_REVIEW' &&
            q.offeredProduct &&
            typeof q.offeredProduct === 'object' &&
            !Array.isArray(q.offeredProduct) &&
            typeof q.offeredProduct.details === 'string'
              ? q.offeredProduct.details
              : null,
          specDiffNotes: q.specDiffNotes,
          sourceChannel: q.sourceChannel,
          validUntil: q.validUntil,
          currency: q.currency,
          sourceNote: q.sourceNote,
          quotedAt: q.quotedAt,
          quotedByUserId: q.quotedByUserId,
          cnTaskId: q.cnTaskId,
          quoteAttachmentFileIds: q.quoteAttachmentFileIds,
          quotedByUser: q.quotedByUser,
          warehouseSupplier: { legalNameZh: q.warehouseSupplier.legalNameZh },
          identityReviewRequired: q.warehouseSupplier.identityReviewRequired,
          anonymizedSupplierSummary: buildAnonymizedSupplierSummary(q.warehouseSupplier, secrets),
        };
      })
      .sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
  }
  async approveOption(actor: AccessPayload, requestId: string, input: ApprovalInput) {
    return this.saveOfferReview(actor, requestId, input);
  }
  async saveOfferReview(
    actor: AccessPayload,
    requestId: string,
    input: ApprovalInput | UpdateDraftInput | ApproveUpdateInput,
  ) {
    return this.prisma
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${requestId} FOR UPDATE`;
        await this.authorizeTechnicalReview(actor, requestId, tx);
        const sheet = await tx.sourcingIntakeSheet.findUniqueOrThrow({
          where: { requestId },
          select: {
            status: true,
            request: {
              select: {
                status: true,
                quantity: true,
                quantityUndetermined: true,
                structuredSpecs: true,
                dealRoom: { select: { id: true } },
              },
            },
          },
        });
        if (
          !['CN_QUOTED', 'PROPOSALS_PUBLISHED'].includes(sheet.status) ||
          sheet.request.dealRoom ||
          !['OPEN', 'QUOTED'].includes(sheet.request.status)
        )
          staleWrite();
        const quote = await tx.warehouseQuoteHistory.findFirst({
          where: { id: input.option.quoteId, rfqId: requestId, ...currentQuote },
          include: { warehouseSupplier: true },
        });
        if (!quote) throw new NotFoundException();
        const { displayVnd } = validateOption(
          input.option,
          0,
          supplierSecrets(quote),
          sheet.request.quantityUndetermined ? null : sheet.request.quantity,
          buildInitialSpecsFromCustomerStructuredSpecs(sheet.request.structuredSpecs),
        );
        if ('extraSpecs' in input) {
          const secrets = supplierSecrets(quote);
          if (
            input.extraSpecs.some(
              (s) => !proposalText(s.name, secrets) || !proposalText(s.value, secrets),
            )
          )
            throw new UnprocessableEntityException('Thông số chứa dữ liệu nội bộ.');
          return saveUpdateDraft(
            tx,
            requestId,
            actor.sub,
            quote,
            input,
            displayVnd,
            (await warehouseRights(tx, actor)).contacts,
          );
        }
        return saveApproval(
          tx,
          requestId,
          actor.sub,
          quote,
          input,
          displayVnd,
          (await warehouseRights(tx, actor)).contacts,
        );
      })
      .catch(mapWriteConflict);
  }
  private async prepareOptions(
    tx: Prisma.TransactionClient,
    requestId: string,
    input: PublishOptionsInput,
    demand: number | null,
    rawSpecs: unknown,
    updateToken?: string,
  ) {
    const quotes = await tx.warehouseQuoteHistory.findMany({
      where: {
        rfqId: requestId,
        ...currentQuote,
        id: { in: input.options.map((o) => o.quoteId) },
      },
      include: { warehouseSupplier: true },
    });
    if (quotes.length !== input.options.length)
      throw new UnprocessableEntityException('Invalid quotes for request');
    const specs = buildInitialSpecsFromCustomerStructuredSpecs(rawSpecs);
    const result = [];
    const allSecrets = quotes.flatMap(supplierSecrets);
    const read = await approvalReader(tx, requestId);
    for (const [index, option] of input.options.entries()) {
      const quote = quotes.find((q) => q.id === option.quoteId)!;
      const { price, rate, terms, unit, displayVnd, rows } = validateOption(
        option,
        index,
        allSecrets,
        demand,
        specs,
      );
      const mediaFileIds = option.mediaFileIds ?? [];
      const context = await checkApproval(tx, quote, option, read, undefined, !!updateToken);
      const replacement = updateToken ? context.publication : undefined;
      const extraSpecs = updateToken ? context.updateReview?.draft?.extraSpecs : undefined;
      if (
        updateToken &&
        (!replacement?.proposalId ||
          !context.updateReview?.ready ||
          context.view.token !== updateToken ||
          !extraSpecs)
      )
        staleWrite();
      const code = String(context.position + 1).padStart(2, '0');

      const fields = context.source.fields;
      const notes =
        fields &&
        typeof fields === 'object' &&
        !Array.isArray(fields) &&
        typeof fields.handoffNotes === 'string'
          ? fields.handoffNotes
          : null;
      const secrets = [...allSecrets, notes];
      const { preview } = vnComparison(
        fields,
        quote.offeredProduct,
        quote.warehouseSupplier,
        secrets,
      );
      for (const spec of extraSpecs ?? []) {
        if (!proposalText(spec.name, secrets) || !proposalText(spec.value, secrets)) staleWrite();
        rows.push({
          key: 'extra_' + spec.name,
          label: spec.name,
          requested: '',
          offered: spec.value,
          unit: '',
          matches: false,
        });
      }
      const summary = buildAnonymizedSupplierSummary(quote.warehouseSupplier, secrets);
      const publicFields = {
        optionCode: code,
        optionLabel: 'Phương án NCC ' + code,
        displayUnitPriceCny: price,
        displayUnitPriceVnd: displayVnd,
        moq: terms.moq,
        incoterms: terms.incoterms,
        taxIncluded: quote.taxIncluded,
        leadTimeDays: terms.leadTimeDays,
        warrantyTerms: terms.warrantyTerms,
        deliveryConditions: terms.deliveryConditions,
        paymentTerms: terms.paymentTerms,
        specMatchStatus: quote.specMatchStatus,
        specComparisonRows: rows,
        mediaFileIds,
        cvcAdvisorNotes: option.notes,
        sortOrder: context.position,
        anonymizedSupplierSummary: {
          ...summary,
          name: context.companyReviewed ? preview.name : null,
          companyAddress: context.companyReviewed ? preview.companyAddress : null,
          certificationsSummary: preview.certificationsSummary,
          factoryScale: preview.factoryScale,
          establishedYear: preview.establishedYear,
          productNameVi: preview.productNameVi,
          categoryVi: preview.categoryVi,
          unit: proposalText(quote.unit, secrets),
          estimatedRate: rate.toString(),
        },
      };
      result.push({
        approvalToken: context.view.token,
        publicFields,
        quote,
        option,
        rate,
        unit,
        replacement,
        extraSpecs,
      });
    }
    return result.sort((a, b) => a.publicFields.sortOrder - b.publicFields.sortOrder);
  }
  async previewOptions(actor: AccessPayload, requestId: string, input: PublishOptionsInput) {
    const { drafts, previewVersion } = await this.prisma.$transaction(async (tx) => {
      await this.authorizeTechnicalReview(actor, requestId, tx);
      const sheet = await tx.sourcingIntakeSheet.findUniqueOrThrow({
        where: { requestId },
        select: {
          status: true,
          updatedAt: true,
          request: {
            select: {
              dealRoom: { select: { id: true } },
              quantity: true,
              quantityUndetermined: true,
              structuredSpecs: true,
              status: true,
            },
          },
        },
      });
      if (
        sheet.request.dealRoom ||
        !['CN_QUOTED', 'PROPOSALS_PUBLISHED'].includes(sheet.status) ||
        !['OPEN', 'QUOTED'].includes(sheet.request.status)
      )
        staleWrite();
      const { quantity, quantityUndetermined, structuredSpecs } = sheet.request;
      const prepared = await this.prepareOptions(
        tx,
        requestId,
        input,
        quantityUndetermined ? null : quantity,
        structuredSpecs,
      );
      return {
        previewVersion: proposalVersion(actor.sub, requestId, sheet.updatedAt, prepared),
        drafts: assertNoSupplierSecretsInBuyerPayload(
          prepared.map(({ publicFields }) => ({
            ...publicFields,
            id: publicFields.optionCode,
            status: 'DRAFT',
          })),
        ),
      };
    });
    const sent = await this.sentOptions(actor, requestId);
    if (sent.some((row) => drafts.some((d) => d.optionCode === row.optionCode))) staleWrite();
    return {
      previewVersion,
      options: [...sent, ...drafts].sort((a, b) => a.sortOrder - b.sortOrder),
    };
  }
  async proposalHistory(actor: AccessPayload, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.authorizeTechnicalReview(actor, requestId, tx);
      return publicationHistory(tx, requestId);
    });
  }
  async sentOptions(actor: AccessPayload, requestId: string) {
    await this.authorizeTechnicalReview(actor, requestId);
    const { buyerId } = await this.prisma.sourcingRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: { buyerId: true },
    });
    return this.dataSeparation.listProposalsForBuyer(buyerId, requestId);
  }
  async publishOptions(
    actor: AccessPayload,
    requestId: string,
    input: PublishOptionsInput | SendUpdateInput,
  ) {
    if (actor.role !== 'sales') throw new ForbiddenException();
    const ctx = await this.requireVnActorContext(actor);

    const deliver = await this.prisma
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${requestId} FOR UPDATE`;
        const sheet = await tx.sourcingIntakeSheet.findUniqueOrThrow({
          where: { requestId },
          include: {
            request: {
              select: {
                status: true,
                buyerId: true,
                assignedToId: true,
                requestNo: true,
                title: true,
                quantity: true,
                quantityUndetermined: true,
                structuredSpecs: true,
              },
            },
          },
        });
        this.assertCanMutateSheet(ctx, actor.sub, sheet);
        const demand = sheet.request.quantityUndetermined ? null : (sheet.request.quantity ?? null);
        const publishedAt = new Date();
        const firstAt = sheet.proposalsPublishedAt ?? publishedAt;
        if (!ctx.isVnLead && sheet.request.assignedToId !== actor.sub)
          throw new ForbiddenException();
        const append = sheet.status === 'PROPOSALS_PUBLISHED';
        if (!append) {
          const transition = sourcingIntakeTransition(sheet.status, 'PROPOSALS_PUBLISHED', {
            role: this.actorTransitionRole(ctx),
          });
          if (!transition.ok) throw new ConflictException(transition.message);
        }
        const updated = await tx.sourcingIntakeSheet.updateMany({
          where: {
            requestId,
            status: sheet.status,
            updatedAt: sheet.updatedAt,
            claimedByVnUserId: sheet.claimedByVnUserId,
            request: { deletedAt: null, status: { in: ['OPEN', 'QUOTED'] }, dealRoom: null },
          },
          data: {
            updatedAt: editVersion(sheet.updatedAt),
            ...(!append && { status: 'PROPOSALS_PUBLISHED' as const }),
            proposalsPublishedAt: firstAt,
            slaBreached: sheet.slaBreached || firstAt > sheet.slaDueAt,
          },
        });
        if (!updated.count)
          throw new ConflictException('Request is no longer available for publication');
        let payload: PublishOptionsInput;
        if ('confirmed' in input) {
          if (!append || !sheet.proposalsPublishedAt) staleWrite();
          const quote = await tx.warehouseQuoteHistory.findFirst({
            where: { id: input.quoteId, rfqId: requestId, ...currentQuote },
            include: { warehouseSupplier: true },
          });
          if (!quote) staleWrite();
          const review = (await approvalReader(tx, requestId))(quote);
          if (
            !review?.updateReview?.ready ||
            !review.view.approved ||
            review.view.token !== input.token
          )
            staleWrite();
          payload = { reviewed: true, options: [review.view.approved] };
        } else payload = input;
        if (payload.options.some((option) => option.mediaFileIds?.length))
          await this.authorizeTechnicalReview(actor, requestId, tx);
        const members = [];
        const prepared = await this.prepareOptions(
          tx,
          requestId,
          payload,
          demand,
          sheet.request.structuredSpecs,
          'confirmed' in input ? input.token : undefined,
        );
        if (
          'options' in input &&
          input.previewVersion !== proposalVersion(actor.sub, requestId, sheet.updatedAt, prepared)
        )
          staleWrite();
        for (const {
          publicFields,
          quote,
          option,
          rate,
          unit,
          replacement,
          extraSpecs,
        } of prepared) {
          if (replacement?.proposalId) {
            // Free the active code while preserving the old ID, price, files and revision for history.
            const archived = await tx.sourcingOptionProposal.updateMany({
              where: {
                requestId,
                id: replacement.proposalId,
                status: 'PUBLISHED',
                optionCode: publicFields.optionCode,
                quoteHistoryId: replacement.quoteId,
                sortOrder: publicFields.sortOrder,
              },
              data: { status: 'SUPERSEDED', optionCode: 'old-' + replacement.proposalId },
            });
            if (archived.count !== 1) staleWrite();
          }
          const {
            mediaFileIds,
            displayUnitPriceCny: price,
            displayUnitPriceVnd: displayVnd,
          } = publicFields;
          const proposal = await tx.sourcingOptionProposal.create({
            data: {
              requestId,
              quoteHistoryId: quote.id,
              warehouseSupplierId: quote.warehouseSupplierId,
              ...publicFields,
              exchangeRateUsed: rate,
              publishedAt,
              publishedByUserId: actor.sub,
              status: 'PUBLISHED',
            },
          });
          members.push({
            taskId: quote.cnTaskId,
            quoteId: quote.id,
            proposalId: proposal.id,
            boardPosition: publicFields.sortOrder,
            replaces: replacement?.id,
            fileIds: mediaFileIds,
            priceCny: price,
            exchangeRateVnd: rate,
            unitPriceVnd: displayVnd,
            fields: {
              ...option,
              ...(extraSpecs ? { extraSpecs } : {}),
              demand,
              totalVnd: quoteTotal(unit, demand, 2),
            },
          });
        }
        await recordBatch(tx, requestId, actor.sub, 'BUYER', members);
        return this.notifications.stage(tx, 'sourcing.proposals_published', sheet.request.buyerId, {
          requestId,
          requestNo: sheet.request.requestNo,
          count: payload.options.length,
          ...('confirmed' in input
            ? { updatedOptionCode: prepared[0].publicFields.optionCode }
            : {}),
        });
      })
      .catch(mapWriteConflict);
    await deliver();
    return { count: 'confirmed' in input ? 1 : input.options.length };
  }

  private assertCanMutateSheet(
    ctx: StaffSourcingContext,
    actorId: string,
    sheet: { claimedByVnUserId: string | null; request: { status: string } },
  ): void {
    if (!['OPEN', 'QUOTED'].includes(sheet.request.status))
      throw new ConflictException('Phiếu đã kết thúc xử lý.');
    if (ctx.isVnLead) return;
    if (!sheet.claimedByVnUserId) {
      throw new ConflictException({
        code: 'INTAKE_NOT_CLAIMED',
        message: 'Vui lòng bấm "Nhận xử lý phiếu" để khóa quyền phụ trách trước khi chỉnh sửa.',
      });
    }
    if (sheet.claimedByVnUserId !== actorId) {
      throw new ConflictException({
        code: 'INTAKE_CLAIMED_BY_OTHER',
        message: 'Phiếu này đang do nhân viên khác phụ trách.',
      });
    }
  }

  /**
   * Defense-in-depth check ensuring staff did not accidentally paste the
   * customer's exact phone, Zalo, email or company name into CN-facing fields.
   */
  assertNoExactCustomerPiiLeakedToCnFields(
    fieldsToScan: Array<string | null | undefined>,
    customer: {
      companyName?: string | null;
      contactPhone?: string | null;
      contactZalo?: string | null;
      contactEmail?: string | null;
      contactFullName?: string | null;
    },
  ): void {
    const tokens = [
      customer.contactPhone,
      customer.contactZalo,
      customer.contactEmail,
      customer.companyName && customer.companyName.trim().length >= 4 ? customer.companyName : null,
    ]
      .map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : ''))
      .filter((v) => v.length >= 4);

    if (tokens.length === 0) return;

    for (const field of fieldsToScan) {
      if (!field) continue;
      const lower = field.toLowerCase();
      for (const forbiddenToken of tokens) {
        if (lower.includes(forbiddenToken)) {
          throw new UnprocessableEntityException({
            code: 'CN_NOTES_CONTAIN_CUSTOMER_PII',
            message:
              'Nội dung chuyển đội Trung Quốc không được chứa tên công ty, SĐT, Zalo hoặc email của khách hàng Việt Nam.',
          });
        }
      }
    }
  }

  private computePausedSlaTransition(
    sheet: {
      status: SourcingIntakeStatusCode;
      slaDueAt: Date;
      slaPausedAt: Date | null;
      slaPausedTotalMs: bigint;
      slaBreached: boolean;
      proposalsPublishedAt: Date | null;
    },
    nextStatus: SourcingIntakeStatusCode,
    now: Date,
  ): {
    slaDueAt: Date;
    slaPausedAt: Date | null;
    slaPausedTotalMs: number;
    slaBreached: boolean;
  } {
    let slaDueAt = sheet.slaDueAt;
    let slaPausedAt = sheet.slaPausedAt;
    let slaPausedTotalMs = Number(sheet.slaPausedTotalMs);
    if (sheet.proposalsPublishedAt)
      return {
        slaDueAt,
        slaPausedAt: null,
        slaPausedTotalMs,
        slaBreached: sheet.slaBreached || sheet.proposalsPublishedAt > slaDueAt,
      };

    // Entering WAITING_CUSTOMER_INFO pauses the 48h SLA clock.
    if (nextStatus === 'WAITING_CUSTOMER_INFO' && !slaPausedAt) {
      slaPausedAt = now;
    }

    // Leaving WAITING_CUSTOMER_INFO resumes the 48h SLA clock and shifts slaDueAt by paused delta.
    if (nextStatus !== 'WAITING_CUSTOMER_INFO' && slaPausedAt) {
      const pausedDelta = Math.max(0, now.getTime() - slaPausedAt.getTime());
      slaPausedTotalMs += pausedDelta;
      slaDueAt = new Date(slaDueAt.getTime() + pausedDelta);
      slaPausedAt = null;
    }

    const snap = computeSourcingSlaState({ slaDueAt, slaPausedAt }, now);
    return {
      slaDueAt,
      slaPausedAt,
      slaPausedTotalMs,
      slaBreached: sheet.slaBreached || snap.isBreached,
    };
  }

  async updateSheet(
    actor: AccessPayload,
    requestId: string,
    input: UpdateVnIntakeSheetInput,
    now = new Date(),
  ) {
    const ctx = await this.requireVnActorContext(actor);
    await this.ensureMissingIntakeSheets(requestId);

    const sheet = await this.prisma.sourcingIntakeSheet.findUnique({
      where: { requestId },
      include: {
        request: {
          select: {
            deletedAt: true,
            status: true,
            companyName: true,
            contactPhone: true,
            contactZalo: true,
            contactEmail: true,
            contactFullName: true,
          },
        },
      },
    });
    if (!sheet || sheet.request.deletedAt) {
      throw new NotFoundException('Phiếu yêu cầu tìm nguồn không tồn tại.');
    }

    this.assertCanMutateSheet(ctx, actor.sub, sheet);

    assertPiiFreeNotesForCn(input.internalNotesForCn);
    checkTechnicalFields(input, sheet.request);
    this.assertNoExactCustomerPiiLeakedToCnFields(
      [input.internalNotesForCn, input.normalizedProductNameVi, input.normalizedProductNameZh],
      sheet.request,
    );

    // Resolve category -> CN01..CN09 automatic mapping (allowing explicit manual override).
    let nextCategoryId =
      input.confirmedCategoryId !== undefined
        ? input.confirmedCategoryId
        : sheet.confirmedCategoryId;
    let nextTargetTeam: CnTeamCode | null =
      input.targetCnTeamCode !== undefined
        ? input.targetCnTeamCode
        : isCnTeamCode(sheet.targetCnTeamCode)
          ? sheet.targetCnTeamCode
          : null;

    let suggestedTeam: string | null = null;
    if (input.confirmedCategoryId !== undefined) {
      if (input.confirmedCategoryId) {
        const cat = await this.prisma.category.findFirst({
          where: { id: input.confirmedCategoryId, deletedAt: null },
          select: { id: true, cnTeamCode: true },
        });
        if (!cat) {
          throw new NotFoundException('Ngành hàng được chọn không tồn tại.');
        }
        nextCategoryId = cat.id;
        suggestedTeam = cat.cnTeamCode;
        // Keep the routing snapshot on existing requests, reset it when switching categories.
        if (
          input.targetCnTeamCode === undefined &&
          (cat.id !== sheet.confirmedCategoryId || !nextTargetTeam)
        ) {
          nextTargetTeam = isCnTeamCode(cat.cnTeamCode) ? cat.cnTeamCode : null;
        }
      } else {
        if (input.targetCnTeamCode === undefined) nextTargetTeam = null;
        nextCategoryId = null;
      }
    }

    if (
      nextTargetTeam &&
      nextTargetTeam !== sheet.targetCnTeamCode &&
      !(await this.prisma.cnSourcingTeam.findUnique({ where: { code: nextTargetTeam } }))?.isActive
    )
      throw new UnprocessableEntityException({
        code: 'CN_TEAM_UNAVAILABLE',
        message: 'Đội không nhận phiếu mới.',
      });
    if (
      nextTargetTeam &&
      nextTargetTeam !== sheet.targetCnTeamCode &&
      nextTargetTeam !== suggestedTeam &&
      !input.teamChangeConfirmed
    )
      throw new UnprocessableEntityException({
        code: 'CN_TEAM_CONFIRM_REQUIRED',
        message: 'Vui lòng xác nhận đổi đội nhận phiếu.',
      });
    const nextChecklist: IntakeChecklistState =
      input.checklistState !== undefined
        ? normalizeIntakeChecklist(input.checklistState)
        : normalizeIntakeChecklist(sheet.checklistState);

    const previous = normalizeIntakeChecklist(sheet.checklistState);
    const fieldChanged = (value: unknown, stored: unknown) =>
      value !== undefined && value !== stored;
    if (
      previous.hasClearProductAndCategory &&
      (fieldChanged(input.normalizedProductNameVi, sheet.normalizedProductNameVi) ||
        fieldChanged(input.normalizedProductNameZh, sheet.normalizedProductNameZh) ||
        nextCategoryId !== sheet.confirmedCategoryId ||
        nextTargetTeam !== sheet.targetCnTeamCode)
    )
      nextChecklist.hasClearProductAndCategory = false;
    if (
      previous.hasConfirmedPurchaseDemand &&
      (fieldChanged(input.normalizedQuantity, sheet.normalizedQuantity) ||
        fieldChanged(input.normalizedUnit, sheet.normalizedUnit))
    )
      nextChecklist.hasConfirmedPurchaseDemand = false;
    if (
      previous.hasSufficientSpecsOrSample &&
      (fieldChanged(input.internalNotesForCn, sheet.internalNotesForCn) ||
        (input.normalizedSpecs !== undefined &&
          JSON.stringify(parseNormalizedSpecs(input.normalizedSpecs)) !==
            JSON.stringify(parseNormalizedSpecs(sheet.normalizedSpecs))))
    )
      nextChecklist.hasSufficientSpecsOrSample = false;

    if (nextChecklist.hasReviewedFiles && !sheet.dispatchedToCnAt)
      await dispatchFiles(this.prisma, requestId);
    let nextStatus = sheet.status as SourcingIntakeStatusCode;
    if (input.status && input.status !== sheet.status) {
      if (sheet.status === 'WAITING_CUSTOMER_INFO' || input.status === 'WAITING_CUSTOMER_INFO')
        throw new ConflictException('Ghi nhật ký liên hệ để dừng hoặc tiếp tục SLA.');
      const check = sourcingIntakeTransition(
        sheet.status as SourcingIntakeStatusCode,
        input.status,
        { role: this.actorTransitionRole(ctx) },
        {
          checklist: nextChecklist,
          targetCnTeamCode: nextTargetTeam,
        },
      );
      if (!check.ok) {
        if (check.code === 'FORBIDDEN') {
          throw new ForbiddenException({ code: ErrorCode.Forbidden, message: check.message });
        }
        throw new UnprocessableEntityException({ code: check.code, message: check.message });
      }
      nextStatus = input.status;
    }

    const slaUpdate = this.computePausedSlaTransition(sheet, nextStatus, now);

    const changed = await this.prisma.sourcingIntakeSheet
      .updateMany({
        where: {
          id: sheet.id,
          updatedAt: sheet.updatedAt,
          claimedByVnUserId: sheet.claimedByVnUserId,
          status: sheet.status,
          request: { deletedAt: null, status: { in: ['OPEN', 'QUOTED'] } },
        },
        data: {
          updatedAt: editVersion(sheet.updatedAt, input.expectedVersion),
          status: nextStatus,
          slaDueAt: slaUpdate.slaDueAt,
          slaPausedAt: slaUpdate.slaPausedAt,
          slaPausedTotalMs: slaUpdate.slaPausedTotalMs,
          slaBreached: slaUpdate.slaBreached,
          ...(input.normalizedProductNameVi !== undefined
            ? { normalizedProductNameVi: input.normalizedProductNameVi }
            : {}),
          ...(input.normalizedProductNameZh !== undefined
            ? { normalizedProductNameZh: input.normalizedProductNameZh }
            : {}),
          confirmedCategoryId: nextCategoryId,
          targetCnTeamCode: nextTargetTeam,
          ...(input.normalizedSpecs !== undefined
            ? { normalizedSpecs: input.normalizedSpecs as unknown as Prisma.InputJsonValue }
            : {}),
          ...(input.normalizedQuantity !== undefined
            ? { normalizedQuantity: input.normalizedQuantity }
            : {}),
          ...(input.normalizedUnit !== undefined ? { normalizedUnit: input.normalizedUnit } : {}),
          ...(input.internalNotesForCn !== undefined
            ? { internalNotesForCn: input.internalNotesForCn }
            : {}),
          checklistState: nextChecklist as unknown as Prisma.InputJsonValue,
        },
      })
      .catch(mapWriteConflict);
    if (!changed.count) staleWrite();

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing_intake.updated',
      entityType: 'SourcingIntakeSheet',
      entityId: sheet.id,
      after: {
        previousVersion: sheet.updatedAt.toISOString(),
        status: nextStatus,
        confirmedCategoryId: nextCategoryId,
        targetCnTeamCode: nextTargetTeam,
        checklistComplete: isIntakeChecklistComplete(nextChecklist),
      },
    });

    return this.getSheetDetail(actor, requestId, now);
  }

  async addContactFile(
    actor: AccessPayload,
    requestId: string,
    logId: string,
    id: string,
    expectedVersion: string,
  ) {
    await this.authorizeTechnicalReview(actor, requestId);
    await this.prisma
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${requestId} FOR UPDATE`;
        await this.authorizeTechnicalReview(actor, requestId, tx);
        const row = await contactFile(tx, requestId, id);
        if (row.logId !== logId || !row.log.replyAt) throw new NotFoundException();
        const sheet = row.log.intakeSheet;
        if (!['OPEN', 'QUOTED'].includes(sheet.request.status))
          throw new ConflictException('Phiếu đã kết thúc xử lý.');
        if (row.addedAt) return;
        const version = editVersion(sheet.updatedAt, expectedVersion);
        const checklist = normalizeIntakeChecklist(sheet.checklistState);
        checklist.hasSufficientSpecsOrSample = false;
        checklist.hasReviewedFiles = false;
        checklist.hasProtectedCustomerData = false;
        await tx.sourcingIntakeSheet.update({
          where: { id: sheet.id, updatedAt: sheet.updatedAt },
          data: {
            updatedAt: version,
            checklistState: checklist as unknown as Prisma.InputJsonValue,
          },
        });
        await tx.sourcingContactFile.update({
          where: { id, addedAt: null },
          data: { addedAt: new Date(), addedBy: actor.sub },
        });
      })
      .catch(mapWriteConflict);
    return this.getSheetDetail(actor, requestId);
  }

  async addContactLog(
    actor: AccessPayload,
    requestId: string,
    input: AddCustomerContactLogInput,
    now = new Date(),
  ) {
    const ctx = await this.requireVnActorContext(actor);
    await this.ensureMissingIntakeSheets(requestId);

    const sheet = await this.prisma.sourcingIntakeSheet.findUnique({
      where: { requestId },
      include: {
        request: {
          select: {
            deletedAt: true,
            status: true,
            preferredReplyChannels: true,
            contactEmail: true,
            buyerId: true,
            requestNo: true,
          },
        },
      },
    });
    if (!sheet || sheet.request.deletedAt) {
      throw new NotFoundException('Phiếu yêu cầu tìm nguồn không tồn tại.');
    }

    this.assertCanMutateSheet(ctx, actor.sub, sheet);

    const version = editVersion(sheet.updatedAt, input.expectedVersion);
    const waiting = sheet.status === 'WAITING_CUSTOMER_INFO';
    const customer = !!(input.customerReply || input.resumeInReview);
    if (input.customerReply && waiting) input = { ...input, resumeInReview: true };
    if (customer && input.markWaitingCustomerInfo)
      throw new UnprocessableEntityException('Không thể hỏi và ghi nhận trả lời cùng lúc.');
    const fileIds = input.fileIds ?? [];
    if (
      input.addToSheet &&
      (!fileIds.length ||
        !input.customerReply ||
        !sheet.dispatchedToCnAt ||
        !['OPEN', 'QUOTED'].includes(sheet.request.status))
    )
      staleWrite();
    if (fileIds.length) await this.authorizeTechnicalReview(actor, requestId);
    if ((input.markWaitingCustomerInfo && input.resumeInReview) || (input.replyAt && !customer))
      throw new UnprocessableEntityException('Thao tác liên hệ không hợp lệ.');
    if (
      (input.markWaitingCustomerInfo && waiting) ||
      (input.resumeInReview && !waiting) ||
      ((input.markWaitingCustomerInfo || input.resumeInReview) && sheet.proposalsPublishedAt)
    )
      staleWrite();
    const allowed = sheet.request.preferredReplyChannels;
    if (!Array.isArray(allowed) || !allowed.includes(input.channel))
      throw new UnprocessableEntityException({
        code: 'CONTACT_CHANNEL_NOT_SELECTED',
        message: 'Chỉ dùng kênh khách đã chọn trên phiếu.',
      });
    const summary = input.summary.trim();
    if (summary.length < 2 || !/[\p{L}\p{N}]/u.test(summary))
      throw new UnprocessableEntityException('Vui lòng nhập nội dung cụ thể.');
    if (input.markWaitingCustomerInfo) {
      if (input.channel === 'WEB_CHAT' && summary.length > 500)
        throw new UnprocessableEntityException('Thông báo web tối đa 500 ký tự.');
      if ((input.channel === 'ZALO' || input.channel === 'PHONE') && !input.manualContactConfirmed)
        throw new UnprocessableEntityException({
          code: 'CONTACT_CONFIRM_REQUIRED',
          message: 'Xác nhận đã liên hệ khách trước khi chờ.',
        });
    }
    const replyAt = customer ? new Date(input.replyAt ?? now) : null;
    if (
      replyAt &&
      ((waiting && (!sheet.slaPausedAt || replyAt < sheet.slaPausedAt)) || replyAt > now)
    )
      throw new UnprocessableEntityException('Giờ phản hồi phải nằm trong vòng chờ hiện tại.');
    const slaAction = input.resumeInReview
      ? 'RESUME'
      : input.markWaitingCustomerInfo
        ? 'PAUSE'
        : customer
          ? 'CUSTOMER'
          : 'CONTACT';
    let nextStatus = sheet.status as SourcingIntakeStatusCode;
    if (input.markWaitingCustomerInfo && sheet.status !== 'WAITING_CUSTOMER_INFO') {
      const check = sourcingIntakeTransition(
        sheet.status as SourcingIntakeStatusCode,
        'WAITING_CUSTOMER_INFO',
        { role: this.actorTransitionRole(ctx) },
      );
      if (!check.ok) {
        throw new UnprocessableEntityException({ code: check.code, message: check.message });
      }
      nextStatus = 'WAITING_CUSTOMER_INFO';
    } else if (input.resumeInReview && sheet.status === 'WAITING_CUSTOMER_INFO') {
      const check = sourcingIntakeTransition('WAITING_CUSTOMER_INFO', 'IN_REVIEW', {
        role: this.actorTransitionRole(ctx),
      });
      if (!check.ok) {
        throw new UnprocessableEntityException({ code: check.code, message: check.message });
      }
      nextStatus = 'IN_REVIEW';
    }

    const slaUpdate = this.computePausedSlaTransition(sheet, nextStatus, now);

    const publish = await this.prisma
      .$transaction(async (tx) => {
        if (fileIds.length) {
          await this.authorizeTechnicalReview(actor, requestId, tx);
          const files = await tx.fileObject.findMany({
            where: { id: { in: fileIds }, ownerId: actor.sub },
          });
          if (files.length !== fileIds.length) throw new ForbiddenException();
          for (const file of files) assertContactFile(file);
        }
        await tx.sourcingCustomerContactLog.create({
          data: {
            intakeSheetId: sheet.id,
            channel: input.channel,
            staffUserId: actor.sub,
            contactedAt: now,
            replyAt,
            slaAction,
            ...(fileIds.length
              ? {
                  files: {
                    create: fileIds.map((fileObjectId) => ({
                      fileObjectId,
                      ...(input.addToSheet ? { addedAt: now, addedBy: actor.sub } : {}),
                    })),
                  },
                }
              : {}),
            sheetVersion: version,
            summary,
          },
        });
        await tx.sourcingIntakeSheet.update({
          where: {
            id: sheet.id,
            updatedAt: sheet.updatedAt,
            claimedByVnUserId: sheet.claimedByVnUserId,
          },
          data: {
            status: nextStatus,
            ...(input.addToSheet
              ? {
                  checklistState: {
                    ...normalizeIntakeChecklist(sheet.checklistState),
                    hasSufficientSpecsOrSample: false,
                    hasReviewedFiles: false,
                    hasProtectedCustomerData: false,
                  },
                }
              : {}),
            updatedAt: version,
            slaDueAt: slaUpdate.slaDueAt,
            slaPausedAt: slaUpdate.slaPausedAt,
            slaPausedTotalMs: slaUpdate.slaPausedTotalMs,
            slaBreached: slaUpdate.slaBreached,
          },
        });
        if (
          input.markWaitingCustomerInfo &&
          (input.channel === 'WEB_CHAT' || input.channel === 'EMAIL')
        ) {
          return this.notifications.stageCustomerQuestion(tx, {
            buyerId: sheet.request.buyerId,
            contactEmail: sheet.request.contactEmail,
            requestNo: sheet.request.requestNo,
            requestId,
            question: summary,
            channel: input.channel,
          });
        }
      })
      .catch(mapWriteConflict);
    await publish?.();

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing_intake.customer_contact_logged',
      entityType: 'SourcingIntakeSheet',
      entityId: sheet.id,
      after: {
        channel: input.channel,
        status: nextStatus,
        slaAction,
        version: version.toISOString(),
      },
    });

    return this.getSheetDetail(actor, requestId, now);
  }

  /**
   * H5.2 DoD #2 & #3 — Mandatory 5-item checklist gate & PII-free bilingual dispatch to China:
   * - Rejects unless all 5 checklist items are ticked (`422 INTAKE_CHECKLIST_INCOMPLETE`).
   * - Rejects unless a valid CN team (`CN01..CN09`) is set (`422 CN_TEAM_REQUIRED`).
   * - Rejects if internal notes contain customer phone/Zalo/email/company name.
   * - Creates `CnSourcingTask` (`dispatchedAt = now`, `acceptedAt = null`) and returns the
   *   bilingual handoff sheet verified via `CN_SOURCING_TASK_SELECT` + `assertNoCustomerPiiInCnPayload`.
   */
  async dispatchToCn(
    actor: AccessPayload,
    requestId: string,
    input: DispatchToCnInput,
    now = new Date(),
  ) {
    const ctx = await this.requireVnActorContext(actor);
    await this.ensureMissingIntakeSheets(requestId);

    const sheet = await this.prisma.sourcingIntakeSheet.findUnique({
      where: { requestId },
      include: {
        confirmedCategory: true,
        request: {
          select: {
            quantityUndetermined: true,
            targetUnitPrice: true,
            targetPrice: true,
            targetCurrency: true,
            referenceLinks: true,
            id: true,
            requestNo: true,
            productName: true,
            title: true,
            structuredSpecs: true,
            contactName: true,
            deletedAt: true,
            status: true,
            companyName: true,
            contactPhone: true,
            contactZalo: true,
            contactEmail: true,
            contactFullName: true,
          },
        },
      },
    });
    if (!sheet || sheet.request.deletedAt) {
      throw new NotFoundException('Phiếu yêu cầu tìm nguồn không tồn tại.');
    }

    this.assertCanMutateSheet(ctx, actor.sub, sheet);

    editVersion(sheet.updatedAt, input.expectedVersion);
    const checklist = normalizeIntakeChecklist(sheet.checklistState);
    if (!isIntakeChecklistComplete(checklist)) {
      throw new UnprocessableEntityException({
        code: 'INTAKE_CHECKLIST_INCOMPLETE',
        message:
          'Chưa hoàn tất đủ 5/5 mục checklist kiểm tra phiếu bắt buộc. Không thể gửi phiếu sang Đội Trung Quốc.',
      });
    }

    if (
      (input.targetCnTeamCode !== undefined && input.targetCnTeamCode !== sheet.targetCnTeamCode) ||
      (input.internalNotesForCn !== undefined &&
        input.internalNotesForCn !== sheet.internalNotesForCn)
    )
      throw new UnprocessableEntityException({
        code: 'INTAKE_SAVE_REQUIRED',
        message: 'Hãy lưu thay đổi và kiểm tra lại phiếu trước khi gửi.',
      });
    const targetTeam = sheet.targetCnTeamCode;
    if (!isCnTeamCode(targetTeam)) {
      throw new UnprocessableEntityException({
        code: 'CN_TEAM_REQUIRED',
        message: 'Vui lòng chọn đội ngành hàng Trung Quốc trước khi gửi phiếu.',
      });
    }

    const effectiveProductVi = (
      sheet.normalizedProductNameVi ??
      sheet.request.productName ??
      sheet.request.title ??
      ''
    ).trim();
    if (!effectiveProductVi) {
      throw new UnprocessableEntityException({
        code: 'NORMALIZED_PRODUCT_REQUIRED',
        message: 'Tên sản phẩm chuẩn hóa không được để trống.',
      });
    }

    const effectiveNotes =
      input.internalNotesForCn !== undefined ? input.internalNotesForCn : sheet.internalNotesForCn;
    assertPiiFreeNotesForCn(effectiveNotes);
    this.assertNoExactCustomerPiiLeakedToCnFields(
      [effectiveNotes, effectiveProductVi, sheet.normalizedProductNameZh],
      sheet.request,
    );

    const savedRows = parseNormalizedSpecs(sheet.normalizedSpecs);
    const technical = {
      normalizedProductNameVi: effectiveProductVi,
      normalizedProductNameZh: sheet.normalizedProductNameZh,
      normalizedSpecs: Array.isArray(sheet.normalizedSpecs)
        ? savedRows
        : buildInitialSpecsFromCustomerStructuredSpecs(sheet.request.structuredSpecs),
      internalNotesForCn: effectiveNotes,
    };
    checkTechnicalFields(technical, sheet.request);
    if (
      !sheet.confirmedCategoryId ||
      !sheet.confirmedCategory ||
      !sheet.normalizedUnit?.trim() ||
      (!sheet.request.quantityUndetermined && !sheet.normalizedQuantity)
    )
      throw new UnprocessableEntityException(
        'Cần xác nhận ngành hàng, số lượng hoặc MOQ khảo sát và đơn vị tính.',
      );
    const translated = await this.translations?.suggest(requestId, technical);
    const roleForTransition = this.actorTransitionRole(ctx);
    const currentStatus = sheet.status as SourcingIntakeStatusCode;
    if (currentStatus === 'IN_REVIEW') {
      const step1 = sourcingIntakeTransition(
        'IN_REVIEW',
        'READY_FOR_CN',
        {
          role: roleForTransition,
        },
        { checklist, targetCnTeamCode: targetTeam },
      );
      if (!step1.ok) {
        throw new UnprocessableEntityException({ code: step1.code, message: step1.message });
      }
      const step2 = sourcingIntakeTransition(
        'READY_FOR_CN',
        'SENT_TO_CN',
        {
          role: roleForTransition,
        },
        { checklist, targetCnTeamCode: targetTeam },
      );
      if (!step2.ok) {
        throw new UnprocessableEntityException({ code: step2.code, message: step2.message });
      }
    } else if (currentStatus === 'READY_FOR_CN') {
      const check = sourcingIntakeTransition(
        'READY_FOR_CN',
        'SENT_TO_CN',
        {
          role: roleForTransition,
        },
        { checklist, targetCnTeamCode: targetTeam },
      );
      if (!check.ok) {
        throw new UnprocessableEntityException({ code: check.code, message: check.message });
      }
    } else {
      throw new UnprocessableEntityException({
        code: 'INVALID_DISPATCH_STATE',
        message: `Không thể gửi phiếu sang Đội Trung Quốc từ trạng thái ${currentStatus}.`,
      });
    }

    const slaUpdate = this.computePausedSlaTransition(sheet, 'SENT_TO_CN', now);

    const deliveries: Array<() => Promise<void>> = [];
    const { createdTask, handoff } = await this.prisma
      .$transaction(async (tx) => {
        await lockActiveTeam(tx, targetTeam);
        const changed = await tx.sourcingIntakeSheet.updateMany({
          where: {
            id: sheet.id,
            updatedAt: sheet.updatedAt,
            claimedByVnUserId: sheet.claimedByVnUserId,
            status: sheet.status,
            request: { deletedAt: null, status: { in: ['OPEN', 'QUOTED'] } },
          },
          data: {
            status: 'SENT_TO_CN',
            normalizedProductNameVi: effectiveProductVi,
            targetCnTeamCode: targetTeam,
            normalizedProductNameZh:
              translated?.normalizedProductNameZh ?? sheet.normalizedProductNameZh,
            ...(translated
              ? { normalizedSpecs: translated.normalizedSpecs as unknown as Prisma.InputJsonValue }
              : {}),
            internalNotesForCn: translated?.internalNotesForCn ?? effectiveNotes,
            dispatchedToCnAt: now,
            slaDueAt: slaUpdate.slaDueAt,
            slaPausedAt: slaUpdate.slaPausedAt,
            slaPausedTotalMs: slaUpdate.slaPausedTotalMs,
            slaBreached: slaUpdate.slaBreached,
          },
        });

        if (!changed.count) staleWrite();
        const sent = await tx.sourcingIntakeSheet.findUniqueOrThrow({ where: { id: sheet.id } });
        const technicalAttachments = await dispatchFiles(tx, requestId);
        if (
          !technicalAttachments.length &&
          !technical.normalizedSpecs.some((s) => s.valueVi?.trim() || s.valueZh?.trim()) &&
          !effectiveNotes?.trim()
        )
          throw new UnprocessableEntityException(
            'Cần có thông số kỹ thuật hoặc tệp mẫu đã được phép chia sẻ.',
          );
        const handoff = await this.buildBilingualHandoffPreview(
          {
            requestId,
            requestNo: sheet.request.requestNo,
            targetCnTeamCode: targetTeam,
            normalizedProductNameVi: effectiveProductVi,
            normalizedProductNameZh: sent.normalizedProductNameZh,
            confirmedCategory: sheet.confirmedCategory,
            normalizedSpecs: parseNormalizedSpecs(sent.normalizedSpecs),
            normalizedQuantity: sent.normalizedQuantity,
            quantityUndetermined: sheet.request.quantityUndetermined,
            normalizedUnit: sent.normalizedUnit,
            internalNotesForCn: sent.internalNotesForCn,
            targetUnitPrice:
              (sheet.request.targetUnitPrice ?? sheet.request.targetPrice)?.toString() ?? null,
            targetCurrency: sheet.request.targetCurrency,
            referenceLinks: cnReferenceLinks(sheet.request.referenceLinks, sheet.request),
            technicalAttachments,
            slaDueAt: sent.slaDueAt,
            dispatchedToCnAt: now,
          },
          tx,
        );
        const createdTask = await tx.cnSourcingTask.create({
          data: {
            intakeSheetId: sheet.id,
            requestId,
            teamCode: targetTeam,
            taskKind: input.taskKind,
            dispatchedByVnUserId: actor.sub,
            dispatchedAt: now,
            acceptedAt: null,
          },
          select: CN_SOURCING_TASK_SELECT,
        });
        assertNoCustomerPiiInCnPayload(createdTask);
        await recordBatch(tx, requestId, actor.sub, 'CN', [
          {
            taskId: createdTask.id,
            fields: {
              nameVi: sent.normalizedProductNameVi,
              nameZh: sent.normalizedProductNameZh,
              specs: sent.normalizedSpecs,
              notes: sent.internalNotesForCn,
              quantity: sent.normalizedQuantity,
              unit: sent.normalizedUnit,
              team: targetTeam,
              checklist,
              handoff,
            },
          },
        ]);
        deliveries.push(
          ...(await queueTeamNotices(tx, this.notifications, {
            taskId: createdTask.id,
            requestNo: sheet.request.requestNo,
            teamCode: targetTeam,
            productNameVi: effectiveProductVi,
            productNameZh:
              translated?.normalizedProductNameZh ??
              sheet.normalizedProductNameZh ??
              effectiveProductVi,
          })),
        );
        return { createdTask, handoff };
      })
      .catch(mapWriteConflict);

    const sanitizedCnTask = assertNoCustomerPiiInCnPayload(createdTask);

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing_intake.dispatched_to_cn',
      entityType: 'CnSourcingTask',
      entityId: createdTask.id,
      after: {
        requestId,
        teamCode: targetTeam,
        taskKind: input.taskKind,
        previousVersion: sheet.updatedAt.toISOString(),
        dispatchedAt: now.toISOString(),
      },
    });

    for (const deliver of deliveries) await deliver();
    const detail = await this.getSheetDetail(actor, requestId, now);
    return {
      detail,
      dispatchedTask: sanitizedCnTask,
      bilingualHandoffSheet: handoff,
    };
  }

  /**
   * H5.3 — VN Intake officer replies to a CN Sourcing Team clarification question
   * (strictly PII-guarded so customer phone/Zalo/email/company never leak into the thread).
   */
  async replyClarificationToCn(
    actor: AccessPayload,
    requestId: string,
    input: VnReplyClarificationInput,
    now = new Date(),
  ) {
    const ctx = await this.requireVnActorContext(actor);

    const sheet = await this.prisma.sourcingIntakeSheet.findUnique({
      where: { requestId },
      include: {
        request: {
          select: {
            requestNo: true,
            deletedAt: true,
            status: true,
            companyName: true,
            contactPhone: true,
            contactZalo: true,
            contactEmail: true,
            contactFullName: true,
          },
        },
      },
    });
    if (!sheet || sheet.request.deletedAt) {
      throw new NotFoundException('Phiếu yêu cầu tìm nguồn không tồn tại.');
    }

    this.assertCanMutateSheet(ctx, actor.sub, sheet);
    assertPiiFreeNotesForCn(input.message);
    this.assertNoExactCustomerPiiLeakedToCnFields([input.message], sheet.request);

    const cnTask = await this.prisma.cnSourcingTask.findFirst({
      where: { id: input.cnTaskId, requestId },
      select: { id: true, acceptedByCnUserId: true, teamCode: true },
    });
    if (!cnTask) {
      throw new NotFoundException('Không tìm thấy nhiệm vụ tìm nguồn Trung Quốc tương ứng.');
    }

    const { reply, deliver } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${requestId} FOR UPDATE`;
      if (
        input.replyToId &&
        !(await tx.cnSourcingClarification.findFirst({
          where: { id: input.replyToId, cnTaskId: cnTask.id },
        }))
      )
        throw new NotFoundException();
      if (
        !(await tx.sourcingIntakeSheet.findFirst({
          where: {
            id: sheet.id,
            claimedByVnUserId: sheet.claimedByVnUserId,
            updatedAt: sheet.updatedAt,
          },
        }))
      )
        staleWrite();
      if (input.replyToId && input.markResolved) {
        await tx.cnSourcingClarification.updateMany({
          where: { id: input.replyToId, cnTaskId: cnTask.id },
          data: { resolvedAt: now },
        });
      }
      const reply = await tx.cnSourcingClarification.create({
        data: {
          cnTaskId: cnTask.id,
          authorUserId: actor.sub,
          authorSide: 'VN',
          message: input.message,
          replyToId: input.replyToId ?? null,
          resolvedAt: input.markResolved ? now : null,
        },
      });

      const deliver = cnTask.acceptedByCnUserId
        ? await this.notifications.stage(
            tx,
            'sourcing.vn_clarification_replied',
            cnTask.acceptedByCnUserId,
            { taskId: cnTask.id, requestNo: sheet.request.requestNo, clarificationId: reply.id },
          )
        : null;
      return { reply, deliver };
    });
    await deliver?.();

    if (
      cnTask.acceptedByCnUserId &&
      (await mayDeliver(
        this.prisma,
        cnTask.acceptedByCnUserId,
        'sourcing.vn_clarification_replied',
        { taskId: cnTask.id },
      ))
    ) {
      this.realtime?.toUser(cnTask.acceptedByCnUserId, 'sourcing.clarification', {
        taskId: cnTask.id,
        requestId,
        authorSide: 'VN',
        clarificationId: reply.id,
      });
    }

    return this.getSheetDetail(actor, requestId, now);
  }
}
