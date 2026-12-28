import { cnProductComparison, cnProgress, knownCnValue } from '@cvc/shared';
import {
  buildFactoryInquiryTemplate,
  buildSuggestedChineseKeywords,
  CN_PROVINCES,
  computeSourcingSlaState,
  getClustersForCnTeam,
  isCnTeamCode,
  normalizeCnCode,
  normalizeCnSourcingChannels,
  type NormalizedBilingualSpec,
  sourcingIntakeTransition,
} from '@cvc/shared';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { checkCompanyFiles } from './cn-company';
import { checkQuoteFiles } from './cn-fulfillment';
import { draftConflicts, identityConflict, identityMatches } from './cn-identity';
import { protectedDraft } from './cn-option-draft';
import { savedDraft, storeDraft } from './cn-option-draft';
import { checkProductFiles } from './cn-product';
import { currentQuote, revisionInfo, revisionSelect } from './cn-revision';
import type {
  CnAskClarificationInput,
  CnSaveProgressInput,
  CnSourcingQueueQueryInput,
  CnSubmitResultsInput,
  CnWarehouseSupplierSearchInput,
} from './cn-sourcing.dto';
import { companyRequired } from './cn-sourcing.dto';
import { appliedFields, appliedRevision, reviewRevisionId } from './issue-correction';
import { reviewedFiles } from './rfq-file-review';
import {
  assertNoCustomerPiiInCnPayload,
  CN_SOURCING_TASK_SELECT,
  CN_SUPPLIER_LINK_SELECT,
  cnReferenceLinks,
  cnSupplierView,
  warehouseContact,
} from './sourcing-data-access';
import {
  SourcingDataSeparationService,
  type StaffSourcingContext,
} from './sourcing-data-separation.service';
import { mayDeliver } from './sourcing-notice';
import { reQuoteContextSchema } from './sourcing-warehouse.dto';
import { editVersion, mapWriteConflict, recordBatch, staleWrite } from './sourcing-write';
import { comparisonSupplier } from './vn-comparison';
import { warehouseRights } from './warehouse-access';

const supplierSelect = {
  id: true,
  legalNameZh: true,
  legalNameEn: true,
  companyType: true,
  companyAddress: true,
  mainProducts: true,
  establishedYear: true,
  factoryScale: true,
  certificationsSummary: true,
  displayNameVi: true,
  unifiedSocialCreditCode: true,
  province: true,
  city: true,
  industrialCluster: true,
  source1688Url: true,
  websiteUrl: true,
  contactName: true,
  contactPhone: true,
  contactWechat: true,
  businessLicenseFileId: true,
  businessCardFileId: true,
  ...CN_SUPPLIER_LINK_SELECT,
} satisfies Prisma.WarehouseSupplierSelect;

