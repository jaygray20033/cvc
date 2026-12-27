import { randomBytes } from 'node:crypto';

import {
  CampaignEconomicsError,
  RETURN_STATE_LABELS,
  RETURN_TRANSITIONS,
  type ReturnActorRole,
  type ReturnMoney,
  returnMoney,
  returnProgress,
  type ReturnSnapshot,
  type ReturnStateCode,
  returnTransition,
  Role,
} from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ReturnRequestStatus } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ConservationService } from '../common/ledger/conservation.service';
import { type LedgerLine, LedgerService } from '../common/ledger/ledger.service';
import { holderNameMatches } from '../common/utils/validators';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CampaignGoodsService } from './campaign-goods.service';
import type {
  ApproveReturnInput,
  CancelReturnInput,
  CompleteReturnInput,
  CreateReturnInput,
  InspectReturnInput,
  ListReturnsQueryInput,
  RejectReturnInput,
} from './campaign-returns.dto';

// P4.36 — the 45-day + 3% return program (D5). A participant hands goods back
// once the window opens, staff inspect and approve, the money leaves the bank by
// hand (payout + proof image, P5.13) and the stock comes home to CVC.
// Both the 45 days and the 3% are read from the Campaign row, never from here.
const DAY_MS = 86_400_000;
// A request in one of these states still reserves the units it lists.
const LIVE_STATUSES: ReturnRequestStatus[] = [
  'ELIGIBLE',
  'REQUESTED',
  'INSPECTING',
  'APPROVED',
  'REFUNDED',
];
// A system suggestion (ELIGIBLE) is only an offer, so it must not reserve the
// units — otherwise the participant could never turn it into a real request.
const CLAIMED_STATUSES: ReturnRequestStatus[] = ['REQUESTED', 'INSPECTING', 'APPROVED', 'REFUNDED'];
const PAID_STATUSES = ['PAID', 'ACTIVE', 'CONFIRMED', 'COMPLETED'];
const RETURN_FEE_ACCOUNT = 'CVC-REV-RETURN-FEE';
const NOT_FOUND = { code: 'RETURN_NOT_FOUND', message: 'Không tìm thấy yêu cầu hoàn hàng.' };

const RETURN_ROW = {
  id: true,
  campaignId: true,
  participationId: true,
  userId: true,
  storeId: true,
  source: true,
  status: true,
  quantity: true,
  reason: true,
  goodsValue: true,
  bonusAmount: true,
  shippingFee: true,
  refundAmount: true,
  currency: true,
  receivedAt: true,
  eligibleAt: true,
  inspectionNote: true,
  inspectedAt: true,
  decidedAt: true,
  refundedAt: true,
  cancelReason: true,
  payoutId: true,
  ledgerTransactionId: true,
  createdAt: true,
  campaign: { select: { name: true } },
  lines: {
    select: {
      productId: true,
      quantity: true,
      unitPrice: true,
      amount: true,
      product: { select: { sku: true, name: true } },
    },
    orderBy: { productId: 'asc' },
  },
} satisfies Prisma.ReturnRequestSelect;

type ReturnRow = Prisma.ReturnRequestGetPayload<{ select: typeof RETURN_ROW }>;
type Db = Prisma.TransactionClient | PrismaService;
type Item = { productId: string; quantity: number };

interface RequestView {
  id: string;
  campaignId: string;
  campaignName: string;
  participationId: string | null;
  userId: string | null;
  storeId: string | null;
  source: string;
  status: string;
  quantity: number;
  reason: string | null;
  goodsValue: number;
  bonusAmount: number;
  shippingFee: number;
  refundAmount: number;
  currency: string;
  receivedAt: Date | null;
  eligibleAt: Date | null;
  inspectionNote: string | null;
  inspectedAt: Date | null;
  decidedAt: Date | null;
  refundedAt: Date | null;
  cancelReason: string | null;
  payoutId: string | null;
  ledgerTransactionId: string | null;
  createdAt: Date;
  lines: Array<{
    productId: string;
    sku: string;
    name: string;
    quantity: number;
    unitPrice: number;
    amount: number;
  }>;
}

interface SlotContext {
  id: string;
  userId: string;
  campaignId: string;
  status: string;
  campaign: {
    id: string;
    name: string;
    currency: string;
    stage: string;
    status: string;
    returnAfterDays: number;
    returnBonusRate: Prisma.Decimal;
  };
  lines: Array<{ productId: string; unitsBought: number; unitPrice: Prisma.Decimal }>;
}

interface GoodsPool {
  receivedAt: Date | null;
  eligibleAt: Date | null;
  byProduct: Record<string, { entitled: number; held: number; consigned: number; claimed: number }>;
}

interface EligibleRow extends Item {
  unitPrice: number;
  entitled: number;
  pickedUp: number;
  unsoldConsigned: number;
  alreadyClaimed: number;
  eligible: number;
}

@Injectable()
export class CampaignReturnsService {
  private readonly logger = new Logger(CampaignReturnsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly ledger: LedgerService,
    private readonly conservation: ConservationService,
    private readonly goods: CampaignGoodsService,
    private readonly files: FilesService,
  ) {}

  // ----------------------------------------- GET /me/participations/:id/return-eligibility

