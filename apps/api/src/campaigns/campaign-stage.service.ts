import {
  CAMPAIGN_STAGE_ACTOR_ROLES,
  CAMPAIGN_STAGE_ACTORS,
  CAMPAIGN_STAGE_LABELS,
  CAMPAIGN_STAGE_ORDER,
  type CampaignStageActorRole,
  type CampaignStageCode,
  campaignStageProgress,
  campaignStageRequirements,
  campaignStageTransition,
  canCancelCampaign,
  type GoodsLotSplit,
  nextCampaignStage,
} from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CampaignGoodsService } from './campaign-goods.service';
import type { AdvanceCampaignInput, CancelCampaignInput } from './campaigns.dto';
import { ParticipationsService } from './participations.service';

// P4.34 — the single door for campaign stage moves. Registration is left to the
// close API (P4.33) because that step owns the threshold check and the refunds,
// so advance() can only walk CLOSING -> ... -> DISTRIBUTION one step at a time.
const CAMPAIGN_NOT_FOUND = 'Lô hàng không tồn tại hoặc chưa được công bố.';
const OPEN_STATUSES = ['ACTIVE', 'CLOSED'];

interface Gate {
  id: string;
  name: string;
  stage: CampaignStageCode;
  status: string;
  deadline: Date | null;
  capacity: number;
}

@Injectable()
export class CampaignStageService {
  private readonly logger = new Logger(CampaignStageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly participations: ParticipationsService,
    private readonly goods: CampaignGoodsService,
    private readonly conservation: ConservationService,
  ) {}

  // ------------------------------------------------------- POST /admin advance

  async advance(actor: AccessPayload, campaignId: string, input: AdvanceCampaignInput) {
    const campaign = await this.loadGate(campaignId);
    // A cancelled or still-open-for-registration lot cannot walk forward.
    if (!OPEN_STATUSES.includes(campaign.status)) {
      throw this.conflict(
        'CAMPAIGN_NOT_OPEN',
        `Lô đang ở trạng thái ${campaign.status}, không tiến được bước tiếp theo.`,
      );
    }
    const role = this.machineRole(actor);
    const to = input.to as CampaignStageCode;
    const fileIds = input.reportFileIds ?? [];
    const snapshot = {
      hasReport: Boolean(input.note) || fileIds.length > 0,
      qcPassed:
        campaign.stage === 'QC' && to === 'SHIPPING' ? await this.hasPassedQc(campaignId) : true,
      goodsReceived: to === 'DISTRIBUTION' ? await this.goods.hasInbound(campaignId) : true,
    };
    this.assertMove(campaign.stage, to, role, snapshot);

    const moved = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, campaignId);
      const fresh = await tx.campaign.findUnique({
        where: { id: campaignId },
        select: { stage: true, status: true },
      });
      if (!fresh || fresh.stage !== campaign.stage || fresh.status !== campaign.status) {
        throw this.conflict('CAMPAIGN_CHANGED', 'Giai đoạn lô vừa thay đổi, vui lòng tải lại.');
      }
      this.assertMove(fresh.stage as CampaignStageCode, to, role, snapshot);

