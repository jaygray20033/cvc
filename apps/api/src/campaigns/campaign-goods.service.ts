import {
  type CampaignEconomicsParams,
  campaignUnitEconomics,
  type GoodsLotSplit,
  Role,
  splitLotGoods,
} from '@cvc/shared';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { MovementType, Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ReceiveGoodsInput } from './campaigns.dto';
import type { PickupGoodsInput, SendToResaleInput } from './participations.dto';

// P4.35 — goods intake, the per-participant split and the two ways a
// participant can take their share (collect it, or consign it to a store).
// Stock only moves through InventoryMovement; a movement row is never updated
// (DB trigger), so every hand-over is an auditable pair of entries.
const PAID_STATUSES = ['PAID', 'ACTIVE', 'CONFIRMED', 'COMPLETED'];
const INTAKE_STAGES = ['PRODUCTION', 'QC', 'SHIPPING', 'WAREHOUSE', 'DISTRIBUTION'];
const HANDOVER_STAGES = ['WAREHOUSE', 'DISTRIBUTION'];

type Db = Prisma.TransactionClient | PrismaService;

interface SlotRow {
  id: string;
  userId: string;
  campaignId: string;
  status: string;
  lines: Array<{
    productId: string;
    unitsBought: number;
    product?: { sku: string; name: string };
  }>;
  campaign: {
    id: string;
    name: string;
    stage: string;
    status: string;
    currency: string;
    costPrice: Prisma.Decimal;
    retailPrice: Prisma.Decimal;
    logisticsCost: Prisma.Decimal | null;
    storageCost: Prisma.Decimal | null;
    otherCost: Prisma.Decimal | null;
    participantShareRate: Prisma.Decimal;
    retailerShareRate: Prisma.Decimal;
    cvcFeeRate: Prisma.Decimal;
  };
}