  async eligibility(actor: AccessPayload, participationId: string) {
    const slot = await this.loadSlot(participationId);
    this.assertOwnerOrStaff(actor, slot.userId);
    const pool = await this.poolOf(this.prisma, participationId, slot);
    const names = await this.productNames(
      this.prisma,
      slot.lines.map((line) => line.productId),
    );
    const rows = this.eligibleRows(slot, pool).map((row) => ({
      ...row,
      sku: names[row.productId]?.sku ?? '',
      name: names[row.productId]?.name ?? '',
    }));
    const eligibleTotal = rows.reduce((sum, row) => sum + row.eligible, 0);
    const windowOpen = this.windowIsOpen(pool.eligibleAt);
    return {
      participationId,
      campaignId: slot.campaignId,
      campaignName: slot.campaign.name,
      // Both program parameters come from the lot, so D5 can move without a deploy.
      returnAfterDays: slot.campaign.returnAfterDays,
      returnBonusRate: this.toNumber(slot.campaign.returnBonusRate),
      receivedAt: pool.receivedAt,
      eligibleAt: pool.eligibleAt,
      windowOpen,
      daysUntilEligible: this.daysUntil(pool.eligibleAt),
      blockedReason: this.blockedReason(slot, pool, windowOpen, eligibleTotal),
      products: rows,
      totals: {
        entitled: rows.reduce((sum, row) => sum + row.entitled, 0),
        eligible: eligibleTotal,
      },
      estimate: eligibleTotal > 0 ? this.moneyOf(slot, this.fullItems(rows)) : null,
      requests: (await this.listRows(this.prisma, { participationId })).map((row) =>
        this.summary(row),
      ),
    };
  }

  // --------------------------------------------- POST /me/participations/:id/returns

  async request(actor: AccessPayload, participationId: string, input: CreateReturnInput) {
    const slot = await this.loadSlot(participationId);
    if (actor.sub !== slot.userId && actor.role !== Role.Admin) {
      throw new ForbiddenException('Chỉ người tham gia mới gửi yêu cầu hoàn của mình.');
    }
    if (!PAID_STATUSES.includes(slot.status)) {
      throw this.conflict('RETURN_NOT_PAID', 'Lượt tham gia chưa thanh toán nên không hoàn được.');
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockParticipation(tx, participationId);
      const pool = await this.poolOf(tx, participationId, slot);
      if (!this.windowIsOpen(pool.eligibleAt)) {
        throw this.conflict(
          'RETURN_WINDOW_NOT_OPEN',
          `Chưa đủ ${slot.campaign.returnAfterDays} ngày kể từ khi nhận hàng.`,
        );
      }
      const items = this.clipItems(
        input.items ?? this.fullItems(this.eligibleRows(slot, pool)),
        slot,
        pool,
      );
      const money = this.moneyOf(slot, items);
      // A system suggestion is replaced by the real request, never left behind.
      await tx.returnRequest.updateMany({
        where: { participationId, status: 'ELIGIBLE' },
        data: { status: 'CANCELLED', cancelReason: 'Người tham gia đã tự gửi yêu cầu hoàn.' },
      });
      const request = await tx.returnRequest.create({
        data: {
          campaignId: slot.campaignId,
          participationId,
          userId: slot.userId,
          storeId: await this.handoverStore(tx, participationId),
          source: 'USER',
          quantity: money.units,
          reason: input.reason ?? null,
          status: 'REQUESTED',
          receivedAt: pool.receivedAt,
          eligibleAt: pool.eligibleAt,
          goodsValue: money.goodsValue,
          bonusAmount: money.bonusAmount,
          refundAmount: money.refundAmount,
          currency: slot.campaign.currency,
          lines: { create: this.lineCreates(slot, items) },
        },
        select: { id: true },
      });
      return request.id;
    });

