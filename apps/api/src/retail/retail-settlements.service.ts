import { randomBytes } from 'node:crypto';

import { Role, type SettlementActorRole, settlementTransition } from '@cvc/shared';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Settlement } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { LedgerService } from '../common/ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { lockRetailStore, retailUnitShare, saleLots } from './retail-sale-lots';
import type {
  ApproveSettlementInput,
  DisputeSettlementInput,
  GenerateSettlementInput,
  ListSettlementsQueryInput,
  PaySettlementInput,
} from './retail-settlements.dto';

// P4.44 — period settlement for consignment sales. Figures are always derived
// from completed Sale rows minus approved RetailReturn rows, so the settlement
// reconciles to the same sales ledger the POS writes. Approval posts the
// receivable/revenue/earning entries; payment posts the cash receipt.
const SETTLEMENT_NOT_FOUND = 'Không tìm thấy kỳ đối soát.';
const STAFF_ROLES: string[] = [Role.Admin, Role.Sales];

interface SettlementFigures {
  saleCount: number;
  salesRevenue: Prisma.Decimal;
  retailerEarning: Prisma.Decimal;
  returnAmount: Prisma.Decimal;
  amountDue: Prisma.Decimal;
}

type Db = Prisma.TransactionClient | PrismaService;

@Injectable()
export class RetailSettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  // POST /admin/settlements/generate
  async generate(actor: AccessPayload, input: GenerateSettlementInput) {
    if (!this.isStaff(actor)) {
      throw new ForbiddenException('Chỉ admin hoặc kinh doanh được tạo kỳ đối soát.');
    }
    const store = await this.loadStore(input.storeId);
    const periodType =
      input.periodType ?? (await this.settings.get<'WEEKLY' | 'MONTHLY'>('settlements.periodType'));
    const { settlement, figures } = await this.prisma.$transaction(async (tx) => {
      await lockRetailStore(tx, store.id);
      const overlap = await tx.settlement.findFirst({
        where: {
          storeId: store.id,
          status: { not: 'CANCELLED' },
          periodStart: { lte: input.periodEnd },
          periodEnd: { gte: input.periodStart },
        },
        select: { id: true, settlementNo: true },
      });
      if (overlap) {
        throw this.conflict(
          'SETTLEMENT_PERIOD_OVERLAP',
          `Kỳ này trùng với đối soát ${overlap.settlementNo ?? overlap.id}.`,
          { settlementId: overlap.id },
        );
      }

      const figures = await this.computeFigures(tx, store.id, input.periodStart, input.periodEnd);
      const settlement = await tx.settlement.create({
        data: {
          settlementNo: this.nextNo(),
          ownerType: 'retailer',
          ownerId: store.ownerId ?? store.id,
          storeId: store.id,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          periodType,
          amount: figures.amountDue,
          salesRevenue: figures.salesRevenue,
          retailerEarning: figures.retailerEarning,
          returnAmount: figures.returnAmount,
          debtAmount: figures.amountDue,
          saleCount: figures.saleCount,
          currency: 'VND',
          status: 'DRAFT',
          note: input.note?.slice(0, 500) ?? null,
        },
        select: { id: true },
      });

      return { settlement, figures };
    });
    if (store.ownerId) {
      await this.notifications.emit('retail.settlement_ready', store.ownerId, {
        settlementId: settlement.id,
        storeName: store.name,
        periodStart: input.periodStart.toISOString().slice(0, 10),
        periodEnd: input.periodEnd.toISOString().slice(0, 10),
        amountDue: figures.amountDue.toFixed(2),
        retailerEarning: figures.retailerEarning.toFixed(2),
      });
    }
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'settlement.generated',
      entityType: 'Settlement',
      entityId: settlement.id,
      after: {
        storeId: store.id,
        periodStart: input.periodStart.toISOString(),
        periodEnd: input.periodEnd.toISOString(),
        ...this.figuresJson(figures),
      },
    });
    return this.view(settlement.id);
  }

  // GET /retail/settlements + GET /admin/settlements
  async list(actor: AccessPayload, query: ListSettlementsQueryInput) {
    const where: Prisma.SettlementWhereInput = {};
    if (query.storeId) where.storeId = query.storeId;
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      where.periodStart = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    }
    if (!this.isStaff(actor)) {
      const stores = await this.prisma.store.findMany({
        where: { ownerId: actor.sub, deletedAt: null },
        select: { id: true },
      });
      where.AND = [
        {
          OR: [
            { storeId: { in: stores.map((store) => store.id) } },
            { ownerType: 'retailer', ownerId: actor.sub },
          ],
        },
      ];
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.settlement.count({ where }),
      this.prisma.settlement.findMany({
        where,
        orderBy: { periodEnd: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    const stores = await this.loadStores(rows.map((row) => row.storeId));
    return {
      items: rows.map((row) => this.format(row, stores.get(row.storeId ?? '') ?? null)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detail(actor: AccessPayload, settlementId: string) {
    const settlement = await this.load(settlementId);
    await this.assertAccess(actor, settlement);
    return this.view(settlement.id);
  }

  // POST /retail/settlements/:id/confirm
  async confirm(actor: AccessPayload, settlementId: string) {
    const settlement = await this.load(settlementId);
    await this.assertAccess(actor, settlement);
    this.assertTransition(settlement, 'CONFIRMED_BY_RETAILER', actor);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (settlement.storeId) {
        await lockRetailStore(tx, settlement.storeId);
        const current = await tx.settlement.findUniqueOrThrow({ where: { id: settlement.id } });
        if (current.status !== settlement.status)
          throw this.conflict('INVALID_SETTLEMENT_STATE', 'Kỳ đối soát vừa được xử lý.');
        await this.recompute(tx, settlement.id);
        const refreshed = await tx.settlement.findUniqueOrThrow({ where: { id: settlement.id } });
        if (
          !refreshed.amount.eq(settlement.amount) ||
          !refreshed.retailerEarning.eq(settlement.retailerEarning) ||
          !refreshed.salesRevenue.eq(settlement.salesRevenue) ||
          !refreshed.returnAmount.eq(settlement.returnAmount) ||
          refreshed.saleCount !== settlement.saleCount
        )
          return null;
      }
      return tx.settlement.update({
        where: { id: settlement.id, status: settlement.status },
        data: {
          status: 'CONFIRMED_BY_RETAILER',
          confirmedById: actor.sub,
          confirmedAt: new Date(),
        },
        select: { id: true },
      });
    });
    if (!updated)
      throw this.conflict(
        'SETTLEMENT_REFRESHED',
        'Số liệu đã thay đổi. Vui lòng tải lại và kiểm tra trước khi xác nhận.',
      );
    await this.notifyAdmins('retail.settlement_confirmed', {
      settlementId: settlement.id,
      settlementNo: settlement.settlementNo,
      amountDue: Number(settlement.amount).toFixed(2),
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'settlement.confirmed_by_retailer',
      entityType: 'Settlement',
      entityId: settlement.id,
      before: { status: settlement.status },
      after: { status: 'CONFIRMED_BY_RETAILER' },
    });
    return this.view(updated.id);
  }

  // POST /retail/settlements/:id/dispute
  async dispute(actor: AccessPayload, settlementId: string, input: DisputeSettlementInput) {
    const settlement = await this.load(settlementId);
    await this.assertAccess(actor, settlement);
    this.assertTransition(settlement, 'DISPUTED', actor);
    const evidenceIds = [...new Set(input.evidenceFileIds ?? [])];
    if (evidenceIds.length > 0) {
      const files = await this.prisma.fileObject.findMany({
        where: { id: { in: evidenceIds } },
        select: { id: true, ownerId: true, status: true, scanStatus: true },
      });
      if (files.length !== evidenceIds.length) {
        throw new NotFoundException('Một số tệp bằng chứng khiếu nại không tồn tại.');
      }
      for (const file of files) {
        if (!this.isStaff(actor) && file.ownerId !== actor.sub) {
          throw new ForbiddenException('Chỉ được đính kèm tệp bằng chứng do bạn tải lên.');
        }
        if (file.status !== 'READY' || file.scanStatus === 'INFECTED') {
          throw this.conflict('FILE_NOT_READY', 'Tệp bằng chứng chưa sẵn sàng hoặc không an toàn.');
        }
      }
    }
    const updated = await this.prisma.settlement.update({
      where: { id: settlement.id },
      data: {
        status: 'DISPUTED',
        disputedAt: new Date(),
        disputeReason: input.reason.slice(0, 1000),
        disputeEvidence:
          evidenceIds.length > 0
            ? (evidenceIds as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
      },
      select: { id: true },
    });
    await this.notifyAdmins('retail.settlement_disputed', {
      settlementId: settlement.id,
      settlementNo: settlement.settlementNo,
      reason: input.reason,
      evidenceCount: evidenceIds.length,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'settlement.disputed',
      entityType: 'Settlement',
      entityId: settlement.id,
      before: { status: settlement.status },
      after: { status: 'DISPUTED', reason: input.reason, evidenceFileIds: evidenceIds },
    });
    return this.view(updated.id);
  }

  // POST /admin/settlements/:id/approve — posts the revenue/receivable/earning
  // ledger entries exactly once.
  async approve(actor: AccessPayload, settlementId: string, input: ApproveSettlementInput) {
    const settlement = await this.load(settlementId);
    this.assertTransition(settlement, 'APPROVED', actor);
    const result = await this.prisma.$transaction(async (tx) => {
      if (settlement.storeId) await lockRetailStore(tx, settlement.storeId);
      const changed = await tx.settlement.updateMany({
        where: { id: settlement.id, status: settlement.status, updatedAt: settlement.updatedAt },
        data: {
          status: 'APPROVED',
          approvedById: actor.sub,
          approvedAt: new Date(),
          note: input.note?.slice(0, 500) ?? settlement.note,
          debtAmount: settlement.amount,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_SETTLEMENT_STATE', 'Kỳ đối soát vừa được xử lý.');
      }
      let ledgerTransactionId: string | null = null;
      const revenue = new Prisma.Decimal(settlement.salesRevenue);
      if (revenue.gt(0)) {
        const amountDue = new Prisma.Decimal(settlement.amount);
        const earning = new Prisma.Decimal(settlement.retailerEarning);
        const accountCode = this.receivableAccount(settlement);
        const lines = [
          ...(amountDue.gt(0)
            ? [
                {
                  accountCode,
                  accountName: `Phải thu điểm bán ${settlement.storeId ?? settlement.ownerId}`,
                  accountType: 'ASSET' as const,
                  side: 'DEBIT' as const,
                  amount: amountDue,
                },
              ]
            : []),
          ...(earning.gt(0)
            ? [
                {
                  accountCode: 'EXP-RETAILER-SHARE',
                  accountName: 'Khoản điểm bán được hưởng',
                  accountType: 'EXPENSE' as const,
                  side: 'DEBIT' as const,
                  amount: earning,
                },
              ]
            : []),
          {
            accountCode: 'REV-RETAIL-SALES',
            accountName: 'Doanh thu bán giùm',
            accountType: 'REVENUE' as const,
            side: 'CREDIT' as const,
            amount: revenue,
          },
        ];
        const ledger = await this.ledger.post(tx, {
          type: 'SETTLEMENT',
          refType: 'settlement',
          refId: settlement.id,
          currency: settlement.currency,
          createdById: actor.sub,
          note: `Đối soát ${settlement.settlementNo}`,
          idempotencyKey: `settlement:${settlement.id}:approve`,
          lines,
        });
        ledgerTransactionId = ledger.transactionId;
        await tx.settlement.update({
          where: { id: settlement.id },
          data: { ledgerTransactionId },
        });
      }
      return { ledgerTransactionId };
    });

    await this.notifyOwner(settlement, 'retail.settlement_approved', {
      settlementNo: settlement.settlementNo,
      amountDue: Number(settlement.amount).toFixed(2),
      retailerEarning: Number(settlement.retailerEarning).toFixed(2),
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'settlement.approved',
      entityType: 'Settlement',
      entityId: settlement.id,
      before: { status: settlement.status },
      after: {
        status: 'APPROVED',
        ledgerTransactionId: result.ledgerTransactionId,
      },
    });
    return this.view(settlement.id);
  }

  // POST /admin/settlements/:id/pay — the retailer remits the outstanding
  // amount; the cash receipt is posted through the 4B ledger.
  async pay(actor: AccessPayload, settlementId: string, input: PaySettlementInput) {
    const settlement = await this.load(settlementId);
    this.assertTransition(settlement, 'PAID', actor);
    const amountDue = new Prisma.Decimal(settlement.amount);
    const paidAt = input.paidAt ?? new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.settlement.updateMany({
        where: { id: settlement.id, status: settlement.status },
        data: {
          status: 'PAID',
          paidAt,
          debtAmount: new Prisma.Decimal(0),
          paymentTransactionRef: input.transactionRef.slice(0, 100),
          note: input.note?.slice(0, 500) ?? settlement.note,
        },
      });
      if (changed.count === 0) {
        throw this.conflict('INVALID_SETTLEMENT_STATE', 'Kỳ đối soát vừa được xử lý.');
      }
      let paymentLedgerTransactionId: string | null = null;
      if (amountDue.gt(0)) {
        const ledger = await this.ledger.post(tx, {
          type: 'SETTLEMENT',
          refType: 'settlement_payment',
          refId: settlement.id,
          currency: settlement.currency,
          createdById: actor.sub,
          note: `Điểm bán nộp tiền đối soát ${settlement.settlementNo}`,
          idempotencyKey: `settlement:${settlement.id}:pay`,
          lines: [
            {
              accountCode: 'CVC-BANK',
              accountName: 'Tiền gửi ngân hàng CVC',
              accountType: 'ASSET',
              side: 'DEBIT',
              amount: amountDue,
            },
            {
              accountCode: this.receivableAccount(settlement),
              accountName: `Phải thu điểm bán ${settlement.storeId ?? settlement.ownerId}`,
              accountType: 'ASSET',
              side: 'CREDIT',
              amount: amountDue,
            },
          ],
        });
        paymentLedgerTransactionId = ledger.transactionId;
        await tx.settlement.update({
          where: { id: settlement.id },
          data: { paymentLedgerTransactionId },
        });
      }
      return { paymentLedgerTransactionId };
    });

    await this.notifyOwner(settlement, 'retail.settlement_paid', {
      settlementNo: settlement.settlementNo,
      amountDue: amountDue.toFixed(2),
      transactionRef: input.transactionRef,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'settlement.paid',
      entityType: 'Settlement',
      entityId: settlement.id,
      before: { status: settlement.status, debtAmount: settlement.debtAmount.toString() },
      after: {
        status: 'PAID',
        debtAmount: '0',
        transactionRef: input.transactionRef,
        paymentLedgerTransactionId: result.paymentLedgerTransactionId,
      },
    });
    return this.view(settlement.id);
  }

  // Called by P4.45 after a return is approved. Only open settlements (draft or
  // confirmed) are recomputed; approved/paid settlements stay immutable and the
  // return posts its own correcting ledger entry.
  async recomputeForReturn(
    tx: Prisma.TransactionClient,
    storeId: string,
    at: Date,
  ): Promise<string | null> {
    const settlement = await tx.settlement.findFirst({
      where: {
        storeId,
        status: { in: ['DRAFT', 'CONFIRMED_BY_RETAILER', 'PENDING'] },
        periodStart: { lte: at },
        periodEnd: { gte: at },
      },
      select: { id: true },
      orderBy: { periodEnd: 'asc' },
    });
    if (!settlement) return null;
    await this.recompute(tx, settlement.id);
    return settlement.id;
  }

  private async recompute(tx: Prisma.TransactionClient, settlementId: string): Promise<void> {
    const settlement = await tx.settlement.findUniqueOrThrow({ where: { id: settlementId } });
    if (!settlement.storeId) return;
    const figures = await this.computeFigures(
      tx,
      settlement.storeId,
      settlement.periodStart,
      settlement.periodEnd,
    );
    await tx.settlement.update({
      where: { id: settlement.id },
      data: {
        saleCount: figures.saleCount,
        salesRevenue: figures.salesRevenue,
        retailerEarning: figures.retailerEarning,
        returnAmount: figures.returnAmount,
        amount: figures.amountDue,
        debtAmount: figures.amountDue,
      },
    });
  }

  private async computeFigures(
    db: Db,
    storeId: string,
    periodStart: Date,
    periodEnd: Date,
  ): Promise<SettlementFigures> {
    // Attribute refunds to the original sale period, never to the date of the
    // decision. A late refund on a closed period has its own ledger correction.
    const sales = await db.sale.findMany({
      where: {
        storeId,
        status: 'COMPLETED',
        kind: 'SALE',
        soldAt: { gte: periodStart, lte: periodEnd },
      },
      select: {
        id: true,
        totalAmount: true,
        lines: { select: { productId: true, quantity: true, unitPrice: true } },
      },
    });
    const ids = sales.map((sale) => sale.id);
    const lots = await saleLots(db, storeId, ids);
    const returns = await db.retailReturn.findMany({
      where: { storeId, saleId: { in: ids }, status: 'APPROVED', ledgerTransactionId: null },
      orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
      select: {
        saleId: true,
        refundAmount: true,
        resolution: true,
        lines: { select: { productId: true, quantity: true } },
      },
    });
    let netRevenue = new Prisma.Decimal(0);
    let netEarning = new Prisma.Decimal(0);
    let returnAmount = new Prisma.Decimal(0);
    const prices = new Map<string, Prisma.Decimal>();
    for (const sale of sales) {
      netRevenue = netRevenue.plus(sale.totalAmount);
      for (const line of sale.lines) {
        prices.set(sale.id + ':' + line.productId, line.unitPrice);
        for (const part of lots(sale.id, line.productId, 0, line.quantity)) {
          netEarning = netEarning.plus(
            retailUnitShare(line.unitPrice, part.campaign).mul(part.quantity),
          );
        }
      }
    }
    const used = new Map<string, number>();
    for (const row of returns) {
      if (!row.saleId) continue;
      returnAmount = returnAmount.plus(row.refundAmount);
      for (const line of row.lines) {
        const key = row.saleId + ':' + line.productId;
        const skip = used.get(key) ?? 0;
        used.set(key, skip + line.quantity);
        if (row.resolution === 'EXCHANGE') continue;
        const price = prices.get(key);
        if (!price) throw this.conflict('SALE_LINE_MISSING', 'Cần kiểm tra dòng hóa đơn gốc.');
        for (const part of lots(row.saleId, line.productId, skip, line.quantity)) {
          netEarning = netEarning.minus(retailUnitShare(price, part.campaign).mul(part.quantity));
        }
      }
    }
    netRevenue = netRevenue.minus(returnAmount);
    const amountDue = netRevenue.minus(netEarning);
    if (amountDue.lt(0) || netEarning.lt(0))
      throw this.conflict('INVALID_SETTLEMENT_TOTAL', 'Cần kiểm tra lại doanh thu và hàng trả.');
    return {
      saleCount: sales.length,
      salesRevenue: this.money(netRevenue),
      retailerEarning: this.money(netEarning),
      returnAmount: this.money(returnAmount),
      amountDue: this.money(amountDue),
    };
  }

  private assertTransition(settlement: Settlement, to: string, actor: AccessPayload): void {
    const result = settlementTransition({ status: settlement.status as never }, to as never, {
      role: this.actorRole(actor),
    });
    if (!result.ok) {
      if (result.code === 'FORBIDDEN') throw new ForbiddenException(result.message);
      throw this.conflict('INVALID_SETTLEMENT_STATE', result.message);
    }
  }

  private actorRole(actor: AccessPayload): SettlementActorRole {
    if (actor.role === Role.Admin) return 'finance';
    if (actor.role === Role.Sales) return 'sales';
    if (actor.role === Role.Retailer) return 'retailer';
    return 'system';
  }

  private async load(settlementId: string): Promise<Settlement> {
    const settlement = await this.prisma.settlement.findUnique({
      where: { id: settlementId },
    });
    if (!settlement) throw new NotFoundException(SETTLEMENT_NOT_FOUND);
    return settlement;
  }

  private async assertAccess(actor: AccessPayload, settlement: Settlement): Promise<void> {
    if (this.isStaff(actor)) return;
    if (settlement.ownerType === 'retailer' && settlement.ownerId === actor.sub) return;
    if (settlement.storeId) {
      const store = await this.prisma.store.findUnique({
        where: { id: settlement.storeId },
        select: { ownerId: true },
      });
      if (store?.ownerId === actor.sub) return;
    }
    throw new NotFoundException(SETTLEMENT_NOT_FOUND);
  }

  private async loadStore(storeId: string) {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, deletedAt: null, isActive: true },
      select: { id: true, name: true, code: true, ownerId: true },
    });
    if (!store) throw new NotFoundException('Điểm bán không tồn tại hoặc đã ngừng hoạt động.');
    return store;
  }

  private async loadStores(ids: Array<string | null>) {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    const rows = unique.length
      ? await this.prisma.store.findMany({
          where: { id: { in: unique } },
          select: { id: true, name: true, code: true, ownerId: true },
        })
      : [];
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async view(id: string) {
    const settlement = await this.prisma.settlement.findUniqueOrThrow({ where: { id } });
    const stores = await this.loadStores([settlement.storeId]);
    return this.format(settlement, stores.get(settlement.storeId ?? '') ?? null);
  }

  private format(
    settlement: Settlement,
    store: { id: string; name: string; code: string | null; ownerId: string | null } | null,
  ) {
    return {
      id: settlement.id,
      settlementNo: settlement.settlementNo,
      ownerType: settlement.ownerType,
      ownerId: settlement.ownerId,
      storeId: settlement.storeId,
      store: store ? { id: store.id, name: store.name, code: store.code } : null,
      periodStart: settlement.periodStart,
      periodEnd: settlement.periodEnd,
      periodType: settlement.periodType,
      saleCount: settlement.saleCount,
      salesRevenue: Number(settlement.salesRevenue),
      retailerEarning: Number(settlement.retailerEarning),
      returnAmount: Number(settlement.returnAmount),
      amountDue: Number(settlement.amount),
      debtAmount: Number(settlement.debtAmount),
      currency: settlement.currency,
      status: settlement.status,
      confirmedById: settlement.confirmedById,
      confirmedAt: settlement.confirmedAt,
      approvedById: settlement.approvedById,
      approvedAt: settlement.approvedAt,
      paidAt: settlement.paidAt,
      disputedAt: settlement.disputedAt,
      disputeReason: settlement.disputeReason,
      disputeEvidence: Array.isArray(settlement.disputeEvidence)
        ? (settlement.disputeEvidence as string[])
        : [],
      ledgerTransactionId: settlement.ledgerTransactionId,
      paymentLedgerTransactionId: settlement.paymentLedgerTransactionId,
      paymentTransactionRef: settlement.paymentTransactionRef,
      payoutId: settlement.payoutId,
      note: settlement.note,
      createdAt: settlement.createdAt,
      updatedAt: settlement.updatedAt,
    };
  }

  private figuresJson(figures: SettlementFigures) {
    return {
      saleCount: figures.saleCount,
      salesRevenue: figures.salesRevenue.toFixed(2),
      retailerEarning: figures.retailerEarning.toFixed(2),
      returnAmount: figures.returnAmount.toFixed(2),
      amountDue: figures.amountDue.toFixed(2),
    };
  }

  private receivableAccount(settlement: Settlement): string {
    return `CVC-SETTLE-${settlement.storeId ?? settlement.ownerId}`;
  }

  private isStaff(actor: AccessPayload): boolean {
    return STAFF_ROLES.includes(actor.role);
  }

  private money(value: Prisma.Decimal): Prisma.Decimal {
    return new Prisma.Decimal(value.toFixed(2));
  }

  private nextNo(): string {
    return `CVC-STL-${Date.now().toString(36).toUpperCase()}${randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;
  }

  private async notifyOwner(
    settlement: Settlement,
    event: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    if (settlement.storeId) {
      const store = await this.prisma.store.findUnique({
        where: { id: settlement.storeId },
        select: { ownerId: true },
      });
      if (store?.ownerId) {
        await this.notifications.emit(event, store.ownerId, data);
        return;
      }
    }
    if (settlement.ownerType === 'retailer' && settlement.ownerId) {
      await this.notifications.emit(event, settlement.ownerId, data);
    }
  }

  private async notifyAdmins(event: string, data: Record<string, unknown>): Promise<void> {
    let rows = await this.prisma.userRole.findMany({
      where: { role: { in: ['admin_finance', 'admin_super'] } },
      select: { userId: true },
    });
    if (rows.length === 0) {
      rows = await this.prisma.userRole.findMany({
        where: { role: 'admin' },
        select: { userId: true },
      });
    }
    for (const userId of new Set(rows.map((row) => row.userId))) {
      await this.notifications.emit(event, userId, data);
    }
  }

  private conflict(
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ): ConflictException {
    return new ConflictException({ code, message, ...(details ? { details } : {}) });
  }
}