@Injectable()
export class CampaignGoodsService {
  private readonly logger = new Logger(CampaignGoodsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------- inbound stock (P4.35)

  // POST /admin/campaigns/:id/receive-goods
  async receive(actor: AccessPayload, campaignId: string, input: ReceiveGoodsInput) {
    const campaign = await this.loadCampaign(campaignId);
    if (!INTAKE_STAGES.includes(campaign.stage)) {
      throw this.conflict(
        'STAGE_NO_INTAKE',
        `Chỉ nhận hàng từ giai đoạn sản xuất trở đi (lô đang ở ${campaign.stage}).`,
      );
    }
    const storeId = input.storeId ?? null;
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, campaignId);
      const rows: Array<{ productId: string; lotId: string; quantity: number }> = [];
      for (const item of input.items) {
        const product = await tx.product.findFirst({
          where: { id: item.productId, deletedAt: null },
          select: { id: true, sku: true, name: true },
        });
        if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
        const lot = await this.ensureLot(tx, product, campaignId, item);
        const quantity = item.quantity;
        await this.move(tx, {
          lotId: lot.id,
          storeId,
          type: MovementType.RECEIVE,
          quantity,
          referenceType: 'campaign',
          referenceId: campaignId,
          note: input.note ?? 'Nhập kho lô mua hộ',
          actorId: actor.sub,
        });
        rows.push({ productId: product.id, lotId: lot.id, quantity });
      }
      const total = rows.reduce((sum, row) => sum + row.quantity, 0);
      await tx.campaignStageLog.create({
        data: {
          campaignId,
          stage: campaign.stage,
          actorId: actor.sub,
          note: `Nhận kho ${total} sản phẩm (${rows.length} mã)${
            storeId ? ', chuyển về cửa hàng' : ', nhập kho trung tâm'
          }.`,
        },
      });
      return rows;
    });

    await this.notifyParticipants(campaignId, 'campaign.goods_received', {
      campaignName: campaign.name,
      items: result.length,
    });
    this.logger.log({ campaignId, actor: actor.sub, received: result.length }, 'goods received');
    return this.inventoryView(campaignId);
  }

  // GET /admin/campaigns/:id/inventory — planned vs inbound vs handed out.
  async inventoryView(campaignId: string) {
    const campaign = await this.loadCampaign(campaignId);
    const [lines, onHand, receivedByLot, handedOut, entitlements] = await Promise.all([
      this.prisma.campaignLine.findMany({
        where: { campaignId },
        include: { product: { select: { sku: true, name: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.centralStock(this.prisma, campaignId),
      this.receivedByProduct(this.prisma, campaignId),
      this.handedOutByProduct(this.prisma, campaignId),
      this.entitledByProduct(this.prisma, campaignId),
    ]);
    const products = lines.map((line) => {
      const received = receivedByLot[line.productId] ?? 0;
      const onHandQty = onHand[line.productId] ?? 0;
      const entitledQty = entitlements[line.productId] ?? 0;
      const handedOutQty = handedOut[line.productId] ?? 0;
      return {
        productId: line.productId,
        sku: line.product.sku,
        name: line.product.name,
        plannedQty: line.plannedQty,
        receivedQty: received,
        onHandQty,
        entitledQty,
        handedOutQty,
        // Inbound minus what participants are entitled to: stays with CVC.
        cvcReserveQty: Math.max(0, onHandQty + handedOutQty - entitledQty),
        shortVsPlanned: Math.max(0, line.plannedQty - received),
      };
    });
    const totals = products.reduce(
      (acc, row) => ({
        planned: acc.planned + row.plannedQty,
        received: acc.received + row.receivedQty,
        onHand: acc.onHand + row.onHandQty,
        entitled: acc.entitled + row.entitledQty,
        handedOut: acc.handedOut + row.handedOutQty,
        reserve: acc.reserve + row.cvcReserveQty,
      }),
      { planned: 0, received: 0, onHand: 0, entitled: 0, handedOut: 0, reserve: 0 },
    );
    return {
      campaignId,
      campaignName: campaign.name,
      stage: campaign.stage,
      products,
      totals,
    };
  }

  // True once the lot has anything in the central warehouse to hand out.
  async hasInbound(campaignId: string, db: Db = this.prisma): Promise<boolean> {
    const stock = await this.centralStock(db, campaignId);
    return Object.values(stock).some((quantity) => quantity > 0);
  }

  // ------------------------------------------------ the per-participant split

  // Runs inside the WAREHOUSE -> DISTRIBUTION move (P4.34) and again on read,
  // so a lot that was already split is never split twice.
  async distribute(
    db: Prisma.TransactionClient,
    campaignId: string,
    actorId: string | null,
  ): Promise<{ split: GoodsLotSplit; created: boolean }> {
    const participants = await db.participation.findMany({
      where: { campaignId, status: { in: ['PAID', 'ACTIVE', 'CONFIRMED', 'COMPLETED'] } },
      select: { id: true, unitsBought: true },
      orderBy: { joinedAt: 'asc' },
    });
    const ids = participants.map((row) => row.id);
    const existing = ids.length
      ? await db.participationLine.findMany({
          where: { participationId: { in: ids } },
          select: { participationId: true, productId: true, unitsBought: true },
        })
      : [];
    if (existing.length > 0) {
      return { split: this.splitFromLines(existing, participants), created: false };
    }

    const campaign = await db.campaign.findUniqueOrThrow({
      where: { id: campaignId },
      select: {
        id: true,
        name: true,
        costPrice: true,
        currency: true,
        lines: { select: { productId: true, plannedQty: true, unitPrice: true } },
      },
    });
    const onHand = await this.centralStock(db, campaignId);
    const priceOf = new Map(
      campaign.lines.map((line) => [
        line.productId,
        line.unitPrice ? this.toNumber(line.unitPrice) : this.toNumber(campaign.costPrice),
      ]),
    );
    const productIds = new Set([
      ...campaign.lines.map((line) => line.productId),
      ...Object.keys(onHand),
    ]);
    const plannedOf = new Map(campaign.lines.map((line) => [line.productId, line.plannedQty]));
    const products = [...productIds].map((productId) => ({
      productId,
      plannedQty: plannedOf.get(productId) ?? 0,
      inboundQty: onHand[productId] ?? 0,
    }));
    const split = splitLotGoods(
      products,
      participants.map((row) => ({ participationId: row.id, unitsBought: row.unitsBought })),
    );
    const creates = split.byParticipant.flatMap((row) =>
      Object.entries(row.quantities)
        .filter(([, quantity]) => quantity > 0)
        .map(([productId, quantity]) => ({
          participationId: row.participationId,
          productId,
          unitsBought: quantity,
          unitPrice: new Prisma.Decimal(priceOf.get(productId) ?? 0),
          currency: campaign.currency,
        })),
    );
    if (creates.length > 0) {
      await db.participationLine.createMany({ data: creates });
    }
    await db.campaignStageLog.create({
      data: {
        campaignId,
        stage: 'DISTRIBUTION',
        actorId,
        note: `Chia hàng cho ${split.byParticipant.filter((p) => p.total > 0).length} người: ${
          split.allocatedTotal
        } sản phẩm, giữ lại ${split.reserveTotal} cho CVC (nhập kho ${split.inboundTotal}).`,
      },
    });
    return { split, created: true };
  }

  // ------------------------------------------------------------- participant

  // GET /me/participations/:id/goods
  async myGoods(actor: AccessPayload, participationId: string) {
    const slot = await this.loadSlot(participationId);
    this.assertOwnerOrStaff(actor, slot);
    const used = await this.usedLines(this.prisma, participationId);
    const listings = await this.prisma.resaleListing.findMany({
      where: { participationId, deletedAt: null },
      select: {
        id: true,
        productId: true,
        storeId: true,
        salePrice: true,
        quantityRemaining: true,
        isActive: true,
        store: { select: { name: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const allocations = await this.prisma.allocation.findMany({
      where: { participationId },
      select: {
        id: true,
        kind: true,
        status: true,
        allocatedAt: true,
        receivedAt: true,
        store: { select: { id: true, name: true } },
        lines: { select: { productId: true, quantity: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const entitlement = new Map(
      slot.lines.map((line) => [line.productId, line.unitsBought] as const),
    );
    const productMeta = new Map(
      slot.lines.map(
        (line) =>
          [
            line.productId,
            { sku: line.product?.sku ?? '', name: line.product?.name ?? line.productId },
          ] as const,
      ),
    );
    const usedMap = new Map(used.map((row) => [row.productId, row.quantity] as const));
    const products = [...entitlement.keys()].map((productId) => {
      const entitled = entitlement.get(productId) ?? 0;
      const taken = usedMap.get(productId) ?? 0;
      const meta = productMeta.get(productId);
      return {
        productId,
        sku: meta?.sku ?? '',
        name: meta?.name ?? productId,
        entitled,
        handedOut: taken,
        remaining: Math.max(0, entitled - taken),
      };
    });
    const handedOutTotal = products.reduce((sum, row) => sum + row.handedOut, 0);
    return {
      participationId,
      campaignId: slot.campaignId,
      campaignName: slot.campaign.name,
      stage: slot.campaign.stage,
      status: slot.status,
      splitReady: slot.lines.length > 0,
      canPickup: this.pickupBlockedReason(actor, slot, products) === null,
      blockedReason: this.pickupBlockedReason(actor, slot, products),
      hasPickup: allocations.some((row) => row.kind === 'PICKUP' && row.status !== 'CANCELLED'),
      entitlement: products,
      totals: {
        entitled: products.reduce((sum, row) => sum + row.entitled, 0),
        handedOut: handedOutTotal,
        remaining: products.reduce((sum, row) => sum + row.remaining, 0),
      },
      allocations,
      listings: listings.map((listing) => ({
        ...listing,
        salePrice: this.toNumber(listing.salePrice),
      })),
    };
  }

  // POST /me/participations/:id/pickup — one-shot, whole remaining share.
  async pickup(actor: AccessPayload, participationId: string, input: PickupGoodsInput) {
    const slot = await this.loadSlot(participationId);
    if (slot.userId !== actor.sub && actor.role !== Role.Admin) {
      throw new ForbiddenException('Chỉ người tham gia mới nhận phần hàng của mình.');
    }
    const blocked = this.pickupBlockedReason(actor, slot, []);
    if (blocked) throw this.conflict('GOODS_NOT_READY', blocked);

    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, slot.campaignId);
      const dup = await tx.allocation.findFirst({
        where: { participationId, kind: 'PICKUP', status: { not: 'CANCELLED' } },
        select: { id: true },
      });
      if (dup) {
        throw this.conflict(
          'GOODS_ALREADY_PICKED',
          'Bạn đã nhận phần hàng này rồi, không nhận lại được nữa.',
        );
      }
      const remaining = await this.remainingLines(tx, participationId);
      if (remaining.length === 0) {
        throw this.conflict('GOODS_ALREADY_PICKED', 'Phần hàng của bạn đã được giao hết.');
      }
      const store = await tx.store.findFirst({
        where: { id: input.storeId, deletedAt: null, isActive: true },
        select: { id: true, name: true },
      });
      if (!store) throw new NotFoundException('Điểm nhận hàng không tồn tại.');
      const allocation = await this.handOut(tx, {
        slot,
        storeId: store.id,
        kind: 'PICKUP',
        lines: remaining,
        actorId: actor.sub,
        note: [
          `Người tham gia tự nhận hàng tại ${store.name}`,
          input.scheduledAt ? `hẹn ${input.scheduledAt.toISOString()}` : '',
          input.note ?? '',
        ]
          .filter(Boolean)
          .join(' — '),
        receivedAt: new Date(),
      });
      return { allocation, store };
    });

    await this.notifications.emit('participation.goods_picked', slot.userId, {
      campaignName: slot.campaign.name,
      storeName: result.store.name,
      items: result.allocation.total,
    });
    this.logger.log(
      { participationId, allocationId: result.allocation.id, items: result.allocation.total },
      'goods picked up',
    );
    return {
      allocationId: result.allocation.id,
      storeId: result.store.id,
      storeName: result.store.name,
      items: result.allocation.total,
      status: 'RECEIVED' as const,
    };
  }

  // POST /me/participations/:id/send-to-resale — consign to a store (bán giùm).
  async sendToResale(actor: AccessPayload, participationId: string, input: SendToResaleInput) {
    const slot = await this.loadSlot(participationId);
    if (slot.userId !== actor.sub && actor.role !== Role.Admin) {
      throw new ForbiddenException('Chỉ người tham gia mới xếp hàng bán giùm của mình.');
    }
    const blocked = this.pickupBlockedReason(actor, slot, []);
    if (blocked) throw this.conflict('GOODS_NOT_READY', blocked);

    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, slot.campaignId);
      const store = await tx.store.findFirst({
        where: { id: input.storeId, deletedAt: null, isActive: true },
        select: { id: true, name: true },
      });
      if (!store) throw new NotFoundException('Cửa hàng không tồn tại.');
      const remaining = await this.remainingLines(tx, participationId);
      const lines = input.items
        ? this.clipToRemaining(input.items, remaining)
        : remaining.map((row) => ({ productId: row.productId, quantity: row.quantity }));
      if (lines.length === 0) {
        throw this.conflict('NOTHING_TO_CONSIGN', 'Phần hàng của bạn đã được đưa hết đi bán.');
      }
      const share = this.unitRetailShare(slot.campaign);
      const allocation = await this.handOut(tx, {
        slot,
        storeId: store.id,
        kind: 'RESALE',
        lines,
        actorId: actor.sub,
        note: `Gửi bán giùm tại ${store.name}`,
        receivedAt: null,
      });
      const listings = [];
      for (const line of allocation.lines) {
        const lot = await tx.inventoryLot.findFirst({
          where: { productId: line.productId, campaignId: slot.campaignId },
          select: { id: true },
        });
        listings.push(
          await tx.resaleListing.create({
            data: {
              campaignId: slot.campaignId,
              participationId,
              productId: line.productId,
              lotId: lot?.id ?? null,
              storeId: store.id,
              title: input.title ?? `${slot.campaign.name} — ${line.productName}`,
              salePrice: this.toNumber(slot.campaign.retailPrice),
              retailerShareAmount: share,
              currency: slot.campaign.currency,
              quantityRemaining: line.quantity,
              isActive: true,
            },
            select: { id: true, productId: true, quantityRemaining: true, salePrice: true },
          }),
        );
      }
      return { allocation, store, listings };
    });

    await this.notifications.emit('participation.goods_to_resale', slot.userId, {
      campaignName: slot.campaign.name,
      storeName: result.store.name,
      items: result.allocation.total,
    });
    return {
      allocationId: result.allocation.id,
      storeId: result.store.id,
      storeName: result.store.name,
      items: result.allocation.total,
      listings: result.listings.map((listing) => ({
        ...listing,
        salePrice: this.toNumber(listing.salePrice),
      })),
    };
  }

  // ---------------------------------------------------------------- internals

  // P4.36 — the reverse hand-over: goods come back from a participant, so the
  // store they were handed to loses them and the CVC warehouse gains them.
  async takeBack(
    tx: Prisma.TransactionClient,
    opts: {
      campaignId: string;
      storeId: string;
      referenceId: string;
      actorId: string;
      lines: Array<{ productId: string; quantity: number }>;
      note: string;
    },
  ): Promise<number> {
    let total = 0;
    for (const line of opts.lines) {
      const lot = await tx.inventoryLot.findFirst({
        where: { productId: line.productId, campaignId: opts.campaignId },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!lot) throw this.conflict('LOT_NOT_FOUND', 'Chưa có lô kho cho mặt hàng này.');
      await this.move(tx, {
        lotId: lot.id,
        storeId: opts.storeId,
        type: MovementType.TRANSFER_OUT,
        quantity: -line.quantity,
        referenceType: 'return_request',
        referenceId: opts.referenceId,
        note: opts.note,
        actorId: opts.actorId,
      });
      await this.move(tx, {
        lotId: lot.id,
        storeId: null,
        type: MovementType.RETURN,
        quantity: line.quantity,
        referenceType: 'return_request',
        referenceId: opts.referenceId,
        note: opts.note,
        actorId: opts.actorId,
      });
      total += line.quantity;
    }
    return total;
  }

  private async loadCampaign(campaignId: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, deletedAt: null },
      select: { id: true, name: true, stage: true, status: true, currency: true },
    });
    if (!campaign) throw new NotFoundException('Lô hàng không tồn tại.');
    if (campaign.status === 'DRAFT') {
      throw this.conflict('CAMPAIGN_NOT_PUBLISHED', 'Lô chưa được công bố.');
    }
    return campaign;
  }

  async listActiveStores() {
    const items = await this.prisma.store.findMany({
      where: { isActive: true, deletedAt: null },
      select: { id: true, code: true, name: true, address: true, province: true },
      orderBy: [{ name: 'asc' }],
    });
    return { items };
  }

  private async loadSlot(participationId: string): Promise<SlotRow> {
    const row = await this.prisma.participation.findUnique({
      where: { id: participationId },
      select: {
        id: true,
        userId: true,
        campaignId: true,
        status: true,
        lines: {
          select: {
            productId: true,
            unitsBought: true,
            product: { select: { sku: true, name: true } },
          },
          orderBy: { productId: 'asc' },
        },
        campaign: {
          select: {
            id: true,
            name: true,
            stage: true,
            status: true,
            currency: true,
            costPrice: true,
            retailPrice: true,
            logisticsCost: true,
            storageCost: true,
            otherCost: true,
            participantShareRate: true,
            retailerShareRate: true,
            cvcFeeRate: true,
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Lượt tham gia không tồn tại.');
    return row as unknown as SlotRow;
  }

  private assertOwnerOrStaff(actor: AccessPayload, slot: SlotRow): void {
    if (slot.userId === actor.sub) return;
    if ([Role.Admin, Role.Sales].includes(actor.role as Role)) return;
    throw new ForbiddenException('Bạn không xem được phần hàng này.');
  }

  // Why the participant cannot take goods yet (null = ready).
  private pickupBlockedReason(
    actor: AccessPayload,
    slot: SlotRow,
    products: Array<{ remaining: number }>,
  ): string | null {
    if (slot.userId !== actor.sub && actor.role !== Role.Admin) {
      return 'Chỉ người tham gia mới thao tác phần hàng của mình.';
    }
    if (!PAID_STATUSES.includes(slot.status)) {
      return 'Lượt tham gia chưa được thanh toán nên chưa có phần hàng.';
    }
    if (!HANDOVER_STAGES.includes(slot.campaign.stage)) {
      return `Lô chưa tới giai đoạn phân phối (đang ở ${slot.campaign.stage}).`;
    }
    if (slot.lines.length === 0) {
      return 'Chưa có kết quả chia hàng cho lô này.';
    }
    if (products.length > 0 && products.every((row) => row.remaining <= 0)) {
      return 'Phần hàng của bạn đã được giao hết.';
    }
    return null;
  }

  private async ensureLot(
    tx: Prisma.TransactionClient,
    product: { id: string; sku: string },
    campaignId: string,
    item: { lotNo?: string; expiryAt?: Date },
  ) {
    const found = await tx.inventoryLot.findFirst({
      where: { productId: product.id, campaignId },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (found) return found;
    return tx.inventoryLot.create({
      data: {
        productId: product.id,
        campaignId,
        lotNo: item.lotNo ?? `LOT-${product.sku}-${campaignId.slice(-6)}`,
        expiryAt: item.expiryAt ?? null,
      },
      select: { id: true },
    });
  }

  // One signed movement + the matching balance update, always in a transaction.
  private async move(
    tx: Prisma.TransactionClient,
    opts: {
      lotId: string;
      storeId: string | null;
      type: MovementType;
      quantity: number;
      referenceType: string;
      referenceId: string;
      note: string;
      actorId: string;
    },
  ) {
    await tx.inventoryMovement.create({
      data: {
        lotId: opts.lotId,
        storeId: opts.storeId,
        type: opts.type,
        quantity: opts.quantity,
        referenceType: opts.referenceType,
        referenceId: opts.referenceId,
        note: opts.note.slice(0, 500),
        createdById: opts.actorId,
      },
    });
    await tx.inventoryBalance.upsert({
      where: { lotId_storeId: { lotId: opts.lotId, storeId: opts.storeId ?? '' } },
      create: { lotId: opts.lotId, storeId: opts.storeId ?? '', quantity: opts.quantity },
      update: { quantity: { increment: opts.quantity } },
    });
  }

  // Central on-hand per product: what is still in the CVC warehouse.
  private async centralStock(db: Db, campaignId: string): Promise<Record<string, number>> {
    const lots = await db.inventoryLot.findMany({
      where: { campaignId },
      select: { id: true, productId: true },
    });
    if (lots.length === 0) return {};
    const grouped = await db.inventoryMovement.groupBy({
      by: ['lotId'],
      where: { lotId: { in: lots.map((lot) => lot.id) }, storeId: null },
      _sum: { quantity: true },
    });
    const out: Record<string, number> = {};
    for (const lot of lots) {
      const sum = grouped.find((row) => row.lotId === lot.id)?._sum.quantity ?? 0;
      out[lot.productId] = (out[lot.productId] ?? 0) + (sum ?? 0);
    }
    return out;
  }

  private async receivedByProduct(db: Db, campaignId: string): Promise<Record<string, number>> {
    const lots = await db.inventoryLot.findMany({
      where: { campaignId },
      select: { id: true, productId: true },
    });
    if (lots.length === 0) return {};
    const grouped = await db.inventoryMovement.groupBy({
      by: ['lotId'],
      where: { lotId: { in: lots.map((lot) => lot.id) }, type: MovementType.RECEIVE },
      _sum: { quantity: true },
    });
    const out: Record<string, number> = {};
    for (const lot of lots) {
      const sum = grouped.find((row) => row.lotId === lot.id)?._sum.quantity ?? 0;
      out[lot.productId] = (out[lot.productId] ?? 0) + (sum ?? 0);
    }
    return out;
  }

  private async entitledByProduct(db: Db, campaignId: string): Promise<Record<string, number>> {
    const grouped = await db.participationLine.groupBy({
      by: ['productId'],
      where: { participation: { campaignId } },
      _sum: { unitsBought: true },
    });
    const out: Record<string, number> = {};
    for (const row of grouped) out[row.productId] = row._sum.unitsBought ?? 0;
    return out;
  }

  private async handedOutByProduct(db: Db, campaignId: string): Promise<Record<string, number>> {
    const grouped = await db.allocationLine.groupBy({
      by: ['productId'],
      where: { allocation: { campaignId, status: { not: 'CANCELLED' } } },
      _sum: { quantity: true },
    });
    const out: Record<string, number> = {};
    for (const row of grouped) out[row.productId] = row._sum.quantity ?? 0;
    return out;
  }

  // Lines already handed to this participation (pickup or consignment).
  private async usedLines(
    db: Db,
    participationId: string,
  ): Promise<Array<{ productId: string; quantity: number }>> {
    const grouped = await db.allocationLine.groupBy({
      by: ['productId'],
      where: { allocation: { participationId, status: { not: 'CANCELLED' } } },
      _sum: { quantity: true },
    });
    return grouped.map((row) => ({ productId: row.productId, quantity: row._sum.quantity ?? 0 }));
  }

  private async remainingLines(
    db: Db,
    participationId: string,
  ): Promise<Array<{ productId: string; quantity: number }>> {
    const entitlement = await db.participationLine.findMany({
      where: { participationId },
      select: { productId: true, unitsBought: true },
      orderBy: { productId: 'asc' },
    });
    const used = new Map(
      (await this.usedLines(db, participationId)).map((row) => [row.productId, row.quantity]),
    );
    return entitlement
      .map((line) => ({
        productId: line.productId,
        quantity: line.unitsBought - (used.get(line.productId) ?? 0),
      }))
      .filter((row) => row.quantity > 0);
  }

  private clipToRemaining(
    items: Array<{ productId: string; quantity: number }>,
    remaining: Array<{ productId: string; quantity: number }>,
  ): Array<{ productId: string; quantity: number }> {
    const left = new Map(remaining.map((row) => [row.productId, row.quantity]));
    const out: Array<{ productId: string; quantity: number }> = [];
    for (const item of items) {
      const available = left.get(item.productId) ?? 0;
      if (item.quantity > available) {
        throw this.conflict(
          'QUANTITY_ABOVE_ENTITLEMENT',
          `Bạn chỉ còn quyền nhận ${available} sản phẩm của mã này.`,
        );
      }
      left.set(item.productId, available - item.quantity);
      out.push({ productId: item.productId, quantity: item.quantity });
    }
    return out;
  }

  // Allocation + lines + the central-out / store-in movement pair.
  private async handOut(
    tx: Prisma.TransactionClient,
    opts: {
      slot: SlotRow;
      storeId: string;
      kind: 'PICKUP' | 'RESALE';
      lines: Array<{ productId: string; quantity: number }>;
      actorId: string;
      note: string;
      receivedAt: Date | null;
    },
  ) {
    const stock = await this.centralStock(tx, opts.slot.campaignId);
    for (const line of opts.lines) {
      if ((stock[line.productId] ?? 0) < line.quantity) {
        throw this.conflict(
          'STOCK_SHORT',
          `Kho trung tâm chỉ còn ${stock[line.productId] ?? 0} cho một mã hàng.`,
        );
      }
    }
    const products = await tx.product.findMany({
      where: { id: { in: opts.lines.map((line) => line.productId) } },
      select: { id: true, sku: true, name: true },
    });
    const nameOf = new Map(products.map((row) => [row.id, row.name]));
    const allocation = await tx.allocation.create({
      data: {
        campaignId: opts.slot.campaignId,
        participationId: opts.slot.id,
        storeId: opts.storeId,
        kind: opts.kind,
        allocatedById: opts.actorId,
        status: opts.receivedAt ? 'RECEIVED' : 'ALLOCATED',
        receivedAt: opts.receivedAt,
        note: opts.note.slice(0, 500),
        lines: {
          create: opts.lines.map((line) => ({
            productId: line.productId,
            quantity: line.quantity,
          })),
        },
      },
      select: {
        id: true,
        lines: { select: { productId: true, quantity: true } },
      },
    });
    for (const line of allocation.lines) {
      const lot = await tx.inventoryLot.findFirst({
        where: { productId: line.productId, campaignId: opts.slot.campaignId },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!lot) {
        throw this.conflict('LOT_NOT_FOUND', 'Chưa có lô kho cho mặt hàng này.');
      }
      await this.move(tx, {
        lotId: lot.id,
        storeId: null,
        type: MovementType.ISSUE,
        quantity: -line.quantity,
        referenceType: 'allocation',
        referenceId: allocation.id,
        note: opts.kind === 'PICKUP' ? 'Giao hàng cho người tham gia' : 'Gửi hàng bán giùm',
        actorId: opts.actorId,
      });
      await this.move(tx, {
        lotId: lot.id,
        storeId: opts.storeId,
        type: MovementType.TRANSFER_IN,
        quantity: line.quantity,
        referenceType: 'allocation',
        referenceId: allocation.id,
        note: opts.kind === 'PICKUP' ? 'Người tham gia nhận tại điểm' : 'Nhập cửa hàng bán giùm',
        actorId: opts.actorId,
      });
    }
    return {
      id: allocation.id,
      total: allocation.lines.reduce((sum, line) => sum + line.quantity, 0),
      lines: allocation.lines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        productName: nameOf.get(line.productId) ?? line.productId,
      })),
    };
  }

  // The expected per-unit cut of the store that sells on behalf (D4 numbers).
  private unitRetailShare(campaign: SlotRow['campaign']): number {
    const params: CampaignEconomicsParams = {
      costPrice: this.toNumber(campaign.costPrice),
      retailPrice: this.toNumber(campaign.retailPrice),
      logisticsCost: this.toNumber(campaign.logisticsCost ?? 0),
      storageCost: this.toNumber(campaign.storageCost ?? 0),
      otherCost: this.toNumber(campaign.otherCost ?? 0),
      participantShareRate: this.toNumber(campaign.participantShareRate),
      retailerShareRate: this.toNumber(campaign.retailerShareRate),
      cvcFeeRate: this.toNumber(campaign.cvcFeeRate),
    };
    try {
      return campaignUnitEconomics(params).retailerShare;
    } catch {
      return 0;
    }
  }

  // Rebuilds the split view from stored lines, so a re-run reports the same.
  private splitFromLines(
    lines: Array<{ participationId: string; productId: string; unitsBought: number }>,
    participants: Array<{ id: string; unitsBought: number }>,
  ): GoodsLotSplit {
    const byParticipation = new Map<string, Record<string, number>>();
    const perProduct = new Map<string, { total: number; shares: Map<string, number> }>();
    for (const line of lines) {
      const row = byParticipation.get(line.participationId) ?? {};
      row[line.productId] = (row[line.productId] ?? 0) + line.unitsBought;
      byParticipation.set(line.participationId, row);
      const product = perProduct.get(line.productId) ?? { total: 0, shares: new Map() };
      product.total += line.unitsBought;
      product.shares.set(line.participationId, line.unitsBought);
      perProduct.set(line.productId, product);
    }
    const products: GoodsLotSplit['products'] = [...perProduct.entries()].map(
      ([productId, product]) => ({
        productId,
        plannedQty: product.total,
        inboundQty: product.total,
        allocated: product.total,
        reserve: 0,
        shares: participants.map((row) => ({
          participationId: row.id,
          quantity: product.shares.get(row.id) ?? 0,
        })),
      }),
    );
    return {
      products,
      byParticipant: participants.map((row) => {
        const quantities = byParticipation.get(row.id) ?? {};
        return {
          participationId: row.id,
          quantities,
          total: Object.values(quantities).reduce((sum, value) => sum + value, 0),
        };
      }),
      inboundTotal: products.reduce((sum, row) => sum + row.inboundQty, 0),
      allocatedTotal: products.reduce((sum, row) => sum + row.allocated, 0),
      reserveTotal: products.reduce((sum, row) => sum + row.reserve, 0),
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

  private toNumber(value: Prisma.Decimal | number | null | undefined): number {
    if (value === null || value === undefined) return 0;
    return value instanceof Prisma.Decimal ? value.toNumber() : value;
  }
}