    const saved = await this.prisma.returnRequest.findUniqueOrThrow({
      where: { id: created },
      select: { refundAmount: true },
    });
    await this.emitTo(slot.userId, 'participation.return_requested', slot.campaign.name, {
      returnId: created,
      amount: this.toNumber(saved.refundAmount),
      currency: slot.campaign.currency,
    });
    await this.notifyAdmins('return.requested', {
      campaignName: slot.campaign.name,
      returnId: created,
    });
    this.logger.log({ participationId, returnId: created }, 'return requested');
    return this.detail(actor, created);
  }

  // ------------------------------------------------------------- staff steps

  // POST /admin/returns/:id/inspect — REQUESTED -> INSPECTING.
  async inspect(actor: AccessPayload, returnId: string, input: InspectReturnInput) {
    const request = await this.loadRequest(returnId);
    this.assertMove(request, 'INSPECTING', this.machineRole(actor, request.userId));
    const changed = await this.prisma.returnRequest.updateMany({
      where: { id: returnId, status: request.status as ReturnRequestStatus },
      data: {
        status: 'INSPECTING',
        inspectedById: actor.sub,
        inspectedAt: new Date(),
        inspectionNote: input.note,
        storeId: input.storeId ?? request.storeId,
      },
    });
    if (changed.count === 0) throw this.conflict('RETURN_CHANGED', 'Yêu cầu vừa được xử lý.');
    await this.emitTo(request.userId, 'participation.return_inspecting', request.campaignName, {
      returnId,
    });
    return this.detail(actor, returnId);
  }

  // POST /admin/returns/:id/approve — INSPECTING -> APPROVED. Staff may approve
  // fewer units than asked (the partial-return case) and may charge the way-back
  // shipping to this person (D5); the payout is rebuilt from what was approved.
  async approve(actor: AccessPayload, returnId: string, input: ApproveReturnInput) {
    const request = await this.loadRequest(returnId);
    const slot = await this.loadSlot(this.mustParticipation(request));
    const items = this.approvedItems(request, input.items);
    const money = this.moneyOf(slot, items, input.shippingFee ?? 0);
    this.assertMove(request, 'APPROVED', this.machineRole(actor, request.userId), {
      hasInspectionNote: Boolean(request.inspectionNote),
      refundAmount: money.refundAmount,
    });

    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.returnRequest.updateMany({
        where: { id: returnId, status: request.status as ReturnRequestStatus },
        data: {
          status: 'APPROVED',
          decidedById: actor.sub,
          decidedAt: new Date(),
          quantity: money.units,
          goodsValue: money.goodsValue,
          bonusAmount: money.bonusAmount,
          shippingFee: money.shippingFee,
          refundAmount: money.refundAmount,
          inspectionNote: this.appendNote(
            request.inspectionNote,
            input.note ? `Duyệt: ${input.note}` : '',
          ),
        },
      });
      if (changed.count === 0) throw this.conflict('RETURN_CHANGED', 'Yêu cầu vừa được xử lý.');
      // Rewriting the lines keeps the approved units and prices auditable.
      await tx.returnRequestLine.deleteMany({ where: { returnRequestId: returnId } });
      await tx.returnRequestLine.createMany({
        data: this.lineCreates(slot, items).map((line) => ({
          ...line,
          returnRequestId: returnId,
        })),
      });
    });

    await this.emitTo(request.userId, 'participation.return_approved', request.campaignName, {
      returnId,
      amount: money.refundAmount,
      currency: slot.campaign.currency,
    });
    this.logger.log({ returnId, refund: money.refundAmount }, 'return approved');
    return this.detail(actor, returnId);
  }

  // POST /admin/returns/:id/reject — the units go back to the eligible pool,
  // because only live requests reserve them.
  async reject(actor: AccessPayload, returnId: string, input: RejectReturnInput) {
    const request = await this.loadRequest(returnId);
    this.assertMove(request, 'REJECTED', this.machineRole(actor, request.userId), {
      hasInspectionNote: Boolean(request.inspectionNote),
    });
    const changed = await this.prisma.returnRequest.updateMany({
      where: { id: returnId, status: request.status as ReturnRequestStatus },
      data: {
        status: 'REJECTED',
        decidedById: actor.sub,
        decidedAt: new Date(),
        processedAt: new Date(),
        inspectionNote: this.appendNote(request.inspectionNote, `Từ chối: ${input.note}`),
      },
    });
    if (changed.count === 0) throw this.conflict('RETURN_CHANGED', 'Yêu cầu vừa được xử lý.');
    await this.emitTo(request.userId, 'participation.return_rejected', request.campaignName, {
      returnId,
      reason: input.note,
    });
    return this.detail(actor, returnId);
  }

  // POST /me/returns/:id/cancel — the owner drops a request before it is paid.
  async cancel(actor: AccessPayload, returnId: string, input: CancelReturnInput) {
    const request = await this.loadRequest(returnId);
    const role: ReturnActorRole =
      actor.sub === request.userId ? 'owner' : this.machineRole(actor, request.userId);
    this.assertMove(request, 'CANCELLED', role);
    const changed = await this.prisma.returnRequest.updateMany({
      where: { id: returnId, status: request.status as ReturnRequestStatus },
      data: {
        status: 'CANCELLED',
        cancelReason: input.reason ?? 'Người tham gia rút yêu cầu.',
        processedAt: new Date(),
      },
    });
    if (changed.count === 0) throw this.conflict('RETURN_CHANGED', 'Yêu cầu vừa được xử lý.');
    return this.detail(actor, returnId);
  }

  // POST /admin/returns/:id/complete — APPROVED -> REFUNDED. One admin action
  // records the manual bank transfer (proof image + reference), the payout row,
  // the ledger entries and the stock coming back to CVC.
  async complete(actor: AccessPayload, returnId: string, input: CompleteReturnInput) {
    const request = await this.loadRequest(returnId);
    this.assertMove(request, 'REFUNDED', this.machineRole(actor, request.userId), {
      hasPayoutProof: true,
    });
    const storeId = request.storeId;
    if (!storeId) {
      throw this.conflict(
        'RETURN_STORE_REQUIRED',
        'Chưa có điểm trả hàng nên chưa ghi được kho về.',
      );
    }
    const file = await this.loadProofFile(actor, input.fileObjectId);
    await this.assertProofAndRefFree(file.sha256 as string, input.transactionRef);
    const paidAt = input.paidAt ?? new Date();
    const payeeId = this.mustUser(request);
    if (input.bankAccountId) {
      await this.assertVerifiedPayeeBank(payeeId, input.bankAccountId);
    }
    // Stored refundAmount is the payout, i.e. value + bonus already minus fee.
    const fee = this.toNumber(request.shippingFee);

    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.returnRequest.updateMany({
        where: { id: returnId, status: 'APPROVED' },
        data: { status: 'REFUNDED' },
      });
      if (changed.count === 0) throw this.conflict('RETURN_CHANGED', 'Yêu cầu vừa được xử lý.');

      const payout = await tx.payout.create({
        data: {
          payoutNo: `CVC-PO-${this.hex()}`,
          payeeType: 'participant',
          payeeId,
          bankAccountId: input.bankAccountId ?? null,
          amount: new Prisma.Decimal(request.refundAmount),
          currency: request.currency,
          status: 'COMPLETED',
          purposeType: 'return_request',
          purposeId: returnId,
          referenceCode: `RT${this.hex()}`,
          transactionRef: input.transactionRef,
          approvedById: actor.sub,
          approvedAt: paidAt,
          paidById: actor.sub,
          paidAt,
          confirmedById: null,
          confirmedAt: null,
          note: input.note ?? `Hoàn tiền hàng trả lại ${returnId}`,
        },
        select: { id: true },
      });
      await tx.payoutProof.create({
        data: {
          payoutId: payout.id,
          fileObjectId: file.id,
          sha256: file.sha256 as string,
          transactionRef: input.transactionRef,
          uploadedById: actor.sub,
          note: input.note ?? null,
        },
      });

      const feeTag = fee > 0 ? ` - ${fee} phí hàng về` : '';
      const feeLines: LedgerLine[] =
        fee > 0
          ? [
              {
                // D5: the way-back shipping stays with CVC, so the payout is
                // smaller than the value settled on the participant account.
                accountCode: RETURN_FEE_ACCOUNT,
                accountName: 'Thu phí vận chuyển hàng hoàn',
                accountType: 'REVENUE',
                side: 'CREDIT',
                amount: new Prisma.Decimal(fee),
              },
            ]
          : [];
      const ledger = await this.ledger.post(tx, {
        type: 'REFUND',
        refType: 'participation_return',
        refId: returnId,
        currency: request.currency,
        createdById: actor.sub,
        note: `Hoàn ${request.goodsValue} giá trị hàng + ${request.bonusAmount} hỗ trợ D5${feeTag}`,
        idempotencyKey: `participation-return:${returnId}`,
        lines: [
          {
            accountCode: `CUS-${payeeId}`,
            accountName: `Người tham gia lô ${payeeId}`,
            accountType: 'LIABILITY',
            side: 'DEBIT',
            amount: new Prisma.Decimal(request.goodsValue),
          },
          {
            // The bonus is a cost of the program, not money the user deposited.
            accountCode: 'EXP-RETURN-BONUS',
            accountName: 'Chi hỗ trợ hoàn hàng theo chương trình',
            accountType: 'EXPENSE',
            side: 'DEBIT',
            amount: new Prisma.Decimal(request.bonusAmount),
          },
          ...feeLines,
          {
            accountCode: 'CVC-BANK',
            accountName: 'Tiền gửi ngân hàng CVC',
            accountType: 'ASSET',
            side: 'CREDIT',
            amount: new Prisma.Decimal(request.refundAmount),
          },
        ],
      });
      if (ledger.alreadyPosted) {
        throw this.conflict('RETURN_ALREADY_POSTED', 'Yêu cầu hoàn này đã ghi sổ cái.');
      }
      await tx.wallet.updateMany({
        where: { userId: payeeId },
        data: { balance: { decrement: new Prisma.Decimal(request.goodsValue) } },
      });

      await this.goods.takeBack(tx, {
        campaignId: request.campaignId,
        storeId,
        referenceId: returnId,
        actorId: actor.sub,
        lines: request.lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
        })),
        note: 'Hàng hoàn về kho CVC (chương trình 45 ngày)',
      });

      await tx.returnRequest.update({
        where: { id: returnId },
        data: {
          payoutId: payout.id,
          ledgerTransactionId: ledger.transactionId,
          refundedAt: paidAt,
          processedAt: paidAt,
        },
      });
      return { payoutId: payout.id, ledgerTransactionId: ledger.transactionId };
    });

    await this.emitTo(request.userId, 'participation.return_refunded', request.campaignName, {
      returnId,
      amount: request.refundAmount,
      currency: request.currency,
      transactionRef: input.transactionRef,
    });
    await this.conservation.runAfter('campaign-return.refunded');
    this.logger.log({ returnId, ...result }, 'return refunded');
    return this.detail(actor, returnId);
  }

  // GET /me/returns/:id/proof — participant (or staff) downloads disbursement proof image (P5.13).
  async proofUrl(actor: AccessPayload, returnId: string) {
    const request = await this.loadRequest(returnId);
    const ownerId = this.mustUser(request);
    if (actor.sub !== ownerId && actor.role !== Role.Admin && actor.role !== Role.Sales) {
      throw new NotFoundException(NOT_FOUND);
    }
    if (request.status !== 'REFUNDED' || !request.payoutId) {
      throw this.conflict(
        'RETURN_PROOF_NOT_AVAILABLE',
        'Yêu cầu hoàn hàng chưa có ảnh minh chứng chi tiền.',
      );
    }
    const proof = await this.prisma.payoutProof.findFirst({
      where: { payoutId: request.payoutId },
      orderBy: { createdAt: 'desc' },
      select: { fileObjectId: true, transactionRef: true },
    });
    if (!proof?.fileObjectId) {
      throw this.conflict(
        'RETURN_PROOF_NOT_AVAILABLE',
        'Chưa tìm thấy tệp minh chứng chi cho yêu cầu hoàn hàng này.',
      );
    }
    const signed = await this.files.presignAuthorized(actor, proof.fileObjectId, 'original');
    return {
      url: signed.url,
      expiresIn: signed.expiresIn,
      payoutId: request.payoutId,
      transactionRef: proof.transactionRef,
    };
  }

  // ----------------------------------------------------------- daily suggester

  // cron returns.suggest — offers the program to everyone whose window opened.
  async suggestEligible(now = new Date()): Promise<{ scanned: number; created: number }> {
    const slots = await this.prisma.participation.findMany({
      where: {
        status: { in: ['PAID', 'ACTIVE', 'CONFIRMED', 'COMPLETED'] },
        campaign: { stage: 'DISTRIBUTION', deletedAt: null },
        returnRequests: { none: { status: { in: LIVE_STATUSES } } },
      },
      select: { id: true },
      take: 200,
    });
    let created = 0;
    for (const row of slots) {
      const slot = await this.loadSlot(row.id);
      const pool = await this.poolOf(this.prisma, row.id, slot);
      if (!pool.eligibleAt || pool.eligibleAt.getTime() > now.getTime()) continue;
      const items = this.fullItems(this.eligibleRows(slot, pool));
      if (items.length === 0) continue;
      const money = this.moneyOf(slot, items);
      await this.prisma.returnRequest.create({
        data: {
          campaignId: slot.campaignId,
          participationId: row.id,
          userId: slot.userId,
          storeId: await this.handoverStore(this.prisma, row.id),
          source: 'SYSTEM',
          quantity: money.units,
          reason: `Hệ thống đề xuất hoàn (đã đủ ${slot.campaign.returnAfterDays} ngày).`,
          status: 'ELIGIBLE',
          receivedAt: pool.receivedAt,
          eligibleAt: pool.eligibleAt,
          goodsValue: money.goodsValue,
          bonusAmount: money.bonusAmount,
          refundAmount: money.refundAmount,
          currency: slot.campaign.currency,
          lines: { create: this.lineCreates(slot, items) },
        },
      });
      created += 1;
      await this.emitTo(slot.userId, 'participation.return_suggested', slot.campaign.name, {
        participationId: row.id,
        items: money.units,
        days: slot.campaign.returnAfterDays,
      });
    }
    if (created > 0) this.logger.log({ scanned: slots.length, created }, 'return suggestions made');
    return { scanned: slots.length, created };
  }

  // ------------------------------------------------------------------ reads

  async detail(actor: AccessPayload, returnId: string) {
    const request = await this.loadRequest(returnId);
    if (actor.role !== Role.Admin && actor.role !== Role.Sales && request.userId !== actor.sub) {
      throw new NotFoundException(NOT_FOUND);
    }
    const state = request.status as ReturnStateCode;
    return {
      ...request,
      statusLabel: RETURN_STATE_LABELS[state],
      progress: returnProgress(state),
      nextActions: this.nextActions(request, this.roleForRead(actor)),
    };
  }

  async list(actor: AccessPayload, query: ListReturnsQueryInput) {
    const staff = actor.role === Role.Admin || actor.role === Role.Sales;
    const rows = await this.listRows(this.prisma, {
      status: query.status,
      campaignId: query.campaignId,
      participationId: query.participationId,
      userId: staff ? undefined : actor.sub,
      page: query.page,
      limit: query.limit,
    });
    return {
      items: rows.map((row) =>
        staff
          ? {
              ...this.summary(row),
              campaignName: row.campaign.name,
              inspectionNote: row.inspectionNote,
              lines: row.lines.map((line) => ({
                name: line.product.name,
                productId: line.productId,
                quantity: line.quantity,
              })),
            }
          : this.summary(row),
      ),
      page: query.page,
      limit: query.limit,
    };
  }

  // --------------------------------------------------------------- internals

  private async loadSlot(participationId: string): Promise<SlotContext> {
    const row = await this.prisma.participation.findUnique({
      where: { id: participationId },
      select: {
        id: true,
        userId: true,
        campaignId: true,
        status: true,
        lines: {
          select: { productId: true, unitsBought: true, unitPrice: true },
          orderBy: { productId: 'asc' },
        },
        campaign: {
          select: {
            id: true,
            name: true,
            currency: true,
            stage: true,
            status: true,
            returnAfterDays: true,
            returnBonusRate: true,
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Lượt tham gia không tồn tại.');
    return row;
  }

  private async loadRequest(returnId: string): Promise<RequestView> {
    const row = await this.prisma.returnRequest.findUnique({
      where: { id: returnId },
      select: RETURN_ROW,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return this.shape(row);
  }

  // What the participant still holds and may hand back, plus the D5 window.
  private async poolOf(db: Db, participationId: string, slot: SlotContext): Promise<GoodsPool> {
    const ids = slot.lines.map((line) => line.productId);
    const [picked, listings, claimed, allocations] = await Promise.all([
      db.allocationLine.groupBy({
        by: ['productId'],
        where: {
          productId: { in: ids },
          allocation: { participationId, kind: 'PICKUP', status: 'RECEIVED' },
        },
        _sum: { quantity: true },
      }),
      db.resaleListing.groupBy({
        by: ['productId'],
        where: { participationId, productId: { in: ids }, deletedAt: null },
        _sum: { quantityRemaining: true },
      }),
      db.returnRequestLine.groupBy({
        by: ['productId'],
        where: {
          productId: { in: ids },
          returnRequest: { participationId, status: { in: CLAIMED_STATUSES } },
        },
        _sum: { quantity: true },
      }),
      db.allocation.findMany({
        where: { participationId, status: { not: 'CANCELLED' } },
        select: { receivedAt: true, allocatedAt: true },
      }),
    ]);
    const pickedMap = new Map(picked.map((row) => [row.productId, row._sum.quantity ?? 0]));
    const listedMap = new Map(
      listings.map((row) => [row.productId, row._sum.quantityRemaining ?? 0]),
    );
    const claimedMap = new Map(claimed.map((row) => [row.productId, row._sum.quantity ?? 0]));
    const byProduct: GoodsPool['byProduct'] = {};
    for (const line of slot.lines) {
      byProduct[line.productId] = {
        entitled: line.unitsBought,
        // Units collected at a pick-up point: the participant still has them.
        held: pickedMap.get(line.productId) ?? 0,
        // Consigned units nobody bought yet; sold ones are not returnable.
        consigned: listedMap.get(line.productId) ?? 0,
        claimed: claimedMap.get(line.productId) ?? 0,
      };
    }
    const stamps = allocations
      .map((row) => row.receivedAt ?? row.allocatedAt)
      .filter((value): value is Date => value !== null);
    const receivedAt = stamps.length
      ? new Date(Math.max(...stamps.map((stamp) => stamp.getTime())))
      : null;
    const eligibleAt = receivedAt
      ? new Date(receivedAt.getTime() + slot.campaign.returnAfterDays * DAY_MS)
      : null;
    return { receivedAt, eligibleAt, byProduct };
  }

  private eligibleRows(slot: SlotContext, pool: GoodsPool): EligibleRow[] {
    return slot.lines.map((line) => {
      const entry = pool.byProduct[line.productId] ?? {
        entitled: line.unitsBought,
        held: 0,
        consigned: 0,
        claimed: 0,
      };
      const held = entry.held + entry.consigned;
      return {
        productId: line.productId,
        quantity: Math.max(0, held - entry.claimed),
        unitPrice: this.unitPriceOf(slot, line.productId),
        entitled: line.unitsBought,
        pickedUp: entry.held,
        unsoldConsigned: entry.consigned,
        alreadyClaimed: entry.claimed,
        eligible: Math.max(0, held - entry.claimed),
      };
    });
  }

  private fullItems(rows: EligibleRow[]): Item[] {
    return rows
      .filter((row) => row.eligible > 0)
      .map((row) => ({ productId: row.productId, quantity: row.eligible }));
  }

  // Reject anything above what the participant may still return.
  private clipItems(items: Item[], slot: SlotContext, pool: GoodsPool): Item[] {
    const wanted = new Map<string, number>();
    for (const item of items) {
      wanted.set(item.productId, (wanted.get(item.productId) ?? 0) + item.quantity);
    }
    const out: Item[] = [];
    for (const [productId, quantity] of wanted) {
      if (!slot.lines.some((line) => line.productId === productId)) {
        throw this.conflict('RETURN_PRODUCT_UNKNOWN', 'Sản phẩm không thuộc lượt tham gia này.');
      }
      const entry = pool.byProduct[productId];
      const available = entry ? Math.max(0, entry.held + entry.consigned - entry.claimed) : 0;
      if (quantity > available) {
        throw this.conflict(
          'RETURN_QUANTITY_ABOVE_ELIGIBLE',
          `Chỉ hoàn được tối đa ${available} sản phẩm của mã này.`,
        );
      }
      out.push({ productId, quantity });
    }
    if (out.length === 0) {
      throw this.conflict('RETURN_NOTHING_ELIGIBLE', 'Không còn hàng nào đủ điều kiện để hoàn.');
    }
    return out.sort((a, b) => a.productId.localeCompare(b.productId));
  }

  // Staff can only approve units the participant asked for.
  private approvedItems(request: RequestView, items?: Item[]): Item[] {
    const requested = new Map(request.lines.map((line) => [line.productId, line.quantity]));
    const chosen = items?.length
      ? items
      : [...requested].map(([productId, quantity]) => ({ productId, quantity }));
    for (const item of chosen) {
      const asked = requested.get(item.productId) ?? 0;
      if (item.quantity > asked) {
        throw this.conflict(
          'RETURN_APPROVE_ABOVE_REQUEST',
          `Người dùng chỉ yêu cầu hoàn ${asked} sản phẩm của mã này.`,
        );
      }
    }
    if (chosen.length === 0) {
      throw this.conflict('RETURN_NOTHING_APPROVED', 'Không có sản phẩm nào được duyệt hoàn.');
    }
    return chosen;
  }

  // The 3% is charged on the returned value only (returnMoney, D5).
  private moneyOf(slot: SlotContext, items: Item[], shippingFee = 0): ReturnMoney {
    try {
      return returnMoney(
        items.map((item) => ({
          quantity: item.quantity,
          unitPrice: this.unitPriceOf(slot, item.productId),
        })),
        this.toNumber(slot.campaign.returnBonusRate),
        shippingFee,
      );
    } catch (error) {
      throw this.economicsError(error);
    }
  }

  private economicsError(error: unknown): BadRequestException {
    if (error instanceof CampaignEconomicsError) {
      return new BadRequestException({ code: error.code, message: error.message });
    }
    throw error;
  }

  private lineCreates(slot: SlotContext, items: Item[]) {
    return items.map((item) => {
      const unitPrice = this.unitPriceOf(slot, item.productId);
      return {
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: new Prisma.Decimal(unitPrice),
        amount: new Prisma.Decimal(item.quantity * unitPrice),
        currency: slot.campaign.currency,
      };
    });
  }

  private unitPriceOf(slot: SlotContext, productId: string): number {
    const line = slot.lines.find((row) => row.productId === productId);
    return line ? this.toNumber(line.unitPrice) : 0;
  }

  private async productNames(
    db: Db,
    ids: string[],
  ): Promise<Record<string, { sku: string; name: string }>> {
    const rows = await db.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, sku: true, name: true },
    });
    const out: Record<string, { sku: string; name: string }> = {};
    for (const row of rows) out[row.id] = { sku: row.sku, name: row.name };
    return out;
  }

  private blockedReason(
    slot: SlotContext,
    pool: GoodsPool,
    windowOpen: boolean,
    eligibleTotal: number,
  ): string | null {
    if (!PAID_STATUSES.includes(slot.status)) {
      return 'Lượt tham gia chưa thanh toán nên chưa hoàn được.';
    }
    if (!pool.receivedAt) return 'Bạn chưa nhận hàng của lô này nên chưa có gì để hoàn.';
    if (!windowOpen) {
      return `Còn ${this.daysUntil(pool.eligibleAt)} ngày nữa tới hạn hoàn ${slot.campaign.returnAfterDays} ngày.`;
    }
    if (eligibleTotal === 0) return 'Phần hàng còn lại không còn đủ điều kiện hoàn.';
    return null;
  }

  private windowIsOpen(eligibleAt: Date | null): boolean {
    return eligibleAt !== null && eligibleAt.getTime() <= Date.now();
  }

  private daysUntil(eligibleAt: Date | null): number | null {
    if (!eligibleAt) return null;
    return Math.max(0, Math.ceil((eligibleAt.getTime() - Date.now()) / DAY_MS));
  }

  private async handoverStore(db: Db, participationId: string): Promise<string | null> {
    const allocation = await db.allocation.findFirst({
      where: { participationId, status: { not: 'CANCELLED' } },
      orderBy: { createdAt: 'desc' },
      select: { storeId: true },
    });
    return allocation?.storeId ?? null;
  }

  private async listRows(
    db: Db,
    filter: {
      status?: string;
      campaignId?: string;
      participationId?: string;
      userId?: string;
      page?: number;
      limit?: number;
    },
  ): Promise<ReturnRow[]> {
    const where: Prisma.ReturnRequestWhereInput = {
      ...(filter.status ? { status: filter.status as ReturnRequestStatus } : {}),
      ...(filter.campaignId ? { campaignId: filter.campaignId } : {}),
      ...(filter.participationId ? { participationId: filter.participationId } : {}),
      ...(filter.userId ? { userId: filter.userId } : {}),
    };
    return db.returnRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      ...(filter.page && filter.limit
        ? { skip: (filter.page - 1) * filter.limit, take: filter.limit }
        : {}),
      select: RETURN_ROW,
    });
  }

  private shape(row: ReturnRow): RequestView {
    return {
      id: row.id,
      campaignId: row.campaignId,
      campaignName: row.campaign.name,
      participationId: row.participationId,
      userId: row.userId,
      storeId: row.storeId,
      source: row.source,
      status: row.status,
      quantity: row.quantity,
      reason: row.reason,
      goodsValue: this.toNumber(row.goodsValue),
      bonusAmount: this.toNumber(row.bonusAmount),
      shippingFee: this.toNumber(row.shippingFee),
      refundAmount: this.toNumber(row.refundAmount),
      currency: row.currency,
      receivedAt: row.receivedAt,
      eligibleAt: row.eligibleAt,
      inspectionNote: row.inspectionNote,
      inspectedAt: row.inspectedAt,
      decidedAt: row.decidedAt,
      refundedAt: row.refundedAt,
      cancelReason: row.cancelReason,
      payoutId: row.payoutId,
      ledgerTransactionId: row.ledgerTransactionId,
      createdAt: row.createdAt,
      lines: row.lines.map((line) => ({
        productId: line.productId,
        sku: line.product.sku,
        name: line.product.name,
        quantity: line.quantity,
        unitPrice: this.toNumber(line.unitPrice),
        amount: this.toNumber(line.amount),
      })),
    };
  }

  private summary(row: ReturnRow) {
    const view = this.shape(row);
    const state = view.status as ReturnStateCode;
    return {
      id: view.id,
      status: view.status,
      statusLabel: RETURN_STATE_LABELS[state],
      source: view.source,
      quantity: view.quantity,
      goodsValue: view.goodsValue,
      bonusAmount: view.bonusAmount,
      shippingFee: view.shippingFee,
      refundAmount: view.refundAmount,
      currency: view.currency,
      eligibleAt: view.eligibleAt,
      refundedAt: view.refundedAt,
      createdAt: view.createdAt,
    };
  }

  // Which steps this caller may run next — the web renders these as buttons.
  private nextActions(
    request: RequestView,
    role: ReturnActorRole,
  ): Array<{ to: string; label: string }> {
    const state = request.status as ReturnStateCode;
    const snapshot: ReturnSnapshot = {
      state,
      hasInspectionNote: Boolean(request.inspectionNote),
      refundAmount: request.refundAmount,
      hasPayoutProof: true,
    };
    return (RETURN_TRANSITIONS[state] ?? [])
      .filter((to) => returnTransition(snapshot, to, { role }).ok)
      .map((to) => ({ to, label: RETURN_STATE_LABELS[to] }));
  }

  private assertMove(
    request: RequestView,
    to: ReturnStateCode,
    role: ReturnActorRole,
    extra: Partial<ReturnSnapshot> = {},
  ): void {
    const result = returnTransition(
      {
        state: request.status as ReturnStateCode,
        hasInspectionNote: Boolean(request.inspectionNote),
        refundAmount: request.refundAmount,
        ...extra,
      },
      to,
      { role },
    );
    if (result.ok) return;
    if (result.code === 'FORBIDDEN') throw new ForbiddenException(result.message);
    if (result.code === 'INVALID_TRANSITION') {
      throw this.conflict('RETURN_INVALID_TRANSITION', result.message);
    }
    throw new BadRequestException({ code: result.code, message: result.message });
  }

  private machineRole(actor: AccessPayload, ownerId: string | null): ReturnActorRole {
    if (actor.role === Role.Admin) return 'admin';
    if (actor.role === Role.Sales) return 'sales';
    if (actor.sub === ownerId) return 'owner';
    throw new ForbiddenException('Bạn không xử lý được yêu cầu hoàn này.');
  }

  private roleForRead(actor: AccessPayload): ReturnActorRole {
    if (actor.role === Role.Admin) return 'admin';
    if (actor.role === Role.Sales) return 'sales';
    return 'owner';
  }

  private assertOwnerOrStaff(actor: AccessPayload, ownerId: string): void {
    if (actor.sub === ownerId) return;
    if (actor.role === Role.Admin || actor.role === Role.Sales) return;
    throw new ForbiddenException('Bạn không xem được yêu cầu hoàn này.');
  }

  private async loadProofFile(actor: AccessPayload, fileId: string) {
    const file = await this.prisma.fileObject.findUnique({
      where: { id: fileId },
      select: { id: true, ownerId: true, status: true, scanStatus: true, sha256: true },
    });
    if (!file) throw new NotFoundException('Tệp minh chứng chi không tồn tại.');
    if (file.ownerId !== actor.sub) {
      throw new ForbiddenException('Bạn chỉ được dùng tệp do mình tải lên.');
    }
    if (file.status !== 'READY' || file.scanStatus !== 'CLEAN') {
      throw this.conflict('FILE_NOT_READY', 'Tệp minh chứng chưa sẵn sàng hoặc không an toàn.');
    }
    if (!file.sha256) {
      throw this.conflict('PROOF_FILE_UNHASHED', 'Tệp minh chứng thiếu mã băm để chống trùng.');
    }
    return file;
  }

  // The same proof image or bank reference may never pay out twice (P5.13).
  private async assertProofAndRefFree(sha256: string, transactionRef: string): Promise<void> {
    const [
      payout,
      proof,
      withdrawalRef,
      paymentRef,
      payoutImage,
      withdrawalImage,
      paymentImage,
      paymentFileImage,
    ] = await Promise.all([
      this.prisma.payout.findFirst({ where: { transactionRef }, select: { id: true } }),
      this.prisma.payoutProof.findFirst({ where: { transactionRef }, select: { id: true } }),
      this.prisma.withdrawal.findFirst({ where: { transactionRef }, select: { id: true } }),
      this.prisma.paymentProofRef.findUnique({
        where: { transactionRef },
        select: { transactionRef: true },
      }),
      this.prisma.payoutProof.findFirst({ where: { sha256 }, select: { id: true } }),
      this.prisma.withdrawal.findFirst({ where: { proofSha256: sha256 }, select: { id: true } }),
      this.prisma.paymentProof.findFirst({ where: { sha256 }, select: { id: true } }),
      this.prisma.paymentProofFile.findFirst({ where: { sha256 }, select: { id: true } }),
    ]);
    if (payoutImage || withdrawalImage || paymentImage || paymentFileImage) {
      throw this.conflict(
        'DUPLICATE_PROOF_IMAGE',
        'Ảnh minh chứng chi này đã được dùng cho một giao dịch khác.',
      );
    }
    if (payout || proof || withdrawalRef || paymentRef) {
      throw this.conflict(
        'DUPLICATE_TRANSACTION_REF',
        'Mã giao dịch đã được dùng cho một lệnh chi khác.',
      );
    }
  }

  private async assertVerifiedPayeeBank(userId: string, bankAccountId: string): Promise<void> {
    const [account, profile] = await Promise.all([
      this.prisma.bankAccount.findUnique({
        where: { id: bankAccountId },
        select: { id: true, userId: true, holderName: true },
      }),
      this.prisma.profile.findUnique({
        where: { userId },
        select: { displayName: true, representativeName: true },
      }),
    ]);
    if (!account || account.userId !== userId) {
      throw new BadRequestException({
        code: 'PAYOUT_BANK_ACCOUNT_NOT_VERIFIED',
        message: 'Tài khoản nhận tiền không thuộc hồ sơ người tham gia.',
      });
    }
    const candidates = [profile?.displayName, profile?.representativeName].filter(
      (value): value is string => Boolean(value && value.trim().length > 0),
    );
    if (candidates.length > 0 && !holderNameMatches(account.holderName, candidates)) {
      throw new BadRequestException({
        code: 'PAYOUT_HOLDER_MISMATCH',
        message: 'Tên chủ tài khoản không khớp hồ sơ người tham gia đã xác minh.',
      });
    }
  }

  private async lockParticipation(tx: Prisma.TransactionClient, participationId: string) {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM participations WHERE id = ${participationId} FOR UPDATE
    `;
  }

  private appendNote(existing: string | null, addition: string): string {
    return [existing, addition]
      .filter((part) => Boolean(part))
      .join('\n')
      .slice(0, 1000);
  }

  private mustParticipation(request: RequestView): string {
    if (!request.participationId) {
      throw this.conflict('RETURN_NO_PARTICIPATION', 'Yêu cầu không còn gắn lượt tham gia.');
    }
    return request.participationId;
  }

  private mustUser(request: RequestView): string {
    if (!request.userId) {
      throw this.conflict('RETURN_NO_PAYEE', 'Yêu cầu không có người nhận tiền.');
    }
    return request.userId;
  }

  private async emitTo(
    userId: string | null,
    event: string,
    campaignName: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    if (!userId) return;
    await this.notifications.emit(event, userId, { campaignName, ...data });
  }

  private async notifyAdmins(event: string, data: Record<string, unknown>): Promise<void> {
    const rows = await this.prisma.userRole.findMany({
      where: { role: { in: ['admin_finance', 'admin_super', 'admin'] } },
      select: { userId: true },
    });
    for (const userId of new Set(rows.map((row) => row.userId))) {
      await this.notifications.emit(event, userId, data);
    }
  }

  private hex(): string {
    return randomBytes(5).toString('hex').toUpperCase();
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }

  private toNumber(value: Prisma.Decimal | number | null | undefined): number {
    if (value === null || value === undefined) return 0;
    return value instanceof Prisma.Decimal ? value.toNumber() : value;
  }
}
