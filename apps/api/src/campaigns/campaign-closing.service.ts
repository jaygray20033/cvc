import { Role } from '@cvc/shared';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type { CloseCampaignInput } from './campaigns.dto';
import { ParticipationsService } from './participations.service';

// P4.33 — lot closing. At the deadline (cron) or on an admin click the lot
// either has enough committed units to move REGISTRATION -> CLOSING ->
// PRODUCTION, or it is cancelled and every paid participant is refunded with a
// reversal ledger entry. The threshold rate is configurable because D5/D7 are
// not signed off yet.
const CAMPAIGN_NOT_CLOSABLE = 'Lô không còn ở giai đoạn đăng ký để chốt.';

interface ClosingReport {
  campaignId: string;
  campaignName: string;
  decision: 'PRODUCTION' | 'CANCELLED';
  capacity: number;
  thresholdUnits: number;
  committedUnits: number;
  paidUnits: number;
  paidAmount: number;
  releasedSlots: number;
  refundedSlots: number;
  refundedAmount: number;
  ledgerTransactionIds: string[];
}

@Injectable()
export class CampaignClosingService {
  private readonly logger = new Logger(CampaignClosingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly conservation: ConservationService,
    private readonly participations: ParticipationsService,
  ) {}

  // POST /admin/campaigns/:id/close
  async close(actor: AccessPayload, campaignId: string, input: CloseCampaignInput) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, deletedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        stage: true,
        capacity: true,
        deadline: true,
      },
    });
    if (!campaign) throw new NotFoundException('Lô hàng không tồn tại.');
    if (!['ACTIVE', 'CLOSED'].includes(campaign.status) || campaign.stage !== 'REGISTRATION') {
      throw new ConflictException({
        code: 'CAMPAIGN_NOT_CLOSABLE',
        message: `${CAMPAIGN_NOT_CLOSABLE} (trạng thái: ${campaign.status}/${campaign.stage}).`,
      });
    }

    const rate = await this.thresholdRate();
    const committed = await this.reservedUnits(campaignId);
    const thresholdUnits = Math.ceil(campaign.capacity * rate);
    const decision: 'PRODUCTION' | 'CANCELLED' =
      input.decision === 'PRODUCE'
        ? 'PRODUCTION'
        : input.decision === 'CANCEL'
          ? 'CANCELLED'
          : committed >= thresholdUnits
            ? 'PRODUCTION'
            : 'CANCELLED';

    const report =
      decision === 'PRODUCTION'
        ? await this.produce(actor, campaign, committed, thresholdUnits, rate, input.note)
        : await this.cancelLot(actor, campaign, committed, thresholdUnits, rate, input.note);

    await this.conservation.runAfter('campaign.close');
    this.logger.log({ actor: actor.sub, ...report }, 'campaign closed');
    return report;
  }

  // Cron: every published lot whose deadline passed gets the automatic close.
  async closeDueLots(now = new Date()): Promise<{ closed: string[]; skipped: number }> {
    const actor = await this.systemActor();
    if (!actor) {
      this.logger.warn('deadline sweep skipped: no admin account to attribute the close to');
      return { closed: [], skipped: 0 };
    }
    const due = await this.prisma.campaign.findMany({
      where: {
        status: { in: ['ACTIVE', 'CLOSED'] },
        stage: 'REGISTRATION',
        deletedAt: null,
        deadline: { lt: now },
      },
      select: { id: true },
      take: 50,
    });
    const closed: string[] = [];
    for (const campaign of due) {
      try {
        await this.close(actor, campaign.id, { decision: 'AUTO' });
        closed.push(campaign.id);
      } catch (error) {
        // A concurrent admin click wins the guard: nothing to retry here.
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }
    if (closed.length > 0) this.logger.log({ closed }, 'deadline campaign closing sweep');
    return { closed, skipped: due.length - closed.length };
  }

  // ------------------------------------------------------------- produce path

  private async produce(
    actor: AccessPayload,
    campaign: { id: string; name: string; capacity: number },
    committed: number,
    thresholdUnits: number,
    rate: number,
    note?: string,
  ): Promise<ClosingReport> {
    const unpaidReason = 'Lô đã chốt đợt nhưng chưa thanh toán';
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, campaign.id);
      await tx.campaign.update({ where: { id: campaign.id }, data: { stage: 'CLOSING' } });
      await tx.campaignStageLog.create({
        data: {
          campaignId: campaign.id,
          stage: 'CLOSING',
          actorId: actor.sub,
          note: `Báo cáo chốt đợt: ${committed}/${campaign.capacity} đơn vị (ngưỡng ${thresholdUnits}, ${
            rate * 100
          }%)${note ? `. Ghi chú: ${note}` : ''}.`,
        },
      });

      const unpaid = await tx.participation.findMany({
        where: {
          campaignId: campaign.id,
          status: { in: ['PENDING_SIGN', 'PENDING', 'PENDING_PAYMENT'] },
        },
        select: { id: true, userId: true },
      });
      let released = 0;
      for (const slot of unpaid) {
        const outcome = await this.participations.settleRelease(slot.id, {
          to: 'CANCELLED',
          actorId: actor.sub,
          reason: unpaidReason,
          note: 'Chốt đợt: lượt tham gia chưa thanh toán bị hủy.',
          tx,
        });
        if (outcome.released) released += 1;
      }

      // Registration is over: the line list is locked from here on (P4.29
      // already blocks edits once anyone joined, this makes it explicit).
      await tx.campaign.update({ where: { id: campaign.id }, data: { stage: 'PRODUCTION' } });
      await tx.campaignStageLog.create({
        data: {
          campaignId: campaign.id,
          stage: 'PRODUCTION',
          actorId: actor.sub,
          note: `Đủ ngưỡng ${committed}/${campaign.capacity} — chuyển sang sản xuất, khóa danh sách hàng. Nhả ${released} lượt chưa thanh toán.`,
        },
      });
      const paidRow = await tx.participation.aggregate({
        where: {
          campaignId: campaign.id,
          status: { in: ['PAID', 'ACTIVE', 'CONFIRMED', 'COMPLETED'] },
        },
        _sum: { unitsBought: true, amountPaid: true },
      });
      return {
        released,
        paidUnits: paidRow._sum.unitsBought ?? 0,
        paidAmount: this.toNumber(paidRow._sum.amountPaid),
      };
    });

    await this.notifyParticipants(campaign.id, 'campaign.production_started', {
      campaignName: campaign.name,
      committed,
      capacity: campaign.capacity,
    });
    return {
      campaignId: campaign.id,
      campaignName: campaign.name,
      decision: 'PRODUCTION',
      capacity: campaign.capacity,
      thresholdUnits,
      committedUnits: committed,
      paidUnits: result.paidUnits,
      paidAmount: result.paidAmount,
      releasedSlots: result.released,
      refundedSlots: 0,
      refundedAmount: 0,
      ledgerTransactionIds: [],
    };
  }

  // ------------------------------------------------------------ cancel path

  private async cancelLot(
    actor: AccessPayload,
    campaign: { id: string; name: string; capacity: number },
    committed: number,
    thresholdUnits: number,
    rate: number,
    note?: string,
  ): Promise<ClosingReport> {
    const refunds: Array<{ userId: string; amount: number }> = [];
    const refundedSlotIds: string[] = [];
    let refundedAmount = 0;

    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, campaign.id);
      await tx.campaign.update({ where: { id: campaign.id }, data: { stage: 'CLOSING' } });
      await tx.campaignStageLog.create({
        data: {
          campaignId: campaign.id,
          stage: 'CLOSING',
          actorId: actor.sub,
          note: `Báo cáo chốt đợt: thiếu ngưỡng ${committed}/${campaign.capacity} (cần ${thresholdUnits}, ${
            rate * 100
          }%)${note ? `. Ghi chú: ${note}` : ''} — hủy lô, hoàn tiền.`,
        },
      });

      const slots = await tx.participation.findMany({
        where: {
          campaignId: campaign.id,
          status: { notIn: ['CANCELLED', 'EXPIRED'] },
        },
        select: { id: true, userId: true, amountPaid: true },
      });
      let released = 0;
      for (const slot of slots) {
        const outcome = await this.participations.settleRelease(slot.id, {
          to: 'CANCELLED',
          actorId: actor.sub,
          reason: 'Lô hàng bị hủy vì không đạt ngưỡng chốt',
          note: 'Hủy lô: hoàn tiền và nhả hạn mức.',
          tx,
        });
        if (outcome.released) released += 1;
        if (outcome.refunded > 0) {
          refundedAmount += outcome.refunded;
          refunds.push({ userId: slot.userId, amount: outcome.refunded });
          refundedSlotIds.push(slot.id);
        }
      }

      await tx.campaign.update({
        where: { id: campaign.id },
        data: { status: 'CANCELLED' },
        select: { id: true },
      });
      const paidRow = await tx.participation.aggregate({
        where: { campaignId: campaign.id },
        _sum: { amountPaid: true },
      });
      return { released, totalPaid: this.toNumber(paidRow._sum.amountPaid) };
    });

    // Reversal transactions are keyed by participation, so the report can list
    // exactly the refunds this close created.
    const ledgerTransactions =
      refundedSlotIds.length === 0
        ? []
        : await this.prisma.ledgerTransaction.findMany({
            where: { refType: 'participation_refund', refId: { in: refundedSlotIds } },
            select: { id: true },
          });

    for (const refund of refunds) {
      await this.notifications.emit('participation.cancelled', refund.userId, {
        campaignName: campaign.name,
        refunded: refund.amount,
        reason: 'Lô hàng bị hủy vì không đạt ngưỡng chốt',
      });
    }

    await this.notifyParticipants(campaign.id, 'campaign.cancelled_refunded', {
      campaignName: campaign.name,
      refunded: refundedAmount,
    });
    this.logger.warn(
      { campaignId: campaign.id, released: result.released, refundedAmount },
      'campaign cancelled and refunded',
    );
    return {
      campaignId: campaign.id,
      campaignName: campaign.name,
      decision: 'CANCELLED',
      capacity: campaign.capacity,
      thresholdUnits,
      committedUnits: committed,
      paidUnits: 0,
      paidAmount: result.totalPaid,
      releasedSlots: result.released,
      refundedSlots: refunds.length,
      refundedAmount,
      ledgerTransactionIds: ledgerTransactions.map((row) => row.id),
    };
  }

  // ---------------------------------------------------------------- internals

  private async thresholdRate(): Promise<number> {
    const rate = await this.settings.get<number>('campaigns.closeThresholdRate');
    return typeof rate === 'number' && rate >= 0 && rate <= 1 ? rate : 0.6;
  }

  // Same reserved rule as the capacity trigger (P4.32).
  private async reservedUnits(campaignId: string): Promise<number> {
    const sum = await this.prisma.participation.aggregate({
      where: { campaignId, status: { notIn: ['CANCELLED', 'EXPIRED'] } },
      _sum: { unitsBought: true },
    });
    return sum._sum.unitsBought ?? 0;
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

  // Cron runs without a request user, and both campaign_stage_logs.actorId and
  // ledger_transactions.createdById are real user FKs, so the sweep borrows the
  // oldest admin account. null means nothing can be attributed yet.
  private async systemActor(): Promise<AccessPayload | null> {
    const row = await this.prisma.userRole.findFirst({
      where: { role: { in: ['admin_super', 'admin_finance', 'admin'] } },
      select: { userId: true, user: { select: { email: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (!row) return null;
    return { sub: row.userId, email: row.user.email, sid: 'cron', role: Role.Admin };
  }

  private toNumber(value: Prisma.Decimal | number | null | undefined): number {
    if (value === null || value === undefined) return 0;
    return value instanceof Prisma.Decimal ? value.toNumber() : value;
  }
}
