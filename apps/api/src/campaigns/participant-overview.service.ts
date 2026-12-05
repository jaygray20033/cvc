import { type CampaignUnitEconomics, campaignUnitEconomics, Role } from '@cvc/shared';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ParticipationStatus, Prisma } from '@prisma/client';

import { type AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { type ListOverviewQueryInput } from './participant-overview.dto';

// P4.37 — one page per participation: what the person bought, what left the
// warehouse, what sold, what is still on hand and what CVC still owes them.
// Every figure is checked against the 4D sale rows and the participant's own
// ledger account, so a wrong number shows up as a reconciliation issue instead
// of a silent statement.

const STAFF_ROLES: readonly string[] = [Role.Admin, Role.Sales];
// Only these postings belong to the campaign money of one participant.
const LEDGER_REFS = ['participation_payment', 'participation_refund', 'participation_return'];

type Slot = Prisma.ParticipationGetPayload<{
  select: typeof SLOT_SELECT;
}>;

const SLOT_SELECT = {
  id: true,
  userId: true,
  campaignId: true,
  status: true,
  amountPaid: true,
  unitsBought: true,
  currency: true,
  joinedAt: true,
  signedAt: true,
  paidAt: true,
  user: { select: { email: true, profile: { select: { displayName: true } } } },
  campaign: {
    select: {
      id: true,
      name: true,
      stage: true,
      status: true,
      costPrice: true,
      retailPrice: true,
      logisticsCost: true,
      storageCost: true,
      otherCost: true,
      participantShareRate: true,
      retailerShareRate: true,
      cvcFeeRate: true,
      returnAfterDays: true,
      returnBonusRate: true,
    },
  },
  lines: {
    select: {
      productId: true,
      unitsBought: true,
      unitPrice: true,
      product: { select: { sku: true, name: true } },
    },
    orderBy: { productId: 'asc' as const },
  },
  allocations: {
    where: { status: { not: 'CANCELLED' } },
    select: {
      id: true,
      kind: true,
      status: true,
      allocatedAt: true,
      receivedAt: true,
      store: { select: { id: true, name: true } },
      lines: { select: { productId: true, quantity: true } },
    },
  },
  resaleListings: {
    where: { deletedAt: null },
    select: {
      id: true,
      productId: true,
      storeId: true,
      salePrice: true,
      quantityRemaining: true,
      createdAt: true,
    },
  },
  returnRequests: {
    select: {
      id: true,
      status: true,
      quantity: true,
      goodsValue: true,
      bonusAmount: true,
      shippingFee: true,
      refundAmount: true,
      refundedAt: true,
      createdAt: true,
      lines: { select: { productId: true, quantity: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.ParticipationSelect;

interface Context {
  slot: Slot;
  ownerName: string;
  payments: Array<{
    id: string;
    paymentNo: string;
    referenceCode: string | null;
    amount: Prisma.Decimal;
    status: string;
    createdAt: Date;
  }>;
  saleLines: Array<{
    productId: string;
    quantity: number;
    unitPrice: Prisma.Decimal;
    sale: { id: string; storeId: string; soldAt: Date; totalAmount: Prisma.Decimal };
  }>;
  entries: Array<{
    side: string;
    amount: Prisma.Decimal;
    transaction: {
      id: string;
      refType: string | null;
      refId: string | null;
      postedAt: Date | null;
    };
  }>;
  payouts: Array<{ id: string; amount: Prisma.Decimal; status: string; purposeId: string | null }>;
}

interface GoodsView {
  entitled: number;
  picked: number;
  consigned: number;
  remaining: number;
  unpicked: number;
  soldUnits: number;
  soldFromListings: number;
  returnedUnits: number;
  revenueByProduct: Map<string, number>;
  soldByProduct: Map<string, number>;
  perProduct: Array<{ productId: string; sku: string; name: string; units: number }>;
}

interface TotalsView {
  currency: string;
  paid: number;
  collected: number;
  soldCost: number;
  soldShare: number;
  grossProfit: number;
  profitShare: number;
  returnedValue: number;
  returnedBonus: number;
  returnedShipping: number;
  refunded: number;
  paidOut: number;
  settled: number;
  due: number;
  outstanding: number;
  capitalAtRisk: number;
  holdingValue: number;
}

function num(value: Prisma.Decimal | number | null | undefined): number {
  return value === null || value === undefined ? 0 : Number(value);
}

@Injectable()
export class ParticipantOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  // GET /me/participations/:id/overview
  async overview(actor: AccessPayload, participationId: string) {
    return this.summaryOf(await this.load(actor, participationId));
  }

  // GET /me/participations/:id/settlement — the statement, json or csv.
  async settlement(
    actor: AccessPayload,
    participationId: string,
    query: { format: string; from?: Date; to?: Date },
  ) {
    const ctx = await this.load(actor, participationId);
    const lines = this.statementLines(ctx, query.from, query.to);
    const statement = {
      participationId,
      campaignId: ctx.slot.campaignId,
      campaignName: ctx.slot.campaign.name,
      ownerName: ctx.ownerName,
      currency: ctx.slot.currency,
      periodStart: query.from ?? lines[0]?.at ?? null,
      periodEnd: query.to ?? lines[lines.length - 1]?.at ?? null,
      totals: this.totalsOf(ctx),
      reconciliation: this.reconciliationOf(ctx, this.goodsOf(ctx), this.totalsOf(ctx)),
      lines,
    };
    return query.format === 'csv' ? { ...statement, csv: this.toCsv(statement) } : statement;
  }

  // GET /me/participations — every slot of the caller, with totals.
  async myParticipations(actor: AccessPayload, query: ListOverviewQueryInput) {
    const ids = await this.slotIds({ userId: actor.sub, ...query });
    const rows = await this.rowsOf(actor, ids, query.onlyVariance);
    return this.paged(rows, query);
  }

  // GET /admin/campaigns/:id/participants — the same rows for one lot.
  async campaignOverview(actor: AccessPayload, campaignId: string, query: ListOverviewQueryInput) {
    this.assertStaff(actor);
    const ids = await this.slotIds({ campaignId, ...query });
    const rows = await this.rowsOf(actor, ids, query.onlyVariance);
    return this.paged(rows, query);
  }

  // POST /admin/campaigns/:id/reconcile — the staff sweep: per-person checks
  // plus the lot totals, so an unbalanced lot is visible in one number.
  async reconcileCampaign(actor: AccessPayload, campaignId: string) {
    this.assertStaff(actor);
    const ids = await this.slotIds({ campaignId });
    const rows = await this.rowsOf(actor, ids, false);
    const sum = (pick: (row: (typeof rows)[number]) => number) =>
      rows.reduce((total, row) => total + pick(row), 0);
    return {
      campaignId,
      participants: rows.length,
      matched: rows.filter((row) => row.reconciliation.status === 'MATCHED').length,
      variances: rows
        .filter((row) => row.reconciliation.status !== 'MATCHED')
        .map((row) => ({
          participationId: row.participationId,
          issues: row.reconciliation.issues,
        })),
      totals: {
        paid: sum((row) => row.money.paid),
        collected: sum((row) => row.money.collected),
        soldUnits: sum((row) => row.goods.sold),
        onHand: sum((row) => row.goods.onHand),
        refunded: sum((row) => row.money.refunded),
        outstanding: sum((row) => row.money.outstanding),
      },
    };
  }

  private assertStaff(actor: AccessPayload): void {
    if (!STAFF_ROLES.includes(actor.role)) {
      throw new ForbiddenException('Chỉ admin/sales xem được bảng theo dõi chung.');
    }
  }

  private async slotIds(filter: {
    userId?: string;
    campaignId?: string;
    status?: ParticipationStatus;
  }): Promise<string[]> {
    const rows = await this.prisma.participation.findMany({
      where: {
        ...(filter.userId ? { userId: filter.userId } : {}),
        ...(filter.campaignId ? { campaignId: filter.campaignId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
      },
      select: { id: true },
      orderBy: { joinedAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => row.id);
  }

  private async rowsOf(actor: AccessPayload, ids: string[], onlyVariance: boolean) {
    const rows = [];
    for (const id of ids) {
      const ctx = await this.load(actor, id);
      const goods = this.goodsOf(ctx);
      const totals = this.totalsOf(ctx);
      const reconciliation = this.reconciliationOf(ctx, goods, totals);
      if (onlyVariance && reconciliation.status === 'MATCHED') continue;
      rows.push({
        participationId: ctx.slot.id,
        campaignId: ctx.slot.campaignId,
        campaignName: ctx.slot.campaign.name,
        participant: { id: ctx.slot.userId, name: ctx.ownerName },
        status: ctx.slot.status,
        currency: ctx.slot.currency,
        goods: {
          entitled: goods.entitled,
          picked: goods.picked,
          consigned: goods.consigned,
          sold: goods.soldUnits,
          unsold: goods.remaining,
          unpicked: goods.unpicked,
          returned: goods.returnedUnits,
          onHand: goods.remaining + goods.unpicked,
        },
        money: {
          paid: totals.paid,
          collected: totals.collected,
          profitShare: totals.profitShare,
          refunded: totals.refunded,
          due: totals.due,
          outstanding: totals.outstanding,
        },
        reconciliation: { status: reconciliation.status, issues: reconciliation.issues },
      });
    }
    return rows;
  }

  private paged<T>(
    rows: T[],
    query: ListOverviewQueryInput,
  ): {
    items: T[];
    total: number;
    page: number;
    limit: number;
  } {
    const start = (query.page - 1) * query.limit;
    return {
      items: rows.slice(start, start + query.limit),
      total: rows.length,
      page: query.page,
      limit: query.limit,
    };
  }

  // --------------------------------------------------------------- data load

  private async load(actor: AccessPayload, participationId: string): Promise<Context> {
    const slot = await this.prisma.participation.findUnique({
      where: { id: participationId },
      select: SLOT_SELECT,
    });
    if (!slot) throw new NotFoundException('Lượt tham gia không tồn tại.');
    if (actor.sub !== slot.userId && !STAFF_ROLES.includes(actor.role)) {
      throw new ForbiddenException('Bạn không xem được dữ liệu của người khác.');
    }

    const productIds = slot.lines.map((line) => line.productId);
    const returnIds = slot.returnRequests.map((row) => row.id);
    const payments = await this.prisma.payment.findMany({
      where: { purposeType: 'participation', purposeId: slot.id },
      select: {
        id: true,
        paymentNo: true,
        referenceCode: true,
        amount: true,
        status: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    // 4D is the sales side: only COMPLETED non-reversed SALE rows tied to this
    // lot and to a store this participant shipped to may be attributed to them.
    // When multiple participants consign the same product to the same store,
    // attribute store sales in FIFO order of consigned allocations (participant-tests.mjs #34).
    const storeIds = [
      ...new Set(
        slot.resaleListings
          .map((row) => row.storeId)
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    const saleLines: Context['saleLines'] = [];
    if (storeIds.length > 0 && productIds.length > 0) {
      const [rawSaleLines, peerAllocations] = await Promise.all([
        this.prisma.saleLine.findMany({
          where: {
            productId: { in: productIds },
            sale: {
              campaignId: slot.campaignId,
              storeId: { in: storeIds },
              status: 'COMPLETED',
              kind: 'SALE',
            },
          },
          select: {
            productId: true,
            quantity: true,
            unitPrice: true,
            sale: { select: { id: true, storeId: true, soldAt: true, totalAmount: true } },
          },
          orderBy: [{ sale: { soldAt: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
        }),
        this.prisma.allocation.findMany({
          where: {
            campaignId: slot.campaignId,
            storeId: { in: storeIds },
            kind: 'RESALE',
            status: { not: 'CANCELLED' },
            participationId: { not: null },
          },
          select: {
            id: true,
            storeId: true,
            participationId: true,
            allocatedAt: true,
            lines: {
              where: { productId: { in: productIds } },
              select: { productId: true, quantity: true },
            },
          },
          orderBy: [{ allocatedAt: 'asc' }, { id: 'asc' }],
        }),
      ]);

      // Build FIFO ownership windows per (storeId, productId) across participants.
      const windowsByStoreProduct = new Map<
        string,
        Array<{ participationId: string; start: number; end: number }>
      >();
      const totalsByStoreProduct = new Map<string, Map<string, number>>();
      const orderByStoreProduct = new Map<string, string[]>();

      for (const alloc of peerAllocations) {
        const pid = alloc.participationId;
        if (!pid) continue;
        for (const line of alloc.lines) {
          if (line.quantity <= 0) continue;
          const key = `${alloc.storeId}:${line.productId}`;
          let perSlot = totalsByStoreProduct.get(key);
          if (!perSlot) {
            perSlot = new Map<string, number>();
            totalsByStoreProduct.set(key, perSlot);
          }
          if (!perSlot.has(pid)) {
            const list = orderByStoreProduct.get(key) ?? [];
            list.push(pid);
            orderByStoreProduct.set(key, list);
          }
          perSlot.set(pid, (perSlot.get(pid) ?? 0) + line.quantity);
        }
      }

      for (const [key, order] of orderByStoreProduct) {
        const perSlot = totalsByStoreProduct.get(key)!;
        let cursor = 0;
        const windows: Array<{ participationId: string; start: number; end: number }> = [];
        order.forEach((pid, index) => {
          const cap = perSlot.get(pid) ?? 0;
          const isLast = index === order.length - 1;
          windows.push({
            participationId: pid,
            start: cursor,
            // Last consignor absorbs any unrecorded counter-sale overflow so
            // SALE_UNITS_VARIANCE continues to surface rather than dropping units.
            end: isLast ? Number.POSITIVE_INFINITY : cursor + cap,
          });
          cursor += cap;
        });
        windowsByStoreProduct.set(key, windows);
      }

      const soldCursorByStoreProduct = new Map<string, number>();
      for (const line of rawSaleLines) {
        const key = `${line.sale.storeId}:${line.productId}`;
        const prevCursor = soldCursorByStoreProduct.get(key) ?? 0;
        const nextCursor = prevCursor + line.quantity;
        soldCursorByStoreProduct.set(key, nextCursor);

        const windows = windowsByStoreProduct.get(key);
        if (!windows || windows.length <= 1) {
          // Single consignor (or legacy listing without allocation): attribute full line.
          if (!windows || windows[0]?.participationId === slot.id) {
            saleLines.push(line);
          }
          continue;
        }

        const myWindow = windows.find((w) => w.participationId === slot.id);
        if (!myWindow) continue;
        const overlapStart = Math.max(prevCursor, myWindow.start);
        const overlapEnd = Math.min(nextCursor, myWindow.end);
        const myQty = Math.max(0, overlapEnd - overlapStart);
        if (myQty > 0) {
          saleLines.push({
            ...line,
            quantity: myQty,
            sale: {
              ...line.sale,
              totalAmount: line.unitPrice.mul(myQty),
            },
          });
        }
      }
    }

    const entries = await this.prisma.ledgerEntry.findMany({
      where: {
        account: { code: `CUS-${slot.userId}` },
        transaction: {
          refType: { in: LEDGER_REFS },
          OR: [
            { refType: 'participation_payment', refId: { in: payments.map((row) => row.id) } },
            { refType: 'participation_refund', refId: slot.id },
            { refType: 'participation_return', refId: { in: returnIds } },
          ],
        },
      },
      select: {
        side: true,
        amount: true,
        transaction: { select: { id: true, refType: true, refId: true, postedAt: true } },
      },
      orderBy: { transaction: { postedAt: 'asc' } },
    });

    const payouts = await this.prisma.payout.findMany({
      where: {
        payeeType: 'participant',
        payeeId: slot.userId,
        purposeType: 'return_request',
        purposeId: { in: returnIds },
      },
      select: { id: true, amount: true, status: true, purposeId: true },
    });

    return {
      slot,
      payments,
      saleLines,
      entries,
      payouts,
      ownerName: slot.user.profile?.displayName || slot.user.email,
    };
  }

  // ------------------------------------------------------------------ maths

  private unitEconomics(ctx: Context): CampaignUnitEconomics {
    const c = ctx.slot.campaign;
    return campaignUnitEconomics({
      costPrice: num(c.costPrice),
      retailPrice: num(c.retailPrice),
      logisticsCost: num(c.logisticsCost),
      storageCost: num(c.storageCost),
      otherCost: num(c.otherCost),
      participantShareRate: num(c.participantShareRate),
      retailerShareRate: num(c.retailerShareRate),
      cvcFeeRate: num(c.cvcFeeRate),
    });
  }

  private goodsOf(ctx: Context): GoodsView {
    const sold = new Map<string, number>();
    const revenueByProduct = new Map<string, number>();
    for (const line of ctx.saleLines) {
      sold.set(line.productId, (sold.get(line.productId) ?? 0) + line.quantity);
      revenueByProduct.set(
        line.productId,
        (revenueByProduct.get(line.productId) ?? 0) + line.quantity * num(line.unitPrice),
      );
    }
    const returnedByProduct = new Map<string, number>();
    for (const req of ctx.slot.returnRequests) {
      if (req.status !== 'REFUNDED') continue;
      for (const line of req.lines) {
        returnedByProduct.set(
          line.productId,
          (returnedByProduct.get(line.productId) ?? 0) + line.quantity,
        );
      }
    }
    const issuedUnits = (kind: string) =>
      ctx.slot.allocations
        .filter((allocation) => allocation.kind === kind)
        .reduce(
          (sum, allocation) => sum + allocation.lines.reduce((s, line) => s + line.quantity, 0),
          0,
        );
    const picked = issuedUnits('PICKUP');
    const consigned = issuedUnits('RESALE');
    const remaining = ctx.slot.resaleListings.reduce((sum, row) => sum + row.quantityRemaining, 0);
    const entitled = ctx.slot.lines.reduce((sum, line) => sum + line.unitsBought, 0);
    // A counter sale is the source of truth once 4D lands; until then the
    // listing shrink is the only record, so both are kept and compared.
    const soldUnits = [...sold.values()].reduce((sum, value) => sum + value, 0);
    return {
      entitled,
      picked,
      consigned,
      remaining,
      unpicked: Math.max(0, entitled - picked - consigned),
      soldUnits,
      soldFromListings: consigned - remaining,
      returnedUnits: [...returnedByProduct.values()].reduce((sum, value) => sum + value, 0),
      revenueByProduct,
      soldByProduct: sold,
      perProduct: ctx.slot.lines.map((line) => ({
        productId: line.productId,
        sku: line.product.sku,
        name: line.product.name,
        units: line.unitsBought,
      })),
    };
  }

  private totalsOf(ctx: Context): TotalsView {
    const goods = this.goodsOf(ctx);
    const unit = this.unitEconomics(ctx);
    const costOf = (productId: string) =>
      num(ctx.slot.lines.find((line) => line.productId === productId)?.unitPrice ?? 0);

    let soldCost = 0;
    let soldShare = 0;
    for (const [productId, quantity] of goods.soldByProduct) {
      soldCost += quantity * costOf(productId);
      soldShare += quantity * unit.participantShare;
    }
    const refundedRows = ctx.slot.returnRequests.filter((row) => row.status === 'REFUNDED');
    const returnedValue = refundedRows.reduce((sum, row) => sum + num(row.goodsValue), 0);
    const returnedBonus = refundedRows.reduce((sum, row) => sum + num(row.bonusAmount), 0);
    const returnedShipping = refundedRows.reduce((sum, row) => sum + num(row.shippingFee), 0);
    const refunded = refundedRows.reduce((sum, row) => sum + num(row.refundAmount), 0);
    const paidOut = ctx.payouts
      .filter((row) => row.status === 'COMPLETED')
      .reduce((sum, row) => sum + num(row.amount), 0);

    // Capital comes back when a unit sells, plus the share on that unit; a
    // returned unit is bought back at value + bonus, minus the way-back
    // shipping the person agreed to pay (D5).
    const due = soldCost + soldShare + returnedValue + returnedBonus - returnedShipping;
    const settled = Math.max(refunded, paidOut);
    return {
      currency: ctx.slot.currency,
      paid: num(ctx.slot.amountPaid),
      collected: [...goods.revenueByProduct.values()].reduce((sum, value) => sum + value, 0),
      soldCost,
      soldShare,
      grossProfit: [...goods.revenueByProduct.values()].reduce((s, v) => s + v, 0) - soldCost,
      profitShare: soldShare,
      returnedValue,
      returnedBonus,
      returnedShipping,
      refunded,
      paidOut,
      settled,
      due,
      outstanding: due - settled,
      capitalAtRisk: goods.unpicked * unit.costPrice,
      holdingValue: goods.remaining * unit.costPrice,
    };
  }

  // The checks the DoD asks for: units vs 4D, money vs the ledger.
  private reconciliationOf(ctx: Context, goods: GoodsView, totals: TotalsView) {
    const issues: string[] = [];
    const debits = ctx.entries
      .filter((entry) => entry.side === 'DEBIT')
      .reduce((sum, entry) => sum + num(entry.amount), 0);
    const credits = ctx.entries
      .filter((entry) => entry.side === 'CREDIT')
      .reduce((sum, entry) => sum + num(entry.amount), 0);
    const ledgerBalance = credits - debits;
    // Only the goods value runs through the participant account; the bonus is
    // booked as an expense, so it must not be expected here.
    const expectedBalance = totals.paid - totals.returnedValue;

    if (goods.soldUnits !== goods.soldFromListings) issues.push('SALE_UNITS_VARIANCE');
    if (Math.abs(ledgerBalance - expectedBalance) > 0.005) issues.push('LEDGER_BALANCE_MISMATCH');
    if (totals.refunded > 0 && Math.abs(totals.refunded - totals.paidOut) > 0.005) {
      issues.push('RETURN_PAYOUT_MISMATCH');
    }
    const saleAmount = ctx.saleLines.reduce(
      (sum, row) => sum + row.quantity * num(row.unitPrice),
      0,
    );
    return {
      status: issues.length === 0 ? 'MATCHED' : 'VARIANCE',
      issues,
      sale: {
        rows: ctx.saleLines.length,
        units: goods.soldUnits,
        unitsFromListings: goods.soldFromListings,
        varianceUnits: goods.soldUnits - goods.soldFromListings,
        amount: saleAmount,
        varianceAmount: saleAmount - totals.collected,
      },
      ledger: {
        accountCode: `CUS-${ctx.slot.userId}`,
        transactions: new Set(ctx.entries.map((entry) => entry.transaction.id)).size,
        debits,
        credits,
        balance: ledgerBalance,
        expectedBalance,
      },
      payout: { records: ctx.payouts.length, completed: totals.paidOut, refunded: totals.refunded },
    };
  }

  private summaryOf(ctx: Context) {
    const goods = this.goodsOf(ctx);
    const totals = this.totalsOf(ctx);
    const unit = this.unitEconomics(ctx);
    const byStore = new Map<string, { storeId: string; storeName: string; units: number }>();
    for (const allocation of ctx.slot.allocations) {
      const units = allocation.lines.reduce((sum, line) => sum + line.quantity, 0);
      const key = allocation.store.id;
      const current = byStore.get(key) ?? {
        storeId: key,
        storeName: allocation.store.name,
        units: 0,
      };
      byStore.set(key, { ...current, units: current.units + units });
    }
    return {
      participationId: ctx.slot.id,
      campaignId: ctx.slot.campaignId,
      campaignName: ctx.slot.campaign.name,
      status: ctx.slot.status,
      currency: ctx.slot.currency,
      joinedAt: ctx.slot.joinedAt,
      signedAt: ctx.slot.signedAt,
      paidAt: ctx.slot.paidAt,
      params: {
        costPrice: unit.costPrice,
        retailPrice: unit.revenue,
        participantShareRate: num(ctx.slot.campaign.participantShareRate),
        retailerShareRate: num(ctx.slot.campaign.retailerShareRate),
        cvcFeeRate: num(ctx.slot.campaign.cvcFeeRate),
        returnAfterDays: ctx.slot.campaign.returnAfterDays,
        returnBonusRate: num(ctx.slot.campaign.returnBonusRate),
        participantSharePerUnit: unit.participantShare,
      },
      goods: {
        bought: ctx.slot.unitsBought,
        entitled: goods.entitled,
        picked: goods.picked,
        consigned: goods.consigned,
        sold: goods.soldUnits,
        unsold: goods.remaining,
        unpicked: goods.unpicked,
        returned: goods.returnedUnits,
        onHand: goods.remaining + goods.unpicked,
        byProduct: goods.perProduct,
        byStore: [...byStore.values()],
      },
      money: {
        paid: totals.paid,
        collected: totals.collected,
        soldCost: totals.soldCost,
        grossProfit: totals.grossProfit,
        profitShare: totals.profitShare,
        returnedValue: totals.returnedValue,
        returnedBonus: totals.returnedBonus,
        returnedShipping: totals.returnedShipping,
        refunded: totals.refunded,
        settled: totals.settled,
        due: totals.due,
        outstanding: totals.outstanding,
        capitalAtRisk: totals.capitalAtRisk,
        holdingValue: totals.holdingValue,
      },
      returns: ctx.slot.returnRequests.map((row) => ({
        id: row.id,
        status: row.status,
        quantity: row.quantity,
        refundAmount: num(row.refundAmount),
        shippingFee: num(row.shippingFee),
        refundedAt: row.refundedAt,
      })),
      reconciliation: this.reconciliationOf(ctx, goods, totals),
    };
  }

  private statementLines(ctx: Context, from?: Date, to?: Date) {
    const rows: Array<{
      at: Date | null;
      type: string;
      refId: string;
      label: string;
      units: number;
      amount: number;
      direction: 'in' | 'out' | 'move';
    }> = [];
    const keep = (at: Date | null) =>
      (!from || (at !== null && at >= from)) && (!to || (at !== null && at <= to));

    for (const payment of ctx.payments) {
      if (!keep(payment.createdAt)) continue;
      rows.push({
        at: payment.createdAt,
        type: 'payment',
        refId: payment.id,
        label: `Nộp tiền lô ${payment.paymentNo}`,
        units: 0,
        amount: num(payment.amount),
        direction: 'in',
      });
    }
    for (const allocation of ctx.slot.allocations) {
      const at = allocation.receivedAt ?? allocation.allocatedAt;
      if (!keep(at)) continue;
      rows.push({
        at,
        type: 'goods_out',
        refId: allocation.id,
        label:
          allocation.kind === 'PICKUP'
            ? `Nhận hàng tại ${allocation.store.name}`
            : `Gửi bán giùm tại ${allocation.store.name}`,
        units: allocation.lines.reduce((sum, line) => sum + line.quantity, 0),
        amount: 0,
        direction: 'move',
      });
    }
    for (const line of ctx.saleLines) {
      if (!keep(line.sale.soldAt)) continue;
      rows.push({
        at: line.sale.soldAt,
        type: 'sale',
        refId: line.sale.id,
        label: `Bán ${line.quantity} đơn vị`,
        units: line.quantity,
        amount: line.quantity * num(line.unitPrice),
        direction: 'in',
      });
    }
    for (const req of ctx.slot.returnRequests) {
      if (req.status !== 'REFUNDED') continue;
      const at = req.refundedAt ?? req.createdAt;
      if (!keep(at)) continue;
      rows.push({
        at,
        type: 'return',
        refId: req.id,
        label: `Hoàn hàng ${req.quantity} đơn vị (giá trị + hỗ trợ)`,
        units: req.quantity,
        amount: num(req.refundAmount),
        direction: 'out',
      });
    }
    for (const entry of ctx.entries) {
      if (!entry.transaction.refType) continue;
      const at = entry.transaction.postedAt;
      if (!keep(at)) continue;
      rows.push({
        at,
        type: `ledger_${entry.transaction.refType}`,
        refId: entry.transaction.id,
        label: `Bút toán ${entry.side === 'DEBIT' ? 'Nợ' : 'Có'} tài khoản của bạn`,
        units: 0,
        amount: num(entry.amount),
        direction: entry.side === 'DEBIT' ? 'out' : 'in',
      });
    }
    return rows.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
  }

  private toCsv(statement: {
    participationId: string;
    totals: TotalsView;
    lines: Array<{
      at: Date | null;
      type: string;
      refId: string;
      label: string;
      units: number;
      amount: number;
      direction: string;
    }>;
  }): string {
    const header = 'date,type,reference,label,units,amount,direction';
    const body = statement.lines.map((line) =>
      [
        line.at ? line.at.toISOString() : '',
        line.type,
        line.refId,
        `"${line.label.replace(/"/g, '""')}"`,
        line.units,
        line.amount,
        line.direction,
      ].join(','),
    );
    const totals = Object.entries(statement.totals)
      .filter(([, value]) => typeof value === 'number')
      .map(([key, value]) => `,,total,${key},,${String(value)},`);
    return [`statement,${statement.participationId}`, header, ...body, ...totals].join('\n');
  }
}