function reQuoteFor(task: { taskKind: string; reQuoteContext: Prisma.JsonValue }) {
  // Older tasks predate the context column and keep their original requirements.
  return task.taskKind === 'REQUOTE_FAST_TRACK' && task.reQuoteContext != null
    ? reQuoteContextSchema.parse(task.reQuoteContext)
    : null;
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

// H5.3 — China Sourcing Team Portal service (`CN01..CN09`):
// - Strict team-scoped visibility (`CN01..CN09`) and zero customer PII (`CN_SOURCING_TASK_SELECT`)
// - Independent task acceptance timestamp (`acceptedAt` vs `dispatchedAt`) with atomic lock
// - Realtime / async technical clarification thread back to Vietnam Intake (`CnSourcingClarification`)
// - 31-province & flagship industrial cluster recommendations + 1-tap keywords & factory inquiry template
// - 6-channel sourcing checklist + 1..N supplier legal profiles (`营业执照`) & CNY quote submission
@Injectable()
export class CnSourcingService {
  private readonly logger = new Logger(CnSourcingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dataSeparation: SourcingDataSeparationService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  private async requireCnActorContext(actor: AccessPayload): Promise<StaffSourcingContext> {
    const ctx = await this.dataSeparation.resolveStaffContext(actor);
    if (!ctx.isCnSide && actor.role !== 'admin') {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message:
          '仅限中国寻源团队或系统管理员访问 / Chỉ nhân sự Đội Tìm nguồn Trung Quốc hoặc Admin mới được truy cập.',
      });
    }
    return ctx;
  }

  private actorTransitionRole(ctx: StaffSourcingContext): string {
    if (ctx.platformRole === 'admin') return 'admin';
    if (ctx.isCnLead) return 'cn_sourcing_lead';
    return 'cn_sourcing';
  }

  private assertTeamAllowed(ctx: StaffSourcingContext, teamCode: string): void {
    if (ctx.platformRole === 'admin' || ctx.isCnLead) return;
    if (!isCnTeamCode(teamCode) || !ctx.cnTeamCodes.includes(teamCode)) {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: `您不属于行业组 ${teamCode} / Bạn không thuộc đội ngành hàng ${teamCode}.`,
      });
    }
  }

  async getDashboardAndQueue(
    actor: AccessPayload,
    query: CnSourcingQueueQueryInput,
    now = new Date(),
  ) {
    const ctx = await this.requireCnActorContext(actor);
    const isLeadOrAdmin = actor.role === 'admin' || ctx.isCnLead;

    if (query.teamCode) {
      this.assertTeamAllowed(ctx, query.teamCode);
    }

    const teams = await this.prisma.cnSourcingTeam.findMany({ orderBy: { code: 'asc' } });
    if (!isLeadOrAdmin && ctx.cnTeamCodes.length === 0) {
      return {
        viewerContext: {
          userId: actor.sub,
          sourcingRole: ctx.sourcingRole,
          assignedTeams: [],
          isLeadOrAdmin: false,
        },
        kpis: {
          pendingAcceptCount: 0,
          inProgressCount: 0,
          completedCount: 0,
          dueSoonCount: 0,
          clarificationCount: 0,
        },
        teams,
        items: [],
        total: 0,
        page: query.page,
        limit: query.limit,
      };
    }

    const baseTeamWhere: Prisma.CnSourcingTaskWhereInput = query.teamCode
      ? { teamCode: query.teamCode }
      : !isLeadOrAdmin
        ? { teamCode: { in: ctx.cnTeamCodes } }
        : {};

    const allTasksInScope = await this.prisma.cnSourcingTask.findMany({
      where: {
        ...baseTeamWhere,
        request: { deletedAt: null },
        ...(!isLeadOrAdmin
          ? { OR: [{ acceptedByCnUserId: null }, { acceptedByCnUserId: actor.sub }] }
          : {}),
      },
      orderBy: [{ dispatchedAt: 'desc' }],
      select: { ...CN_SOURCING_TASK_SELECT, flowRevisions: appliedRevision },
    });

    for (const row of allTasksInScope)
      Object.assign(row.intakeSheet, appliedFields(row.flowRevisions?.[0]?.fields));
    // Defense-in-depth runtime PII verification on raw Prisma result
    assertNoCustomerPiiInCnPayload(allTasksInScope);

    const queue = allTasksInScope.map((row) => {
      const sla = computeSourcingSlaState(
        {
          slaDueAt: row.intakeSheet.slaDueAt,
          slaPausedAt: row.intakeSheet.slaPausedAt,
          completedOrPublishedAt: row.intakeSheet.proposalsPublishedAt,
        },
        now,
      );
      const dueSoon =
        !row.completedAt &&
        !row.intakeSheet.proposalsPublishedAt &&
        !sla.isPaused &&
        !row.intakeSheet.slaBreached &&
        sla.isWarning;
      return { row, sla, dueSoon };
    });
    let dueSoonCount = 0;
    let pendingAcceptCount = 0;
    let inProgressCount = 0;
    let completedCount = 0;
    let clarificationCount = 0;

    for (const { row, dueSoon } of queue) {
      if (dueSoon) dueSoonCount++;
      if (row.completedAt) {
        completedCount += 1;
      } else if (row.acceptedAt) {
        inProgressCount += 1;
      } else {
        pendingAcceptCount += 1;
      }
      if (row.clarifications.some((c) => !c.resolvedAt)) {
        clarificationCount += 1;
      }
    }

    const filtered = queue
      .filter(({ row, dueSoon }) => {
        if (query.stage === 'DUE_SOON' && !dueSoon) return false;
        if (query.stage === 'CLARIFICATION' && !row.clarifications.some((c) => !c.resolvedAt))
          return false;
        if (query.mineOnly && row.acceptedByCnUserId !== actor.sub) {
          return false;
        }
        if (query.stage === 'PENDING_ACCEPT' && (row.acceptedAt || row.completedAt)) {
          return false;
        }
        if (query.stage === 'IN_PROGRESS' && (!row.acceptedAt || row.completedAt)) {
          return false;
        }
        if (query.stage === 'COMPLETED' && !row.completedAt) {
          return false;
        }
        if (query.q) {
          const needle = query.q.toLowerCase();
          const hay = [
            row.intakeSheet.request.requestNo,
            row.intakeSheet.normalizedProductNameZh ?? '',
            row.intakeSheet.normalizedProductNameVi ?? '',
            row.intakeSheet.confirmedCategory?.nameZh ?? '',
            row.intakeSheet.confirmedCategory?.name ?? '',
            row.teamCode,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      })
      .map(({ row, sla }) => {
        const reQuote = reQuoteFor(row);
        const stage = row.completedAt
          ? 'COMPLETED'
          : row.acceptedAt
            ? 'IN_PROGRESS'
            : 'PENDING_ACCEPT';

        return assertNoCustomerPiiInCnPayload({
          id: row.id,
          requestId: row.requestId,
          requestNo: row.intakeSheet.request.requestNo,
          teamCode: row.teamCode,
          taskKind: row.taskKind,
          stage,
          intakeStatus: row.intakeSheet.status,
          productNameZh: row.intakeSheet.normalizedProductNameZh,
          productNameVi: row.intakeSheet.normalizedProductNameVi,
          category: row.intakeSheet.confirmedCategory,
          quantity: reQuote?.quantity ?? row.intakeSheet.normalizedQuantity,
          quantityUndetermined: !reQuote && row.intakeSheet.request.quantityUndetermined,
          unit:
            reQuote?.unit ?? row.intakeSheet.normalizedUnit ?? row.intakeSheet.request.quantityUnit,
          dispatchedAt: row.dispatchedAt,
          acceptedByCnUserId: row.acceptedByCnUserId,
          acceptedAt: row.acceptedAt,
          completedAt: row.completedAt,
          sourcingChannelsUsed: normalizeCnSourcingChannels(row.sourcingChannelsUsed),
          submittedQuoteCount: row.quoteHistories.length,
          clarificationCount: row.clarifications.length,
          sla: {
            slaDueAt: sla.slaDueAt,
            isPaused: sla.isPaused,
            remainingMs: sla.remainingMs,
            completedAt: row.intakeSheet.proposalsPublishedAt,
            isWarning: !row.intakeSheet.proposalsPublishedAt && !sla.isPaused && sla.isWarning,
            isBreached: sla.isBreached || row.intakeSheet.slaBreached,
          },
        });
      });

    const total = filtered.length;
    const start = (query.page - 1) * query.limit;
    const items = filtered.slice(start, start + query.limit);

    return assertNoCustomerPiiInCnPayload({
      viewerContext: {
        userId: actor.sub,
        sourcingRole: ctx.sourcingRole,
        assignedTeams: isLeadOrAdmin ? teams.map((t) => t.code) : ctx.cnTeamCodes,
        isLeadOrAdmin,
      },
      kpis: {
        dueSoonCount,
        pendingAcceptCount,
        inProgressCount,
        completedCount,
        clarificationCount,
      },
      teams,
      items,
      total,
      page: query.page,
      limit: query.limit,
    });
  }

  async searchWarehouseSuppliers(actor: AccessPayload, query: CnWarehouseSupplierSearchInput) {
    await this.requireCnActorContext(actor);

    const whereAnd: Prisma.WarehouseSupplierWhereInput[] = [];
    if (query.identityName || query.identityCode) {
      const matches = await identityMatches(this.prisma, query.identityName, query.identityCode);
      whereAnd.push({ id: { in: matches.map((m) => m.id) } });
    }
    if (query.id) whereAnd.push({ id: query.id });
    const linked = { supplier: { is: { accounts: { some: {} } } } };
    if (query.account) whereAnd.push(query.account === 'linked' ? linked : { NOT: linked });
    if (query.province) {
      whereAnd.push({ province: { contains: query.province } });
    }
    if (query.q) {
      const q = query.q;
      whereAnd.push({
        OR: [
          { legalNameZh: { contains: q } },
          { displayNameVi: { contains: q } },
          { unifiedSocialCreditCode: { contains: q } },
          { industrialCluster: { contains: q } },
          { city: { contains: q } },
        ],
      });
    }

    const items = await this.prisma.warehouseSupplier.findMany({
      where: whereAnd.length > 0 ? { AND: whereAnd } : undefined,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: query.identityName || query.identityCode ? 25 : query.limit,
      select: supplierSelect,
    });

    return assertNoCustomerPiiInCnPayload({
      items: items.map(warehouseContact),
    });
  }

  async authorizeTechnicalTask(actor: AccessPayload, taskId: string) {
    const ctx = await this.requireCnActorContext(actor);
    const task = await this.prisma.cnSourcingTask.findUnique({
      where: { id: taskId },
      select: { requestId: true, teamCode: true, acceptedByCnUserId: true },
    });
    if (!task) throw new NotFoundException();
    this.assertTeamAllowed(ctx, task.teamCode);
    if (actor.role !== 'admin' && !ctx.isCnLead && task.acceptedByCnUserId !== actor.sub)
      throw new ForbiddenException();
    return task.requestId;
  }
  async getTaskDetail(actor: AccessPayload, taskId: string, now = new Date()) {
    const ctx = await this.requireCnActorContext(actor);
    const isLeadOrAdmin = actor.role === 'admin' || ctx.isCnLead;

    const task = await this.prisma.cnSourcingTask.findFirst({
      where: {
        id: taskId,
        request: { deletedAt: null },
        ...(!isLeadOrAdmin ? { teamCode: { in: ctx.cnTeamCodes } } : {}),
      },
      select: {
        ...CN_SOURCING_TASK_SELECT,
        flowRevisions: appliedRevision,
        quoteHistories: {
          ...CN_SOURCING_TASK_SELECT.quoteHistories,
          select: {
            ...CN_SOURCING_TASK_SELECT.quoteHistories.select,
            flowRevisions: { where: { kind: 'CN_HANDOFF' }, take: 1, select: revisionSelect },
          },
        },
        optionDrafts: { where: { userId: actor.sub }, select: { payload: true } },
      },
    });

    if (!task) {
      // Distinguish wrong-team (403) vs non-existent (404)
      const existsAnyTeam = await this.prisma.cnSourcingTask.findUnique({
        where: { id: taskId },
        select: { id: true, teamCode: true },
      });
      if (existsAnyTeam) {
        this.assertTeamAllowed(ctx, existsAnyTeam.teamCode);
      }
      throw new NotFoundException('寻源任务不存在 / Phiếu tìm nguồn không tồn tại.');
    }

    if (!isLeadOrAdmin && task.acceptedByCnUserId && task.acceptedByCnUserId !== actor.sub)
      throw new ForbiddenException();
    Object.assign(task.intakeSheet, appliedFields(task.flowRevisions?.[0]?.fields));
    // A revision snapshot includes internal supplier fields. Inspect only the projected history.
    const submitted = task.quoteHistories.map(({ flowRevisions, ...quote }) => ({
      ...quote,
      handoffRevision: revisionInfo(flowRevisions?.[0]),
    }));
    assertNoCustomerPiiInCnPayload({ ...task, quoteHistories: submitted });

    const reQuote = reQuoteFor(task);
    const saved =
      !task.completedAt && (isLeadOrAdmin || task.acceptedByCnUserId === actor.sub)
        ? task.optionDrafts?.[0]
        : undefined;
    const stored = saved ? savedDraft.parse(saved.payload) : null;
    const draftLocked =
      !!stored && protectedDraft(stored.draft, await warehouseRights(this.prisma, actor));
    const snapshot = draftLocked ? null : stored;
    const ids = snapshot?.draft.cards.flatMap((c) => (c.supplierId ? [c.supplierId] : [])) ?? [];
    const suppliers = ids.length
      ? await this.prisma.warehouseSupplier.findMany({
          where: { id: { in: ids } },
          select: supplierSelect,
        })
      : [];
    const draft = snapshot
      ? {
          conflicts: await draftConflicts(
            this.prisma,
            snapshot.draft.cards.map((c) => {
              const known = suppliers.find((s) => s.id === c.supplierId);
              return known
                ? {
                    ...c,
                    legalNameZh: known.legalNameZh,
                    unifiedSocialCreditCode: known.unifiedSocialCreditCode ?? '',
                  }
                : c;
            }),
          ),
          active: snapshot.draft.active,
          cards: snapshot.draft.cards.map(({ supplierId, ...card }) => {
            const supplier = suppliers.find((s) => s.id === supplierId);
            return { ...card, existingSupplier: supplier ? warehouseContact(supplier) : undefined };
          }),
        }
      : null;
    const quantity = reQuote?.quantity ?? task.intakeSheet.normalizedQuantity;
    const unit =
      reQuote?.unit ?? task.intakeSheet.normalizedUnit ?? task.intakeSheet.request.quantityUnit;
    const targets = reQuote
      ? await this.prisma.warehouseSupplier.findMany({
          where: { id: { in: reQuote.supplierIds } },
          select: supplierSelect,
        })
      : [];
    const extra = await this.prisma.sourcingContactFile.findMany({
      where: { addedAt: { not: null }, log: { intakeSheet: { requestId: task.requestId } } },
      select: {
        id: true,
        fileObjectId: true,
        fileObject: { select: { declaredMime: true, detectedMime: true, sizeBytes: true } },
      },
    });
    const allFiles = [
      ...task.intakeSheet.request.attachments,
      ...extra.map((row) => ({
        ...row,
        kind:
          (row.fileObject.detectedMime ?? row.fileObject.declaredMime) === 'application/pdf'
            ? ('SPEC_DOCUMENT' as const)
            : ('MEDIA' as const),
        sortIndex: 0,
        fileObject: { ...row.fileObject, id: row.fileObjectId },
      })),
    ];
    const fields = task.flowRevisions?.[0]?.fields;
    const raw =
      fields && typeof fields === 'object' && !Array.isArray(fields) ? fields.handoff : null;
    const handoff = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
    const currency = handoff?.targetCurrency;
    // Older handoffs predate the price snapshot. An explicit null must remain empty.
    const target =
      handoff && 'targetUnitPrice' in handoff
        ? handoff.targetUnitPrice
        : (
            task.intakeSheet.request.targetUnitPrice ?? task.intakeSheet.request.targetPrice
          )?.toString();
    const internal = new Set<string>();
    const reviewed = await reviewedFiles(this.prisma, allFiles, task.requestId, taskId, internal);
    const specs = parseNormalizedSpecs(task.intakeSheet.normalizedSpecs);
    const commonIssue =
      draft &&
      (await this.prisma.sourcingIssue.findFirst({
        where: {
          requestId: task.requestId,
          optionId: null,
          OR: [{ replyId: null }, { correctedInId: null }],
        },
        select: { id: true },
      }));
    const recommendedClusters = getClustersForCnTeam(task.teamCode);
    const suggestedKeywordsZh = buildSuggestedChineseKeywords({
      productNameZh: task.intakeSheet.normalizedProductNameZh,
      productNameVi: task.intakeSheet.normalizedProductNameVi,
      categoryNameZh: task.intakeSheet.confirmedCategory?.nameZh,
      specs,
      topClusterCityZh: recommendedClusters[0]?.cityZh ?? null,
    });

    const quantityUndetermined =
      !reQuote &&
      (typeof handoff?.quantityUndetermined === 'boolean'
        ? handoff.quantityUndetermined
        : task.intakeSheet.request.quantityUndetermined);
    const inquiryTemplate = buildFactoryInquiryTemplate({
      productNameZh: task.intakeSheet.normalizedProductNameZh,
      productNameVi: task.intakeSheet.normalizedProductNameVi,
      quantity: quantityUndetermined ? null : quantity,
      unit,
      specs,
      technicalNotes: task.intakeSheet.internalNotesForCn,
    });

    // History includes registered suppliers and previously contacted external factories.
    const internalWarehouseMatches =
      reQuote || task.intakeSheet.confirmedCategoryId
        ? await this.prisma.warehouseProductSpec.findMany({
            where: reQuote
              ? { id: reQuote.productId }
              : { categoryId: task.intakeSheet.confirmedCategoryId },
            take: 5,
            orderBy: { updatedAt: 'desc' },
            select: {
              id: true,
              nameVi: true,
              nameZh: true,
              defaultUnit: true,
              quoteHistories: {
                ...(reQuote
                  ? {
                      where: { warehouseSupplierId: { in: reQuote.supplierIds } },
                      distinct: ['warehouseSupplierId' as const],
                    }
                  : { take: 3 }),
                orderBy: { quotedAt: 'desc' },
                select: {
                  id: true,
                  quotedAt: true,
                  unitPriceCny: true,
                  quantity: true,
                  unit: true,
                  moq: true,
                  incoterms: true,
                  taxIncluded: true,
                  leadTimeDays: true,
                  warrantyTerms: true,
                  sourceChannel: true,
                  warehouseSupplier: {
                    select: {
                      id: true,
                      legalNameZh: true,
                      displayNameVi: true,
                      unifiedSocialCreditCode: true,
                      province: true,
                      city: true,
                      industrialCluster: true,
                      source1688Url: true,
                      contactName: true,
                      contactPhone: true,
                      contactWechat: true,
                      ...CN_SUPPLIER_LINK_SELECT,
                    },
                  },
                },
              },
            },
          })
        : [];

    const sla = computeSourcingSlaState(
      {
        slaDueAt: task.intakeSheet.slaDueAt,
        slaPausedAt: task.intakeSheet.slaPausedAt,
        completedOrPublishedAt: task.intakeSheet.proposalsPublishedAt,
      },
      now,
    );

    const teamDefinition = await this.prisma.cnSourcingTeam.findUnique({
      where: { code: task.teamCode },
    });

    return assertNoCustomerPiiInCnPayload({
      viewerContext: {
        userId: actor.sub,
        isLeadOrAdmin,
        isAcceptedByMe: task.acceptedByCnUserId === actor.sub,
        canAccept: !task.acceptedByCnUserId && !task.completedAt,
        canEdit:
          !draftLocked &&
          !task.completedAt &&
          (isLeadOrAdmin || task.acceptedByCnUserId === actor.sub),
      },
      task: {
        version: task.updatedAt,
        reviewRevisionId: reviewRevisionId(task.flowRevisions?.[0]),
        id: task.id,
        intakeSheetId: task.intakeSheetId,
        requestId: task.requestId,
        requestNo: task.intakeSheet.request.requestNo,
        teamCode: task.teamCode,
        teamDefinition,
        taskKind: task.taskKind,
        reQuoteSuppliers:
          reQuote?.supplierIds.flatMap((id) => {
            const target = targets.find((s) => s.id === id);
            return target ? [warehouseContact(target)] : [];
          }) ?? [],
        intakeStatus: task.intakeSheet.status,
        dispatchedAt: task.dispatchedAt,
        acceptedByCnUserId: task.acceptedByCnUserId,
        acceptedAt: task.acceptedAt,
        completedAt: task.completedAt,
        draft: draft && {
          ...draft,
          progress: draft.cards.map((card, i) => {
            const conflict = draft.conflicts[i];
            const progress = cnProgress(
              {
                ...card,
                unifiedSocialCreditCode:
                  card.existingSupplier?.unifiedSocialCreditCode || card.unifiedSocialCreditCode,
                contactName: card.supplierContactName,
                contactPhone: card.supplierContactPhone,
              },
              specs,
              snapshot?.channels ?? normalizeCnSourcingChannels(task.sourcingChannelsUsed),
              conflict.warehouse || conflict.duplicate,
              reviewRevisionId(task.flowRevisions?.[0]),
            );
            return commonIssue ? { ...progress, ready: false } : progress;
          }),
        },
        draftLocked,
        sourcingChannelsUsed:
          snapshot?.channels ?? normalizeCnSourcingChannels(task.sourcingChannelsUsed),
        cnResultNotes: snapshot ? snapshot.notes : task.cnResultNotes,
        sla: {
          slaDueAt: sla.slaDueAt,
          isPaused: sla.isPaused,
          remainingMs: sla.remainingMs,
          completedAt: task.intakeSheet.proposalsPublishedAt,
          isWarning: !task.intakeSheet.proposalsPublishedAt && !sla.isPaused && sla.isWarning,
          isBreached: sla.isBreached || task.intakeSheet.slaBreached,
        },
        requirement: {
          targetUnitPrice:
            !reQuote && typeof target === 'string' && /^\d+(?:\.\d+)?$/.test(target)
              ? target
              : null,
          targetCurrency:
            currency === 'VND' || currency === 'CNY' || currency === 'USD'
              ? currency
              : task.intakeSheet.request.targetCurrency,
          productNameZh: task.intakeSheet.normalizedProductNameZh,
          productNameVi: task.intakeSheet.normalizedProductNameVi,
          category: task.intakeSheet.confirmedCategory,
          quantity,
          quantityUndetermined,
          unit,
          specifications: specs,
          technicalNotesForCn: task.intakeSheet.internalNotesForCn,
          specFilesProvided: task.intakeSheet.request.specFilesProvided,
          referenceLinks: cnReferenceLinks(handoff?.referenceLinks),
          awaitingReview: allFiles.length - reviewed.size - internal.size,
          attachments: allFiles
            .filter((att) => reviewed.has(att.id))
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
              fileName: att.kind + '-' + att.id,
              declaredMime: att.fileObject.declaredMime,
              sizeBytes: att.fileObject.sizeBytes,
            })),
        },
        clarifications: task.clarifications,
        submittedQuotes: submitted.map((q) => ({
          handoffRevision: q.handoffRevision,
          id: q.id,
          quotedAt: q.quotedAt,
          quantity: q.quantity,
          unit: q.unit,
          unitPriceCny: q.unitPriceCny.toString(),
          tieredPrices: Array.isArray(q.tieredPrices) ? q.tieredPrices : [],
          moq: q.moq,
          incoterms: q.incoterms,
          deliveryPlace: q.deliveryPlace,
          preliminaryPayment: q.preliminaryPayment,
          fulfillment: q.fulfillment,
          manualReview: q.manualReview,
          taxIncluded: q.taxIncluded,
          leadTimeDays: q.leadTimeDays,
          warrantyTerms: q.warrantyTerms,
          specMatchStatus: q.specMatchStatus,
          specDiffNotes: q.specDiffNotes,
          quoteAttachmentFileIds: Array.isArray(q.quoteAttachmentFileIds)
            ? q.quoteAttachmentFileIds
            : [],
          sourceChannel: q.sourceChannel,
          validUntil: q.validUntil?.toISOString().slice(0, 10) ?? null,
          model: q.supplierModel,
          discoverySnapshot: q.discoverySnapshot,
          offeredProduct: q.offeredProduct,
          sourceNote: q.sourceNote,
          supplier: cnSupplierView(q.warehouseSupplier),
        })),
      },
      toolkit: {
        recommendedClusters,
        provincesCount: CN_PROVINCES.length,
        suggestedKeywordsZh,
        inquiryTemplate,
        internalWarehouseMatches: internalWarehouseMatches.map((m) => ({
          productId: m.id,
          nameVi: m.nameVi,
          nameZh: m.nameZh,
          defaultUnit: m.defaultUnit,
          quotes: m.quoteHistories.map((qh) => ({
            id: qh.id,
            quotedAt: qh.quotedAt,
            unitPriceCny: qh.unitPriceCny.toString(),
            quantity: qh.quantity,
            unit: qh.unit,
            moq: qh.moq,
            incoterms: qh.incoterms,
            taxIncluded: qh.taxIncluded,
            leadTimeDays: qh.leadTimeDays,
            warrantyTerms: qh.warrantyTerms,
            sourceChannel: qh.sourceChannel,
            supplier: warehouseContact(qh.warehouseSupplier),
          })),
        })),
      },
    });
  }

  /**
   * "Nhận xử lý yêu cầu / 接单处理" — records `acceptedAt` strictly independent of
   * `dispatchedAt` with atomic SQL lock (`409 Conflict` on race) and transitions
   * `SENT_TO_CN -> CN_ACCEPTED`.
   */
  async acceptTask(actor: AccessPayload, taskId: string, now = new Date()) {
    const ctx = await this.requireCnActorContext(actor);

    const existingMeta = await this.prisma.cnSourcingTask.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        teamCode: true,
        intakeSheetId: true,
        taskKind: true,
        dispatchedAt: true,
        acceptedByCnUserId: true,
        acceptedAt: true,
        intakeSheet: { select: { status: true } },
      },
    });
    if (!existingMeta) {
      throw new NotFoundException('寻源任务不存在 / Phiếu tìm nguồn không tồn tại.');
    }

    this.assertTeamAllowed(ctx, existingMeta.teamCode);

    const requote =
      existingMeta.taskKind === 'REQUOTE_FAST_TRACK' &&
      existingMeta.intakeSheet.status === 'CN_QUOTED';
    const won = await this.prisma
      .$transaction(async (tx) => {
        const atomicAccept = await tx.cnSourcingTask.updateMany({
          where: {
            id: taskId,
            acceptedByCnUserId: null,
            teamCode: existingMeta.teamCode,
            completedAt: null,
            request: { deletedAt: null, status: { in: ['OPEN', 'QUOTED'] } },
            intakeSheet: { status: requote ? 'CN_QUOTED' : 'SENT_TO_CN' },
          },
          data: {
            acceptedByCnUserId: actor.sub,
            acceptedAt: now,
          },
        });

        if (!atomicAccept.count) return false;
        if (requote) return true;
        const check = sourcingIntakeTransition('SENT_TO_CN', 'CN_ACCEPTED', {
          role: this.actorTransitionRole(ctx),
        });
        if (!check.ok) staleWrite();
        await tx.sourcingIntakeSheet.update({
          where: { id: existingMeta.intakeSheetId, status: 'SENT_TO_CN' },
          data: { status: 'CN_ACCEPTED' },
        });
        return true;
      })
      .catch(mapWriteConflict);
    if (!won) {
      const reloaded = await this.prisma.cnSourcingTask.findUnique({
        where: { id: taskId },
        select: { acceptedByCnUserId: true, acceptedAt: true },
      });
      if (reloaded?.acceptedByCnUserId === actor.sub) {
        return this.getTaskDetail(actor, taskId, now);
      }
      throw new ConflictException({
        code: 'CN_TASK_ALREADY_ACCEPTED',
        message:
          '该寻源任务已被其他组员接单 (409 Conflict) / Phiếu này đã được thành viên khác trong đội nhận xử lý.',
        acceptedByCnUserId: reloaded?.acceptedByCnUserId ?? null,
        acceptedAt: reloaded?.acceptedAt ?? null,
      });
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'cn_sourcing.task_accepted',
      entityType: 'CnSourcingTask',
      entityId: taskId,
      after: {
        teamCode: existingMeta.teamCode,
        dispatchedAt: existingMeta.dispatchedAt.toISOString(),
        acceptedAt: now.toISOString(),
      },
    });

    return this.getTaskDetail(actor, taskId, now);
  }

  /**
   * "Hỏi lại bộ phận VN / 向越南团队提问" — posts an internal clarification message
   * without altering the original or normalized sheet, and pushes realtime + notification
   * to the VN intake assignee.
   */
  async askClarificationToVn(
    actor: AccessPayload,
    taskId: string,
    input: CnAskClarificationInput,
    now = new Date(),
  ) {
    const ctx = await this.requireCnActorContext(actor);

    const taskMeta = await this.prisma.cnSourcingTask.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        teamCode: true,
        acceptedByCnUserId: true,
        completedAt: true,
        requestId: true,
        dispatchedByVnUserId: true,
        intakeSheet: {
          select: {
            claimedByVnUserId: true,
            request: { select: { requestNo: true } },
          },
        },
      },
    });
    if (!taskMeta) {
      throw new NotFoundException('寻源任务不存在 / Phiếu tìm nguồn không tồn tại.');
    }

    this.assertTeamAllowed(ctx, taskMeta.teamCode);

    if (taskMeta.completedAt || (!ctx.isCnLead && taskMeta.acceptedByCnUserId !== actor.sub))
      throw new ForbiddenException();
    if (
      input.replyToId &&
      !(await this.prisma.cnSourcingClarification.findFirst({
        where: { id: input.replyToId, cnTaskId: taskId },
      }))
    )
      throw new NotFoundException();
    const { clarification, vnRecipientId, deliver } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${taskMeta.requestId} FOR UPDATE`;
      const current = await tx.sourcingIntakeSheet.findUnique({
        where: { requestId: taskMeta.requestId },
        select: { claimedByVnUserId: true },
      });
      const vnRecipientId = current?.claimedByVnUserId;
      const clarification = await tx.cnSourcingClarification.create({
        data: {
          cnTaskId: taskId,
          authorUserId: actor.sub,
          authorSide: 'CN',
          message: input.message,
          replyToId: input.replyToId ?? null,
        },
        select: {
          id: true,
          authorSide: true,
          message: true,
          replyToId: true,
          resolvedAt: true,
          createdAt: true,
        },
      });

      const deliver = vnRecipientId
        ? await this.notifications.stage(tx, 'sourcing.cn_clarification_asked', vnRecipientId, {
            requestId: taskMeta.requestId,
            requestNo: taskMeta.intakeSheet.request.requestNo,
            taskId,
            clarificationId: clarification.id,
            teamCode: taskMeta.teamCode,
          })
        : null;
      return { clarification, vnRecipientId, deliver };
    });
    await deliver?.();
    if (
      vnRecipientId &&
      (await mayDeliver(this.prisma, vnRecipientId, 'sourcing.cn_clarification_asked', {
        requestId: taskMeta.requestId,
      }))
    ) {
      this.realtime.toUser(vnRecipientId, 'sourcing.clarification', {
        taskId,
        requestId: taskMeta.requestId,
        authorSide: 'CN',
        clarificationId: clarification.id,
      });
    }

    return this.getTaskDetail(actor, taskId, now);
  }

  async saveProgress(
    actor: AccessPayload,
    taskId: string,
    input: CnSaveProgressInput,
    now = new Date(),
  ) {
    const ctx = await this.requireCnActorContext(actor);
    const isLeadOrAdmin = actor.role === 'admin' || ctx.isCnLead;

    const meta = await this.prisma.cnSourcingTask.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        teamCode: true,
        taskKind: true,
        reQuoteContext: true,
        requestId: true,
        acceptedByCnUserId: true,
        completedAt: true,
        updatedAt: true,
      },
    });
    if (!meta) {
      throw new NotFoundException('寻源任务不存在 / Phiếu tìm nguồn không tồn tại.');
    }
    this.assertTeamAllowed(ctx, meta.teamCode);

    if (!isLeadOrAdmin && meta.acceptedByCnUserId !== actor.sub) {
      throw new ConflictException({
        code: 'CN_TASK_NOT_ACCEPTED_BY_ACTOR',
        message:
          '请先点击“接单处理”锁定任务后再编辑 / Vui lòng bấm Nhận việc (接单处理) trước khi cập nhật.',
      });
    }

    const update = (tx: Prisma.TransactionClient) =>
      tx.cnSourcingTask
        .updateMany({
          where: {
            id: taskId,
            updatedAt: meta.updatedAt,
            completedAt: null,
            acceptedByCnUserId: meta.acceptedByCnUserId,
            teamCode: meta.teamCode,
            request: { deletedAt: null, status: { in: ['OPEN', 'QUOTED'] } },
          },
          data: {
            updatedAt: editVersion(meta.updatedAt, input.expectedVersion),
            ...(input.sourcingChannelsUsed !== undefined
              ? {
                  sourcingChannelsUsed: normalizeCnSourcingChannels(
                    input.sourcingChannelsUsed,
                  ) as unknown as Prisma.InputJsonValue,
                }
              : {}),
            ...(!input.draft && input.cnResultNotes !== undefined
              ? { cnResultNotes: input.cnResultNotes }
              : {}),
          },
        })
        .catch(mapWriteConflict);
    const draft = input.draft;
    if (draft) {
      const rights = await warehouseRights(this.prisma, actor);
      await this.prisma
        .$transaction(async (tx) => {
          if (!(await update(tx)).count) staleWrite();
          if (!rights.contacts || !rights.costs) {
            const previous = await tx.cnOptionDraft.findUnique({
              where: { taskId_userId: { taskId, userId: actor.sub } },
            });
            if (
              protectedDraft(draft, rights) ||
              (previous && protectedDraft(savedDraft.parse(previous.payload).draft, rights))
            )
              throw new ForbiddenException(
                'Không đủ quyền lưu thông tin kho. / 没有权限保存资料。',
              );
          }
          if (
            (await tx.sourcingFlowOption.count({ where: { requestId: meta.requestId } })) +
              draft.cards.length >
            10
          )
            throw new ConflictException('Tối đa 10 phương án trên phiếu. / 每单最多十个方案。');
          await storeDraft(
            tx,
            taskId,
            actor.sub,
            {
              draft,
              channels: normalizeCnSourcingChannels(input.sourcingChannelsUsed),
              notes: input.cnResultNotes ?? null,
            },
            reQuoteFor(meta)?.supplierIds,
          );
        })
        .catch(mapWriteConflict);
    } else if (!(await update(this.prisma)).count) staleWrite();

    return this.getTaskDetail(actor, taskId, now);
  }

  /**
   * "Gửi kết quả về Việt Nam / 提交寻源结果" — saves 1..N supplier profiles (deduplicating
   * against `WarehouseSupplier` by selected ID or Unified Social Credit Code)
   * and appends time-series `WarehouseQuoteHistory` CNY quotes, then transitions the
   * sheet to `CN_QUOTED` and notifies the Vietnam Intake officer.
   */
  async submitResultsToVn(
    actor: AccessPayload,
    taskId: string,
    input: CnSubmitResultsInput,
    now = new Date(),
  ) {
    const ctx = await this.requireCnActorContext(actor);
    const isLeadOrAdmin = actor.role === 'admin' || ctx.isCnLead;

    const taskMeta = await this.prisma.cnSourcingTask.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        intakeSheetId: true,
        requestId: true,
        teamCode: true,
        acceptedByCnUserId: true,
        updatedAt: true,
        acceptedAt: true,
        dispatchedByVnUserId: true,
        taskKind: true,
        flowRevisions: appliedRevision,
        reQuoteContext: true,
        intakeSheet: {
          select: {
            id: true,
            status: true,
            claimedByVnUserId: true,
            normalizedProductNameVi: true,
            normalizedProductNameZh: true,
            confirmedCategoryId: true,
            confirmedCategory: { select: { name: true } },
            normalizedSpecs: true,
            normalizedUnit: true,
            request: {
              select: {
                requestNo: true,
                quantityUnit: true,
              },
            },
          },
        },
      },
    });

    if (!taskMeta) {
      throw new NotFoundException('寻源任务不存在 / Phiếu tìm nguồn không tồn tại.');
    }

    this.assertTeamAllowed(ctx, taskMeta.teamCode);

    if (!isLeadOrAdmin && taskMeta.acceptedByCnUserId !== actor.sub) {
      throw new ConflictException({
        code: 'CN_TASK_ACCEPTED_BY_OTHER',
        message:
          '该任务正由其他组员负责处理 / Phiếu này đang do thành viên khác trong đội phụ trách.',
      });
    }

    const actorRole = this.actorTransitionRole(ctx);
    const currentIntakeStatus = taskMeta.intakeSheet.status;
    if (currentIntakeStatus === 'SENT_TO_CN') {
      const step1 = sourcingIntakeTransition('SENT_TO_CN', 'CN_ACCEPTED', { role: actorRole });
      const step2 = sourcingIntakeTransition('CN_ACCEPTED', 'CN_QUOTED', { role: actorRole });
      if (!step1.ok || !step2.ok) {
        throw new UnprocessableEntityException({
          code: 'INVALID_CN_SUBMIT_STATE',
          message: '无法从当前状态提交寻源结果。',
        });
      }
    } else if (currentIntakeStatus === 'CN_ACCEPTED') {
      const check = sourcingIntakeTransition('CN_ACCEPTED', 'CN_QUOTED', { role: actorRole });
      if (!check.ok) {
        throw new UnprocessableEntityException({ code: check.code, message: check.message });
      }
    } else if (
      currentIntakeStatus !== 'CN_QUOTED' &&
      currentIntakeStatus !== 'PROPOSALS_PUBLISHED'
    ) {
      throw new UnprocessableEntityException({
        code: 'INVALID_CN_SUBMIT_STATE',
        message: `当前状态 (${currentIntakeStatus}) 不允许提交寻源报价。`,
      });
    }

    const nextVersion = editVersion(taskMeta.updatedAt, input.expectedVersion);
    const remaining = input.remainingDraft;
    const reQuote = reQuoteFor(taskMeta);
    if (
      reQuote &&
      input.options.some(
        (opt) =>
          !opt.existingWarehouseSupplierId ||
          !reQuote.supplierIds.includes(opt.existingWarehouseSupplierId),
      )
    )
      throw new UnprocessableEntityException({
        code: 'REQUOTE_SUPPLIER_MISMATCH',
        message: 'Chỉ gửi báo giá của NCC được chọn để hỏi lại. / 请仅提交指定供应商的报价。',
      });
    const required = reviewRevisionId(taskMeta.flowRevisions?.[0]);
    if (input.options.some((opt) => opt.revisionReview?.revisionId !== required))
      throw new ConflictException({
        code: 'CN_REVIEW_REQUIRED',
        message: 'Cần rà lại B và D theo bản mới nhất. 请按最新版本复核 B 和 D。',
      });
    Object.assign(taskMeta.intakeSheet, appliedFields(taskMeta.flowRevisions?.[0]?.fields));
    const productNameVi =
      taskMeta.intakeSheet.normalizedProductNameVi ??
      taskMeta.intakeSheet.normalizedProductNameZh ??
      taskMeta.intakeSheet.request.requestNo;
    const productNameZh = taskMeta.intakeSheet.normalizedProductNameZh;
    const defaultUnit =
      taskMeta.intakeSheet.normalizedUnit ?? taskMeta.intakeSheet.request.quantityUnit ?? 'pcs';

    const changes = new Map<string, string>();
    const vnRecipientId = taskMeta.intakeSheet.claimedByVnUserId;
    const deliver = await this.prisma
      .$transaction(async (tx) => {
        const members = [];
        // The claim rolls back with the quotes if any supplier or file is invalid.
        const claimed = await tx.cnSourcingTask.updateMany({
          where: {
            id: taskId,
            completedAt: null,
            updatedAt: taskMeta.updatedAt,
            request: { deletedAt: null, status: { in: ['OPEN', 'QUOTED'] } },
            acceptedByCnUserId: taskMeta.acceptedByCnUserId,
            teamCode: taskMeta.teamCode,
          },
          data: { updatedAt: nextVersion, completedAt: remaining ? null : now },
        });
        if (!claimed.count)
          throw new ConflictException({
            code: 'CN_SUBMISSION_CONFLICT',
            message: 'Phiếu đã được gửi hoặc thay đổi người phụ trách.',
          });
        const prior = await tx.warehouseQuoteHistory.findMany({
          where: { cnTaskId: taskId, ...currentQuote },
          select: { warehouseSupplierId: true, supplierModel: true },
        });
        if (currentIntakeStatus === 'PROPOSALS_PUBLISHED' && !prior.length) staleWrite();
        if (prior.length + input.options.length + (remaining?.cards.length ?? 0) > 10)
          throw new ConflictException('Tối đa 10 phương án trên phiếu. / 每单最多十个方案。');
        await checkQuoteFiles(tx, actor.sub, input.options);

        await checkCompanyFiles(tx, actor.sub, input.options);
        await checkProductFiles(tx, actor.sub, input.options);
        const requested = parseNormalizedSpecs(taskMeta.intakeSheet.normalizedSpecs);
        for (const option of input.options) {
          const offer = option.product;
          if (
            !offer ||
            !offer.confirmed ||
            !knownCnValue(offer.title) ||
            !offer.files.some((f) => f.group === 'photo')
          )
            throw new UnprocessableEntityException(
              'Thiếu tên, ảnh sản phẩm hoặc xác nhận NCC. / 缺少产品名称、实拍图或供应商确认。',
            );
          const check = cnProductComparison(requested, offer.values);
          if (
            !check.complete ||
            (requested.length === 0) !== (option.specMatchStatus === 'NEEDS_REVIEW') ||
            (requested.length === 0 && !knownCnValue(offer.details ?? '')) ||
            check.exact !== (option.specMatchStatus === 'EXACT_MATCH') ||
            (requested.length > 0 &&
              !check.exact &&
              [option.specDiffNotes ?? '', offer.alternative].some(
                (v) => v.trim().length < 2 || !knownCnValue(v),
              ))
          )
            throw new UnprocessableEntityException(
              'Kiểm tra thông số, giải thích và phương án thay thế. / 请核对参数、差异说明及替代方案。',
            );
        }

        const evidence = [
          ...new Set([
            ...input.options
              .flatMap((o) => [o.businessLicenseFileId, o.businessCardFileId])
              .filter((id): id is string => !!id),
          ]),
        ];
        if (evidence.length) {
          const count = await tx.fileObject.count({
            where: {
              id: { in: evidence },
              isPublic: false,
              ownerType: 'user',
              sizeBytes: { gt: 0, lte: 150 * 1024 * 1024 },
              ownerId: actor.sub,
              purpose: 'general',
              status: 'READY',
              scanStatus: 'CLEAN',
              declaredMime: { in: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] },
            },
          });
          if (count !== evidence.length)
            throw new UnprocessableEntityException('Tệp đính kèm không hợp lệ.');
        }

        // 1. Upsert/find canonical WarehouseProductSpec for this normalized product
        let productSpec = await tx.warehouseProductSpec.findFirst({
          where: {
            ...(reQuote ? { id: reQuote.productId } : {}),
            categoryId: taskMeta.intakeSheet.confirmedCategoryId,
            canonicalSpecs: {
              equals: (taskMeta.intakeSheet.normalizedSpecs ?? []) as Prisma.InputJsonValue,
            },
            defaultUnit,
            OR: [{ nameVi: productNameVi }, ...(productNameZh ? [{ nameZh: productNameZh }] : [])],
          },
          select: { id: true, imageFileIds: true },
        });

        if (!productSpec && reQuote) {
          throw new ConflictException('Thông số sản phẩm đã thay đổi. / 产品规格已变更。');
        }
        if (!productSpec) {
          productSpec = await tx.warehouseProductSpec.create({
            data: {
              categoryId: taskMeta.intakeSheet.confirmedCategoryId,
              nameVi: productNameVi,
              nameZh: productNameZh,
              canonicalSpecs: (taskMeta.intakeSheet.normalizedSpecs ?? []) as Prisma.InputJsonValue,

              defaultUnit,
              searchKeywords: [productNameVi, productNameZh].filter(Boolean).join(' '),
            },
            select: { id: true, imageFileIds: true },
          });
        }

        // 2. Upsert/deduplicate WarehouseSupplier & append WarehouseQuoteHistory for each option (1..N)
        const resolved: {
          id: string;
          name: string;
          code: string;
          model: string;
          first: string | null;
          account: string;
        }[] = [];
        for (const opt of input.options) {
          let supplierId: string;
          let first: string | null = opt.sourceChannel,
            account = 'external',
            name = opt.legalNameZh ?? '',
            code = opt.unifiedSocialCreditCode ?? '';
          const model = normalizeCnCode(opt.model ?? '');
          // Omitted details must not erase a previously collected factory profile.
          const profile = {
            legalNameEn: opt.legalNameEn || undefined,
            companyType: opt.companyType,
            companyAddress: opt.companyAddress,
            mainProducts: opt.mainProducts,
            displayNameVi: opt.displayNameVi || undefined,
            province: opt.province || undefined,
            city: opt.city || undefined,
            industrialCluster: opt.industrialCluster || undefined,
            establishedYear: opt.establishedYear,
            factoryScale: opt.factoryScale || undefined,
            certificationsSummary: opt.certificationsSummary || undefined,
            source1688Url: opt.source1688Url || undefined,
            websiteUrl: opt.websiteUrl || undefined,
            contactName: opt.contactName || undefined,
            contactPhone: opt.contactPhone || undefined,
            contactWechat: opt.contactWechat || undefined,
            businessLicenseFileId:
              opt.companyFiles?.find((f) => f.group === 'license')?.id ??
              opt.businessLicenseFileId ??
              undefined,
            businessCardFileId:
              opt.companyFiles?.find((f) => f.group === 'card')?.id ??
              opt.businessCardFileId ??
              undefined,
          };
          const enrichSupplier = async (supplier: {
            id: string;
            identityReviewRequired: boolean;
            legalVerificationStatus: string;
          }) => {
            // An incoming quote cannot clear an identity review or a legal flag.
            const verify =
              opt.legalVerificationConfirmed &&
              !supplier.identityReviewRequired &&
              supplier.legalVerificationStatus === 'PENDING';
            await tx.warehouseSupplier.update({
              where: { id: supplier.id },
              data: {
                ...profile,
                ...(verify
                  ? {
                      legalVerificationStatus: 'VERIFIED',
                      legalVerifiedById: actor.sub,
                      legalVerifiedAt: now,
                    }
                  : {}),
              },
            });
          };
          const creditCode = opt.unifiedSocialCreditCode?.trim().toUpperCase() || null;

          if (opt.existingWarehouseSupplierId) {
            const existingSup = await tx.warehouseSupplier.findUnique({
              where: { id: opt.existingWarehouseSupplierId },
              select: supplierSelect,
            });
            if (!existingSup) {
              throw new NotFoundException(
                `数据仓供应商 (${opt.existingWarehouseSupplierId}) 不存在。`,
              );
            }
            if (
              opt.linkedOption !== undefined ||
              (opt.legalNameZh !== undefined &&
                normalizeCnCode(opt.legalNameZh) !== normalizeCnCode(existingSup.legalNameZh))
            )
              identityConflict();
            const membership = cnSupplierView(existingSup);
            first = existingSup.firstSourceChannel ?? null;
            account = membership.account;
            name = existingSup.legalNameZh;
            code = normalizeCnCode(existingSup.unifiedSocialCreditCode ?? '');
            if (opt.sourceChannel === 'INTERNAL_DB' && !membership.canUseInternal)
              throw new UnprocessableEntityException({
                code: 'CN_SUPPLIER_LINK_REQUIRED',
                message:
                  '渠道 1 需要有效的 TTH 供应商账号。/ Nguồn 1 yêu cầu liên kết NCC TTH còn hiệu lực.',
              });
            if (opt.sourceChannel === 'DIRECT_RECONTACT' && membership.account !== 'external')
              throw new UnprocessableEntityException({
                code: 'CN_RECONTACT_EXTERNAL_ONLY',
                message:
                  '直接回访仅限未入驻的供应商。/ Chỉ liên hệ lại trực tiếp NCC ngoài hệ thống đã lưu.',
              });
            supplierId = existingSup.id;
            changes.set(supplierId, 'updated');
            if (
              creditCode &&
              normalizeCnCode(existingSup.unifiedSocialCreditCode ?? '') !== creditCode
            )
              throw new ConflictException(
                'Mã doanh nghiệp không khớp hồ sơ đã chọn. Vui lòng đối chiếu pháp nhân.',
              );

            if (
              !companyRequired.safeParse({
                ...existingSup,
                ...Object.fromEntries(Object.entries(profile).filter(([, v]) => v !== undefined)),
                legalNameZh: existingSup.legalNameZh,
              }).success
            )
              throw new UnprocessableEntityException(
                'Hãy hoàn tất hồ sơ doanh nghiệp. / 请补全企业资料。',
              );
            await enrichSupplier(existingSup);
          } else {
            if (opt.sourceChannel === 'INTERNAL_DB' || opt.sourceChannel === 'DIRECT_RECONTACT')
              throw new UnprocessableEntityException(
                '请选择已保存的供应商。/ Hãy chọn NCC đã lưu.',
              );
            const legalNameZh = (opt.legalNameZh ?? '').trim();
            const source1688Url = opt.source1688Url?.trim() || null;

            if (opt.linkedOption !== undefined) {
              const parent = resolved[opt.linkedOption];
              if (
                !parent ||
                input.options[opt.linkedOption].existingWarehouseSupplierId ||
                input.options[opt.linkedOption].linkedOption !== undefined ||
                !code ||
                parent.code !== code ||
                normalizeCnCode(parent.name) !== normalizeCnCode(name)
              )
                identityConflict();
              supplierId = parent.id;
              first = parent.first;
              account = parent.account;
            } else {
              const matches = await identityMatches(tx, legalNameZh, code);
              if (
                matches.some(
                  (row) => normalizeCnCode(row.unifiedSocialCreditCode ?? '') === code,
                ) ||
                resolved.some((row) => row.code === code)
              )
                identityConflict();
              const possibleMatch =
                matches.length > 0 ||
                (source1688Url &&
                  (await tx.warehouseSupplier.findFirst({
                    where: { source1688Url },
                    select: { id: true },
                  })));
              const verified = opt.legalVerificationConfirmed && !possibleMatch;
              const createdSup = await tx.warehouseSupplier.create({
                data: {
                  legalNameZh,
                  firstSourceChannel: opt.sourceChannel,
                  identityReviewRequired: !!possibleMatch,
                  unifiedSocialCreditCode: creditCode,
                  ...profile,
                  legalVerificationStatus: verified ? 'VERIFIED' : 'PENDING',
                  legalVerifiedById: verified ? actor.sub : null,
                  legalVerifiedAt: verified ? now : null,
                },
                select: { id: true },
              });
              supplierId = createdSup.id;
              changes.set(supplierId, 'created');
            }
          }

          if (
            prior.some(
              (r) =>
                r.warehouseSupplierId === supplierId &&
                (!model || !r.supplierModel || normalizeCnCode(r.supplierModel) === model),
            ) ||
            resolved.some((r) => r.id === supplierId && (!model || !r.model || r.model === model))
          )
            identityConflict();
          resolved.push({ id: supplierId, name, code, model, first, account });
          const saved = await tx.warehouseQuoteHistory.create({
            include: { warehouseSupplier: { select: comparisonSupplier } },
            data: {
              offeredProduct: { ...opt.product!, requested: requested.map((r) => ({ ...r })) },
              supplierModel: opt.model || null,
              discoverySnapshot: {
                firstSourceChannel: first,
                account,
                searched: normalizeCnSourcingChannels(input.sourcingChannelsUsed),
              },
              companyFiles: opt.companyFiles?.length ? opt.companyFiles : undefined,
              warehouseSupplierId: supplierId,
              warehouseProductId: productSpec.id,
              rfqId: taskMeta.requestId,
              cnTaskId: taskId,
              quotedByUserId: actor.sub,
              quotedAt: now,
              quantity: opt.quantity,
              unit: opt.unit,
              unitPriceCny: new Prisma.Decimal(opt.unitPriceCny),
              currency: 'CNY',
              validUntil: opt.validUntil ? new Date(opt.validUntil + 'T00:00:00.000Z') : null,
              tieredPrices:
                opt.tieredPrices && opt.tieredPrices.length > 0
                  ? (opt.tieredPrices as unknown as Prisma.InputJsonValue)
                  : undefined,
              moq: opt.moq,
              incoterms: opt.incoterms,
              taxIncluded: opt.taxIncluded,
              leadTimeDays: opt.leadTimeDays,
              deliveryPlace: opt.deliveryPlace,
              preliminaryPayment: opt.preliminaryPayment,
              fulfillment: opt.fulfillment,
              manualReview: opt.manualReview,
              warrantyTerms: opt.warrantyTerms ?? null,
              specMatchStatus: opt.specMatchStatus,
              specDiffNotes: opt.specDiffNotes ?? null,
              quoteAttachmentFileIds:
                opt.quoteAttachmentFileIds.length > 0
                  ? (opt.quoteAttachmentFileIds as unknown as Prisma.InputJsonValue)
                  : undefined,
              sourceChannel: opt.sourceChannel,
              sourceNote: opt.sourceNote || null,
            },
          });
          members.push({
            taskId,
            quoteId: saved.id,
            fileIds: opt.quoteAttachmentFileIds,
            fields: {
              ...opt,
              companySnapshot: saved.warehouseSupplier,
              productNameVi,
              categoryVi: taskMeta.intakeSheet.confirmedCategory?.name ?? null,
              handoffNotes: input.cnResultNotes ?? null,
            },
          });
        }

        if (remaining) {
          const rights = await warehouseRights(tx, actor);
          const previous = await tx.cnOptionDraft.findUnique({
            where: { taskId_userId: { taskId, userId: actor.sub } },
          });
          if (
            protectedDraft(remaining, rights) ||
            (previous && protectedDraft(savedDraft.parse(previous.payload).draft, rights))
          )
            throw new ForbiddenException();
          // A sibling model can remain in the draft when its factory is first saved.
          const cards = remaining.cards.map((card) => {
            const match = resolved.find(
              (r) =>
                r.code &&
                r.code === normalizeCnCode(card.unifiedSocialCreditCode) &&
                normalizeCnCode(r.name) === normalizeCnCode(card.legalNameZh),
            );
            if (!match || card.supplierId) return card;
            return {
              ...card,
              linkedUid: undefined,
              mode: 'EXISTING' as const,
              supplierId: match.id,
            };
          });
          await storeDraft(
            tx,
            taskId,
            actor.sub,
            {
              draft: { ...remaining, cards },
              channels: input.sourcingChannelsUsed,
              notes: input.cnResultNotes ?? null,
            },
            reQuote?.supplierIds,
          );
        }
        // A partial handoff leaves the task editable. Only confirmed members enter VN history.
        await tx.cnSourcingTask.update({
          where: { id: taskId },
          data: {
            acceptedByCnUserId: taskMeta.acceptedByCnUserId ?? actor.sub,
            acceptedAt: taskMeta.acceptedAt ?? now,
            sourcingChannelsUsed: normalizeCnSourcingChannels(
              input.sourcingChannelsUsed,
            ) as unknown as Prisma.InputJsonValue,
            cnResultNotes: input.cnResultNotes ?? null,
          },
        });

        const advanced = await tx.sourcingIntakeSheet.updateMany({
          where: {
            id: taskMeta.intakeSheetId,
            claimedByVnUserId: vnRecipientId,
            status: currentIntakeStatus,
          },
          data:
            currentIntakeStatus === 'PROPOSALS_PUBLISHED'
              ? { updatedAt: now }
              : { status: 'CN_QUOTED' },
        });
        if (!advanced.count) throw new ConflictException('Trạng thái phiếu đã thay đổi.');
        await recordBatch(
          tx,
          taskMeta.requestId,
          actor.sub,
          'VN',
          members,
          remaining?.cards.length,
        );
        return vnRecipientId
          ? this.notifications.stage(tx, 'sourcing.cn_results_submitted', vnRecipientId, {
              requestId: taskMeta.requestId,
              requestNo: taskMeta.intakeSheet.request.requestNo,
              teamCode: taskMeta.teamCode,
              optionCount: input.options.length,
            })
          : null;
      })
      .catch(mapWriteConflict);

    for (const [entityId, kind] of changes)
      await this.audit.log({
        actorId: actor.sub,
        actorRole: actor.role,
        action: 'sourcing.warehouse.supplier.' + kind,
        entityType: 'WarehouseSupplier',
        entityId,
        after: { taskId },
      });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'cn_sourcing.results_submitted',
      entityType: 'CnSourcingTask',
      entityId: taskId,
      after: {
        teamCode: taskMeta.teamCode,
        optionCount: input.options.length,
        channels: input.sourcingChannelsUsed,
        completedAt: remaining ? null : now.toISOString(),
        remaining: remaining?.cards.length ?? 0,
      },
    });

    if (deliver) await deliver();
    if (
      vnRecipientId &&
      (await mayDeliver(this.prisma, vnRecipientId, 'sourcing.cn_results_submitted', {
        requestId: taskMeta.requestId,
      }))
    )
      this.realtime.toUser(vnRecipientId, 'sourcing.cn_quoted', {
        taskId,
        requestId: taskMeta.requestId,
        teamCode: taskMeta.teamCode,
        optionCount: input.options.length,
      });
    return this.getTaskDetail(actor, taskId, now);
  }
}