      const label = CAMPAIGN_STAGE_LABELS[to];
      const log = await tx.campaignStageLog.create({
        data: {
          campaignId,
          stage: to,
          actorId: actor.sub,
          note: `Tiến sang ${label}${input.note ? `. ${input.note}` : ''}`.slice(0, 500),
        },
      });
      await tx.campaign.update({ where: { id: campaignId }, data: { stage: to } });
      const reports = await this.attachFiles(tx, actor.sub, log.id, fileIds);
      const split =
        to === 'DISTRIBUTION' ? await this.goods.distribute(tx, campaignId, actor.sub) : null;
      return { logId: log.id, reports, split };
    });

    await this.notifyParticipants(campaignId, 'campaign.stage_advanced', {
      campaignName: campaign.name,
      fromStage: campaign.stage,
      fromLabel: CAMPAIGN_STAGE_LABELS[campaign.stage],
      toStage: to,
      toLabel: CAMPAIGN_STAGE_LABELS[to],
      note: input.note ?? null,
      reports: moved.reports.length,
    });
    this.logger.log({ campaignId, actor: actor.sub, to }, 'campaign stage advanced');
    return {
      campaignId,
      fromStage: campaign.stage,
      stage: to,
      stageLabel: CAMPAIGN_STAGE_LABELS[to],
      progress: campaignStageProgress(to),
      stageLogId: moved.logId,
      reportFileIds: fileIds,
      split: moved.split ? this.splitView(moved.split.split) : null,
    };
  }

  // --------------------------------------------------- POST /admin campaigns cancel

  // Any-stage cancel (the `* -> cancelled` branch). Money goes back, so this
  // stays with finance admins and needs an idempotency key.
  async cancel(actor: AccessPayload, campaignId: string, input: CancelCampaignInput) {
    const campaign = await this.loadGate(campaignId);
    if (campaign.status === 'CANCELLED') {
      throw this.conflict('CAMPAIGN_ALREADY_CANCELLED', 'Lô đã bị hủy trước đó.');
    }
    if (!OPEN_STATUSES.includes(campaign.status)) {
      throw this.conflict(
        'CAMPAIGN_NOT_CANCELLABLE',
        `Chỉ lô đang mở hoặc đã chốt mới hủy được (trạng thái: ${campaign.status}).`,
      );
    }
    if (!canCancelCampaign(campaign.stage)) {
      throw this.conflict(
        'GOODS_ALREADY_DISTRIBUTED',
        'Lô đã phân phối xong, hãy dùng quy trình hoàn trả thay vì hủy lô.',
      );
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, campaignId);
      const fresh = await tx.campaign.findUnique({
        where: { id: campaignId },
        select: { status: true, stage: true },
      });
      if (!fresh || fresh.status !== campaign.status || fresh.stage !== campaign.stage) {
        throw this.conflict('CAMPAIGN_CHANGED', 'Lô vừa thay đổi trạng thái, vui lòng tải lại.');
      }
      await tx.campaign.update({
        where: { id: campaignId },
        data: { status: 'CANCELLED' },
        select: { id: true },
      });
      await tx.campaignStageLog.create({
        data: {
          campaignId,
          stage: campaign.stage,
          actorId: actor.sub,
          note: `Hủy lô ở giai đoạn ${CAMPAIGN_STAGE_LABELS[campaign.stage]}. Lý do: ${input.reason}${
            input.note ? `. ${input.note}` : ''
          }`.slice(0, 500),
        },
      });
      const released = await this.participations.releaseAllForCampaign(tx, campaignId, {
        actorId: actor.sub,
        reason: input.reason,
        note: 'Hủy lô theo quyết định của quản trị.',
      });
      return released;
    });

    const ledgerTransactions =
      cancelled.refundedSlotIds.length === 0
        ? []
        : await this.prisma.ledgerTransaction.findMany({
            where: {
              refType: 'participation_refund',
              refId: { in: cancelled.refundedSlotIds },
            },
            select: { id: true },
          });
    for (const refund of cancelled.refunds) {
      await this.notifications.emit('participation.cancelled', refund.userId, {
        campaignName: campaign.name,
        refunded: refund.amount,
        reason: input.reason,
      });
    }
    await this.notifyParticipants(campaignId, 'campaign.cancelled', {
      campaignName: campaign.name,
      reason: input.reason,
      refunded: cancelled.refundedAmount,
    });
    await this.conservation.runAfter('campaign.cancel');
    this.logger.warn(
      { campaignId, actor: actor.sub, refunded: cancelled.refundedAmount },
      'campaign cancelled by admin',
    );
    return {
      campaignId,
      status: 'CANCELLED' as const,
      stage: campaign.stage,
      releasedSlots: cancelled.released,
      refundedSlots: cancelled.refunds.length,
      refundedAmount: cancelled.refundedAmount,
      ledgerTransactionIds: ledgerTransactions.map((row) => row.id),
    };
  }

  // ------------------------------------------------------------- GET timeline

  async timeline(campaignId: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, deletedAt: null, status: { in: ['ACTIVE', 'CLOSED', 'CANCELLED'] } },
      select: {
        id: true,
        name: true,
        stage: true,
        status: true,
        deadline: true,
        capacity: true,
        currency: true,
      },
    });
    if (!campaign) throw new NotFoundException(CAMPAIGN_NOT_FOUND);
    const stage = campaign.stage as CampaignStageCode;
    const cancelled = campaign.status === 'CANCELLED';
    const [logs, files] = await Promise.all([
      this.prisma.campaignStageLog.findMany({
        where: { campaignId },
        orderBy: { occurredAt: 'asc' },
        select: { id: true, stage: true, note: true, occurredAt: true },
      }),
      this.prisma.campaignStageFile.findMany({
        where: { stageLog: { campaignId } },
        select: {
          stageLogId: true,
          fileObjectId: true,
          kind: true,
          fileObject: { select: { declaredMime: true, detectedMime: true, sizeBytes: true } },
        },
      }),
    ]);
    const current = CAMPAIGN_STAGE_ORDER.indexOf(stage);
    const steps = CAMPAIGN_STAGE_ORDER.map((code, index) => {
      const reached = logs.filter((log) => log.stage === code);
      return {
        stage: code,
        label: CAMPAIGN_STAGE_LABELS[code],
        state:
          index < current
            ? 'done'
            : index === current
              ? cancelled
                ? 'stopped'
                : 'current'
              : 'upcoming',
        reachedAt: reached.length ? reached[0].occurredAt : null,
        reports: reached.reduce(
          (sum, log) => sum + files.filter((file) => file.stageLogId === log.id).length,
          0,
        ),
      };
    });
    const next = cancelled ? null : nextCampaignStage(stage);
    return {
      campaignId,
      campaignName: campaign.name,
      status: campaign.status,
      cancelled,
      stage,
      stageLabel: CAMPAIGN_STAGE_LABELS[stage],
      progress: campaignStageProgress(stage),
      deadline: campaign.deadline,
      capacity: campaign.capacity,
      currency: campaign.currency,
      steps,
      next: next
        ? {
            to: next,
            label: CAMPAIGN_STAGE_LABELS[next],
            allowedRoles: CAMPAIGN_STAGE_ACTORS[stage]?.[next] ?? [],
            requirements: campaignStageRequirements(stage, next),
          }
        : null,
      events: logs.map((log) => ({
        id: log.id,
        stage: log.stage,
        stageLabel: CAMPAIGN_STAGE_LABELS[log.stage as CampaignStageCode] ?? String(log.stage),
        note: log.note,
        occurredAt: log.occurredAt,
        files: files
          .filter((file) => file.stageLogId === log.id)
          .map((file) => ({
            fileId: file.fileObjectId,
            kind: file.kind,
            mime: file.fileObject?.detectedMime ?? file.fileObject?.declaredMime ?? null,
            sizeBytes: file.fileObject?.sizeBytes ?? null,
          })),
      })),
    };
  }

  // ---------------------------------------------------------------- internals

  private async loadGate(campaignId: string): Promise<Gate> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, deletedAt: null },
      select: {
        id: true,
        name: true,
        stage: true,
        status: true,
        deadline: true,
        capacity: true,
      },
    });
    if (!campaign) throw new NotFoundException('Lô hàng không tồn tại.');
    if (campaign.status === 'DRAFT') {
      throw this.conflict('CAMPAIGN_NOT_PUBLISHED', 'Lô chưa được công bố.');
    }
    return campaign as Gate;
  }

  // Only the roles named in the stage table may move a lot forward.
  private machineRole(actor: AccessPayload): CampaignStageActorRole {
    if ((CAMPAIGN_STAGE_ACTOR_ROLES as readonly string[]).includes(actor.role)) {
      return actor.role as CampaignStageActorRole;
    }
    throw new ForbiddenException('Tài khoản của bạn không đổi được giai đoạn lô.');
  }

  private assertMove(
    from: CampaignStageCode,
    to: CampaignStageCode,
    role: CampaignStageActorRole,
    snapshot: { hasReport: boolean; qcPassed: boolean; goodsReceived: boolean },
  ): void {
    const result = campaignStageTransition({ stage: from, ...snapshot }, to, { role });
    if (result.ok) return;
    if (result.code === 'FORBIDDEN') throw new ForbiddenException(result.message);
    if (result.code === 'REPORT_REQUIRED') {
      throw new BadRequestException({ code: result.code, message: result.message });
    }
    throw this.conflict(result.code, result.message);
  }

  // P4.47 — the latest QC report for the campaign (directly or through one of
  // its lots) decides whether QC -> SHIPPING can run. A failed retest keeps the
  // lot blocked until a newer passing report is submitted.
  private async hasPassedQc(campaignId: string): Promise<boolean> {
    const report = await this.prisma.qcReport.findFirst({
      where: {
        OR: [{ campaignId }, { lot: { campaignId } }],
      },
      orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
      select: { passed: true },
    });
    return report?.passed === true;
  }

  // Progress media: the uploader keeps owning the file (so their own download
  // route still works); the link row makes it visible on the lot timeline.
  private async attachFiles(
    tx: Prisma.TransactionClient,
    actorId: string,
    stageLogId: string,
    fileIds: string[],
  ) {
    const created: Array<{ fileObjectId: string | null; kind: string }> = [];
    for (const fileObjectId of fileIds) {
      const file = await tx.fileObject.findUnique({
        where: { id: fileObjectId },
        select: { ownerId: true, status: true, scanStatus: true, detectedMime: true },
      });
      if (!file) throw new NotFoundException('Tệp báo cáo không tồn tại.');
      if (file.ownerId !== actorId) {
        throw new ForbiddenException('Bạn chỉ được dùng tệp do mình tải lên.');
      }
      if (file.status !== 'READY' || file.scanStatus === 'INFECTED') {
        throw this.conflict('FILE_NOT_READY', 'Tệp báo cáo chưa sẵn sàng hoặc không an toàn.');
      }
      const row = await tx.campaignStageFile.create({
        data: { stageLogId, fileObjectId, kind: this.mediaKind(file.detectedMime) },
        select: { fileObjectId: true, kind: true },
      });
      created.push(row);
    }
    return created;
  }

  private mediaKind(mime: string | null): string {
    if (!mime) return 'FILE';
    if (mime.startsWith('image/')) return 'IMAGE';
    if (mime.startsWith('video/')) return 'VIDEO';
    return 'FILE';
  }

  private splitView(split: GoodsLotSplit) {
    return {
      inboundTotal: split.inboundTotal,
      allocatedTotal: split.allocatedTotal,
      reserveTotal: split.reserveTotal,
      conservation: split.allocatedTotal + split.reserveTotal === split.inboundTotal,
      byParticipant: split.byParticipant.map((row) => ({
        participationId: row.participationId,
        total: row.total,
        quantities: row.quantities,
      })),
      products: split.products.map((row) => ({
        productId: row.productId,
        inboundQty: row.inboundQty,
        allocated: row.allocated,
        reserve: row.reserve,
      })),
    };
  }

  private async lockCampaign(tx: Prisma.TransactionClient, campaignId: string): Promise<void> {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM campaigns WHERE id = ${campaignId} AND deletedAt IS NULL FOR UPDATE
    `;
  }

  private async notifyParticipants(
    campaignId: string,
    event: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const rows = await this.prisma.participation.findMany({
      where: { campaignId },
      select: { userId: true },
    });
    for (const userId of new Set(rows.map((row) => row.userId))) {
      await this.notifications.emit(event, userId, { campaignId, ...data });
    }
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}
