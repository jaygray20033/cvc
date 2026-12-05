import { Role } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MovementType, Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { RetailInventoryService } from './retail-inventory.service';
import type {
  ApproveRestockRequestInput,
  CreateAdjustmentInput,
  CreateRestockRequestInput,
  CreateStockCountInput,
  DecideAdjustmentInput,
  ListAdjustmentsQueryInput,
  ListInventoryQueryInput,
  ListRestockRequestsQueryInput,
  RejectAdjustmentInput,
  RejectRestockRequestInput,
} from './retail-inventory-ops.dto';
import {
  applyDeduction,
  lockBalances,
  type LockedBalance,
  moveStock,
  planDeduction,
  StockShortError,
} from './retail-stock';

// P4.43 — stock reads, reasoned adjustments/stock counts and restock requests.
// Adjustments and counts never rewrite the movement ledger: they stay as
// request rows and only become an append-only ADJUST movement once approved.
const ADJUSTMENT_NOT_FOUND = 'Không tìm thấy yêu cầu điều chỉnh tồn.';
const RESTOCK_NOT_FOUND = 'Không tìm thấy yêu cầu tái nhập hàng.';
const STAFF_ROLES: string[] = [Role.Admin, Role.Sales];

interface StoreRef {
  id: string;
  name: string;
  code: string | null;
  ownerId: string | null;
}

@Injectable()
export class RetailInventoryOpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly inventory: RetailInventoryService,
  ) {}

  // -------------------------------------------------------------------- reads

  // GET /inventory?store=&sku= — balances joined with product/lot, with a
  // low-stock flag and a reconciled movement total per lot.
  async list(actor: AccessPayload, query: ListInventoryQueryInput) {
    const location = query.store?.trim() ?? '';
    const store = await this.resolveLocation(actor, location, true);
    const threshold = await this.settings.get<number>('inventory.lowStockThreshold');
    const where: Prisma.InventoryBalanceWhereInput = { storeId: location };
    if (query.sku) {
      where.lot = {
        product: { sku: { contains: query.sku } },
      };
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.inventoryBalance.count({ where }),
      this.prisma.inventoryBalance.findMany({
        where,
        include: {
          lot: {
            include: {
              campaign: { select: { id: true, name: true } },
              product: { select: { id: true, sku: true, name: true } },
            },
          },
        },
        orderBy: [{ quantity: 'asc' }, { updatedAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    const lots = rows.map((row) => row.lotId);
    const movementSums = lots.length
      ? await this.prisma.inventoryMovement.groupBy({
          by: ['lotId'],
          where: { lotId: { in: lots }, storeId: location === '' ? null : location },
          _sum: { quantity: true },
        })
      : [];
    const movementByLot = new Map(movementSums.map((row) => [row.lotId, row._sum.quantity ?? 0]));

    const items = rows.map((row) => {
      const movementTotal = movementByLot.get(row.lotId) ?? 0;
      return {
        storeId: location,
        store: store
          ? { id: store.id, name: store.name, code: store.code }
          : { id: '', name: 'Kho trung tâm', code: null },
        lotId: row.lotId,
        lotNo: row.lot.lotNo,
        expiryAt: row.lot.expiryAt,
        campaign: row.lot.campaign,
        product: row.lot.product,
        quantity: row.quantity,
        movementTotal,
        reconciled: row.quantity === movementTotal,
        lowStock: row.quantity <= threshold,
      };
    });
    const filtered = query.lowStockOnly ? items.filter((item) => item.lowStock) : items;
    return {
      items: filtered,
      total,
      page: query.page,
      limit: query.limit,
      lowStockThreshold: threshold,
      summary: {
        balances: items.length,
        totalUnits: items.reduce((sum, item) => sum + item.quantity, 0),
        lowStockCount: items.filter((item) => item.lowStock).length,
      },
    };
  }

  // -------------------------------------------------------------- adjustments

  async createAdjustment(actor: AccessPayload, input: CreateAdjustmentInput) {
    return this.createAdjustmentInternal(actor, input, false);
  }

  async createStockCount(actor: AccessPayload, input: CreateStockCountInput) {
    return this.createAdjustmentInternal(
      actor,
      {
        storeId: input.storeId,
        lotId: input.lotId,
        countedQuantity: input.countedQuantity,
        reason: input.reason?.trim() || 'Kiểm kê thực tế tại điểm bán',
        note: input.note,
      },
      true,
    );
  }

  private async createAdjustmentInternal(
    actor: AccessPayload,
    input: CreateAdjustmentInput,
    fromStockCount: boolean,
  ) {
    const location = input.storeId?.trim() ?? '';
    const store = await this.resolveLocation(actor, location, false);
    const lot = await this.resolveLot(location, input.lotId, input.productId);
    const current = await this.currentQuantity(lot.id, location);
    const delta =
      input.countedQuantity !== undefined ? input.countedQuantity - current : (input.quantity ?? 0);
    if (delta === 0) {
      throw new BadRequestException({
        code: 'ADJUSTMENT_NO_DIFFERENCE',
        message: 'Số kiểm đếm khớp tồn hệ thống, không cần điều chỉnh.',
      });
    }
    if (input.countedQuantity !== undefined && input.countedQuantity < 0) {
      throw new BadRequestException({
        code: 'ADJUSTMENT_INVALID_COUNT',
        message: 'Số lượng kiểm đếm không được âm.',
      });
    }

    let adjustmentId: string;
    try {
      adjustmentId = await this.prisma.$transaction(async (tx) => {
        let stockCountId: string | null = null;
        if (fromStockCount || input.countedQuantity !== undefined) {
          const count = await tx.stockCount.create({
            data: {
              lotId: lot.id,
              storeId: location === '' ? null : location,
              countedQuantity: input.countedQuantity ?? current + delta,
              differenceQuantity: delta,
              reason: input.reason.slice(0, 500),
              status: 'PENDING_APPROVAL',
              countedById: actor.sub,
              note: input.note?.slice(0, 500) ?? null,
            },
            select: { id: true },
          });
          stockCountId = count.id;
        }
        const adjustment = await tx.inventoryAdjustment.create({
          data: {
            storeId: location,
            lotId: lot.id,
            productId: lot.productId,
            quantity: delta,
            countedQuantity: input.countedQuantity,
            reason: input.reason.slice(0, 500),
            status: 'PENDING',
            requestedById: actor.sub,
            stockCountId,
          },
          select: { id: true },
        });
        if (stockCountId) {
          await tx.stockCount.update({
            where: { id: stockCountId },
            data: { adjustmentId: adjustment.id },
          });
        }
        return adjustment.id;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw this.conflict('ADJUSTMENT_DUPLICATE', 'Yêu cầu điều chỉnh vừa được tạo.');
      }
      throw error;
    }

    await this.notifyAdmins('inventory.adjustment_requested', {
      adjustmentId,
      storeName: store?.name ?? 'Kho trung tâm',
      quantity: delta,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: fromStockCount ? 'inventory.stock_counted' : 'inventory.adjustment_requested',
      entityType: 'InventoryAdjustment',
      entityId: adjustmentId,
      after: {
        storeId: location,
        lotId: lot.id,
        productId: lot.productId,
        quantity: delta,
        reason: input.reason,
      },
    });
    return this.adjustmentView(adjustmentId);
  }

  async approveAdjustment(
    actor: AccessPayload,
    adjustmentId: string,
    input?: DecideAdjustmentInput,
  ) {
    const adjustment = await this.prisma.inventoryAdjustment.findUnique({
      where: { id: adjustmentId },
    });
    if (!adjustment) throw new NotFoundException(ADJUSTMENT_NOT_FOUND);
    if (adjustment.status !== 'PENDING') {
      throw this.conflict('INVALID_ADJUSTMENT_STATE', 'Yêu cầu điều chỉnh không còn chờ duyệt.');
    }
    if (adjustment.quantity === 0) {
      throw this.conflict('ADJUSTMENT_NO_DIFFERENCE', 'Yêu cầu điều chỉnh không có chênh lệch.');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.lockBalance(tx, adjustment.lotId, adjustment.storeId);
      if (adjustment.quantity < 0) {
        const current = await this.currentQuantity(adjustment.lotId, adjustment.storeId, tx);
        if (current + adjustment.quantity < 0) {
          throw this.conflict(
            'ADJUSTMENT_STOCK_SHORT',
            `Tồn hiện tại chỉ còn ${current}, không thể giảm ${Math.abs(adjustment.quantity)}.`,
            { available: current, requested: adjustment.quantity },
          );
        }
      }
      await moveStock(tx, {
        lotId: adjustment.lotId,
        storeId: adjustment.storeId === '' ? null : adjustment.storeId,
        type: MovementType.ADJUST,
        quantity: adjustment.quantity,
        referenceType: 'inventory_adjustment',
        referenceId: adjustment.id,
        note: adjustment.reason,
        actorId: actor.sub,
      });
      await tx.inventoryAdjustment.update({
        where: { id: adjustment.id },
        data: { status: 'APPROVED', approvedById: actor.sub, approvedAt: new Date() },
      });
      if (adjustment.stockCountId) {
        await tx.stockCount.update({
          where: { id: adjustment.stockCountId },
          data: { status: 'APPROVED', approvedById: actor.sub, approvedAt: new Date() },
        });
      }
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inventory.adjustment_approved',
      entityType: 'InventoryAdjustment',
      entityId: adjustment.id,
      before: { status: adjustment.status },
      after: { status: 'APPROVED', quantity: adjustment.quantity, note: input?.note },
    });
    return this.adjustmentView(adjustment.id);
  }

  async rejectAdjustment(actor: AccessPayload, adjustmentId: string, input: RejectAdjustmentInput) {
    const adjustment = await this.prisma.inventoryAdjustment.findUnique({
      where: { id: adjustmentId },
    });
    if (!adjustment) throw new NotFoundException(ADJUSTMENT_NOT_FOUND);
    if (adjustment.status !== 'PENDING') {
      throw this.conflict('INVALID_ADJUSTMENT_STATE', 'Yêu cầu điều chỉnh không còn chờ duyệt.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.inventoryAdjustment.update({
        where: { id: adjustment.id },
        data: { status: 'REJECTED', rejectedReason: input.reason.slice(0, 500) },
      });
      if (adjustment.stockCountId) {
        await tx.stockCount.update({
          where: { id: adjustment.stockCountId },
          data: { status: 'REJECTED', rejectedReason: input.reason.slice(0, 500) },
        });
      }
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inventory.adjustment_rejected',
      entityType: 'InventoryAdjustment',
      entityId: adjustment.id,
      before: { status: adjustment.status },
      after: { status: 'REJECTED', reason: input.reason },
    });
    return this.adjustmentView(adjustment.id);
  }

  async listAdjustments(actor: AccessPayload, query: ListAdjustmentsQueryInput) {
    const where: Prisma.InventoryAdjustmentWhereInput = {};
    if (query.storeId) where.storeId = query.storeId;
    if (query.status) where.status = query.status;
    if (!this.isStaff(actor)) {
      where.storeId = { in: await this.ownedStoreIds(actor) };
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.inventoryAdjustment.count({ where }),
      this.prisma.inventoryAdjustment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: await this.formatAdjustments(rows),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  // ----------------------------------------------------------- restock requests

  async createRestockRequest(actor: AccessPayload, input: CreateRestockRequestInput) {
    const store = await this.resolveLocation(actor, input.storeId, false);
    const product = await this.prisma.product.findFirst({
      where: { id: input.productId, deletedAt: null },
      select: { id: true, sku: true, name: true },
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    if (input.sourceLotId) {
      const lot = await this.prisma.inventoryLot.findUnique({
        where: { id: input.sourceLotId },
        select: { id: true, productId: true, campaignId: true },
      });
      if (!lot || lot.productId !== input.productId) {
        throw new NotFoundException('Lô nguồn không tồn tại hoặc không đúng sản phẩm.');
      }
    }

    const request = await this.prisma.restockRequest.create({
      data: {
        storeId: input.storeId,
        productId: input.productId,
        quantity: input.quantity,
        sourceCampaignId: input.sourceCampaignId ?? null,
        sourceLotId: input.sourceLotId ?? null,
        reason: input.reason?.slice(0, 500) ?? null,
        requestedById: actor.sub,
      },
      select: { id: true },
    });
    await this.notifyAdmins('inventory.restock_requested', {
      restockRequestId: request.id,
      storeName: store?.name ?? '',
      productName: product.name,
      quantity: input.quantity,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inventory.restock_requested',
      entityType: 'RestockRequest',
      entityId: request.id,
      after: {
        storeId: input.storeId,
        productId: input.productId,
        quantity: input.quantity,
        sourceCampaignId: input.sourceCampaignId,
        sourceLotId: input.sourceLotId,
      },
    });
    return this.restockView(request.id);
  }

  async approveRestockRequest(
    actor: AccessPayload,
    requestId: string,
    input: ApproveRestockRequestInput,
  ) {
    const request = await this.prisma.restockRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException(RESTOCK_NOT_FOUND);
    if (request.status !== 'OPEN') {
      throw this.conflict('INVALID_RESTOCK_STATE', 'Yêu cầu tái nhập không còn chờ duyệt.');
    }
    const campaignId = await this.resolveRestockCampaign(request);
    const allocation = await this.inventory.createAllocation(actor, {
      campaignId,
      storeId: request.storeId,
      lines: [{ productId: request.productId, quantity: request.quantity }],
      note: `Tái nhập theo yêu cầu ${request.id}`,
    });
    const updated = await this.prisma.restockRequest.update({
      where: { id: request.id },
      data: {
        status: 'APPROVED',
        decidedById: actor.sub,
        decidedAt: new Date(),
        allocationId: allocation.id,
        rejectionReason: null,
      },
      select: { id: true },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inventory.restock_approved',
      entityType: 'RestockRequest',
      entityId: request.id,
      before: { status: request.status },
      after: { status: 'APPROVED', allocationId: allocation.id, note: input.note },
    });
    return this.restockView(updated.id);
  }

  async rejectRestockRequest(
    actor: AccessPayload,
    requestId: string,
    input: RejectRestockRequestInput,
  ) {
    const request = await this.prisma.restockRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException(RESTOCK_NOT_FOUND);
    if (request.status !== 'OPEN') {
      throw this.conflict('INVALID_RESTOCK_STATE', 'Yêu cầu tái nhập không còn chờ duyệt.');
    }
    await this.prisma.restockRequest.update({
      where: { id: request.id },
      data: {
        status: 'REJECTED',
        decidedById: actor.sub,
        decidedAt: new Date(),
        rejectionReason: input.reason.slice(0, 500),
      },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inventory.restock_rejected',
      entityType: 'RestockRequest',
      entityId: request.id,
      before: { status: request.status },
      after: { status: 'REJECTED', reason: input.reason },
    });
    return this.restockView(request.id);
  }

  async listRestockRequests(actor: AccessPayload, query: ListRestockRequestsQueryInput) {
    const where: Prisma.RestockRequestWhereInput = {};
    if (query.storeId) where.storeId = query.storeId;
    if (query.status) where.status = query.status;
    if (!this.isStaff(actor)) {
      where.storeId = { in: await this.ownedStoreIds(actor) };
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.restockRequest.count({ where }),
      this.prisma.restockRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: await this.formatRestocks(rows),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  // ------------------------------------------------------------------ helpers

  private async resolveRestockCampaign(request: {
    sourceCampaignId: string | null;
    sourceLotId: string | null;
    productId: string;
  }): Promise<string> {
    if (request.sourceCampaignId) return request.sourceCampaignId;
    if (request.sourceLotId) {
      const lot = await this.prisma.inventoryLot.findUnique({
        where: { id: request.sourceLotId },
        select: { campaignId: true },
      });
      if (lot?.campaignId) return lot.campaignId;
    }
    const lot = await this.prisma.inventoryLot.findFirst({
      where: { productId: request.productId, campaignId: { not: null } },
      orderBy: { createdAt: 'asc' },
      select: { campaignId: true },
    });
    if (!lot?.campaignId) {
      throw this.conflict(
        'RESTOCK_NO_SOURCE',
        'Không tìm thấy chương trình/lô nguồn để tái nhập hàng.',
      );
    }
    return lot.campaignId;
  }

  private async resolveLot(
    location: string,
    lotId: string | undefined,
    productId: string | undefined,
  ): Promise<{ id: string; productId: string }> {
    if (lotId) {
      const lot = await this.prisma.inventoryLot.findUnique({
        where: { id: lotId },
        select: { id: true, productId: true },
      });
      if (!lot) throw new NotFoundException('Lô hàng không tồn tại.');
      if (productId && productId !== lot.productId) {
        throw new BadRequestException('Lô hàng không thuộc sản phẩm đã chọn.');
      }
      return lot;
    }
    if (!productId) {
      throw new BadRequestException('Cần chọn lô hàng hoặc sản phẩm.');
    }
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    const balance = await this.prisma.inventoryBalance.findFirst({
      where: { storeId: location, lot: { productId } },
      orderBy: { quantity: 'desc' },
      select: { lotId: true },
    });
    if (balance) {
      return { id: balance.lotId, productId };
    }
    const lot = await this.prisma.inventoryLot.findFirst({
      where: { productId },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!lot) {
      throw this.conflict('ADJUSTMENT_LOT_REQUIRED', 'Sản phẩm chưa có lô kho để điều chỉnh.');
    }
    return { id: lot.id, productId };
  }

  private async currentQuantity(
    lotId: string,
    location: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<number> {
    const balance = await db.inventoryBalance.findUnique({
      where: { lotId_storeId: { lotId, storeId: location } },
      select: { quantity: true },
    });
    return balance?.quantity ?? 0;
  }

  private async lockBalance(
    tx: Prisma.TransactionClient,
    lotId: string,
    location: string,
  ): Promise<void> {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM inventory_balances WHERE lotId = ${lotId} AND storeId = ${location} FOR UPDATE`,
    );
  }

  private async resolveLocation(
    actor: AccessPayload,
    location: string,
    read: boolean,
  ): Promise<StoreRef | null> {
    if (!location) {
      if (!this.isStaff(actor)) {
        throw new ForbiddenException('Bạn không có quyền xem kho trung tâm.');
      }
      return null;
    }
    const store = await this.prisma.store.findFirst({
      where: { id: location, deletedAt: null },
      select: { id: true, name: true, code: true, ownerId: true },
    });
    if (!store) throw new NotFoundException('Điểm bán không tồn tại.');
    if (this.isStaff(actor) || store.ownerId === actor.sub) return store;
    if (read) throw new NotFoundException('Không tìm thấy dữ liệu kho của điểm bán này.');
    throw new ForbiddenException('Bạn không thao tác được trên điểm bán này.');
  }

  private async ownedStoreIds(actor: AccessPayload): Promise<string[]> {
    const stores = await this.prisma.store.findMany({
      where: { ownerId: actor.sub, deletedAt: null },
      select: { id: true },
    });
    return stores.map((store) => store.id);
  }

  private isStaff(actor: AccessPayload): boolean {
    return STAFF_ROLES.includes(actor.role);
  }

  private async adjustmentView(id: string) {
    const row = await this.prisma.inventoryAdjustment.findUniqueOrThrow({ where: { id } });
    const [view] = await this.formatAdjustments([row]);
    return view;
  }

  private async formatAdjustments(
    rows: Array<Prisma.InventoryAdjustmentGetPayload<Record<string, never>>>,
  ) {
    const lotIds = [...new Set(rows.map((row) => row.lotId))];
    const productIds = [...new Set(rows.map((row) => row.productId))];
    const storeIds = [...new Set(rows.map((row) => row.storeId).filter((id) => id !== ''))];
    const [lots, products, stores] = await Promise.all([
      this.prisma.inventoryLot.findMany({
        where: { id: { in: lotIds } },
        select: { id: true, lotNo: true, campaignId: true },
      }),
      this.prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, sku: true, name: true },
      }),
      this.prisma.store.findMany({
        where: { id: { in: storeIds } },
        select: { id: true, name: true, code: true },
      }),
    ]);
    const lotById = new Map(lots.map((lot) => [lot.id, lot]));
    const productById = new Map(products.map((product) => [product.id, product]));
    const storeById = new Map(stores.map((store) => [store.id, store]));
    return rows.map((row) => ({
      id: row.id,
      storeId: row.storeId,
      store:
        row.storeId === ''
          ? { id: '', name: 'Kho trung tâm', code: null }
          : (storeById.get(row.storeId) ?? null),
      lotId: row.lotId,
      lot: lotById.get(row.lotId) ?? null,
      productId: row.productId,
      product: productById.get(row.productId) ?? null,
      quantity: row.quantity,
      countedQuantity: row.countedQuantity,
      reason: row.reason,
      status: row.status,
      stockCountId: row.stockCountId,
      requestedById: row.requestedById,
      approvedById: row.approvedById,
      approvedAt: row.approvedAt,
      rejectedReason: row.rejectedReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  private async restockView(id: string) {
    const row = await this.prisma.restockRequest.findUniqueOrThrow({ where: { id } });
    const [view] = await this.formatRestocks([row]);
    return view;
  }

  private async formatRestocks(
    rows: Array<Prisma.RestockRequestGetPayload<Record<string, never>>>,
  ) {
    const productIds = [...new Set(rows.map((row) => row.productId))];
    const storeIds = [...new Set(rows.map((row) => row.storeId))];
    const [products, stores] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, sku: true, name: true },
      }),
      this.prisma.store.findMany({
        where: { id: { in: storeIds } },
        select: { id: true, name: true, code: true },
      }),
    ]);
    const productById = new Map(products.map((product) => [product.id, product]));
    const storeById = new Map(stores.map((store) => [store.id, store]));
    return rows.map((row) => ({
      id: row.id,
      storeId: row.storeId,
      store: storeById.get(row.storeId) ?? null,
      productId: row.productId,
      product: productById.get(row.productId) ?? null,
      quantity: row.quantity,
      sourceCampaignId: row.sourceCampaignId,
      sourceLotId: row.sourceLotId,
      reason: row.reason,
      status: row.status,
      allocationId: row.allocationId,
      requestedById: row.requestedById,
      decidedById: row.decidedById,
      decidedAt: row.decidedAt,
      rejectionReason: row.rejectionReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  private async notifyAdmins(event: string, data: Record<string, unknown>): Promise<void> {
    let rows = await this.prisma.userRole.findMany({
      where: { role: { in: ['admin_ops', 'admin_super'] } },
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

  // Recall unsold stock from a retail store back to central warehouse (`''` / null)
  // atomically and exactly once per referenceId (tests.mjs #6, participant-tests.mjs #34).
  async recallToCentral(
    actor: AccessPayload,
    input: {
      storeId: string;
      productId: string;
      campaignId?: string | null;
      quantity: number;
      referenceId: string;
      note?: string;
    },
  ) {
    if (!STAFF_ROLES.includes(actor.role)) {
      throw new ForbiddenException('Chỉ admin hoặc kinh doanh được thu hồi hàng về kho trung tâm.');
    }
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new BadRequestException('Số lượng thu hồi phải là số nguyên dương.');
    }
    const storeId = input.storeId.trim();
    if (!storeId) {
      throw new BadRequestException('Cần chỉ định điểm bán gửi hàng thu hồi.');
    }
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!store) throw new NotFoundException('Điểm bán không tồn tại.');

    const referenceId = input.referenceId.trim();
    if (!referenceId) {
      throw new BadRequestException('Cần mã tham chiếu thu hồi (referenceId).');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.inventoryMovement.findFirst({
        where: { referenceType: 'store_recall', referenceId },
        select: { id: true },
      });
      if (existing) {
        throw this.conflict(
          'RECALL_ALREADY_PROCESSED',
          `Phiếu thu hồi ${referenceId} đã được ghi nhận trước đó.`,
        );
      }

      const balances = await lockBalances(tx, {
        storeId: store.id,
        productIds: [input.productId],
        campaignId: input.campaignId ?? null,
      });
      let plan: Array<{ balance: LockedBalance; take: number }>;
      try {
        plan = planDeduction(balances, input.productId, input.quantity);
      } catch (error) {
        if (error instanceof StockShortError) {
          throw this.conflict(
            'RECALL_STOCK_SHORT',
            `Điểm bán chỉ còn ${error.available} đơn vị, không đủ ${input.quantity} để thu hồi.`,
            { available: error.available, requested: input.quantity },
          );
        }
        throw error;
      }

      await applyDeduction(tx, plan, {
        storeId: store.id,
        type: MovementType.TRANSFER_OUT,
        referenceType: 'store_recall',
        referenceId,
        note: input.note ?? `Thu hồi hàng từ ${store.name} về kho trung tâm`,
        actorId: actor.sub,
      });

      for (const item of plan) {
        await moveStock(tx, {
          lotId: item.balance.lotId,
          storeId: null, // central warehouse movement -> InventoryBalance storeId = ''
          type: MovementType.RETURN,
          quantity: item.take,
          referenceType: 'store_recall',
          referenceId,
          note: input.note ?? `Nhập lại kho trung tâm từ ${store.name}`,
          actorId: actor.sub,
        });

        if (item.balance.campaignId) {
          await this.releaseConsignedShareOnRecall(tx, {
            campaignId: item.balance.campaignId,
            productId: input.productId,
            storeId: store.id,
            quantity: item.take,
          });
        }
      }

      const centralAgg = await tx.inventoryBalance.aggregate({
        where: {
          storeId: '',
          lot: {
            productId: input.productId,
            ...(input.campaignId ? { campaignId: input.campaignId } : {}),
          },
        },
        _sum: { quantity: true },
      });
      const storeAgg = await tx.inventoryBalance.aggregate({
        where: {
          storeId: store.id,
          lot: {
            productId: input.productId,
            ...(input.campaignId ? { campaignId: input.campaignId } : {}),
          },
        },
        _sum: { quantity: true },
      });

      return {
        referenceId,
        storeId: store.id,
        productId: input.productId,
        recalledQuantity: input.quantity,
        centralQuantity: centralAgg._sum.quantity ?? 0,
        storeQuantity: storeAgg._sum.quantity ?? 0,
      };
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'inventory.recalled_to_central',
      entityType: 'Store',
      entityId: store.id,
      after: result,
    });
    return result;
  }

  private async releaseConsignedShareOnRecall(
    tx: Prisma.TransactionClient,
    opts: { campaignId: string; productId: string; storeId: string; quantity: number },
  ): Promise<void> {
    const listings = await tx.resaleListing.findMany({
      where: {
        campaignId: opts.campaignId,
        productId: opts.productId,
        storeId: opts.storeId,
        participationId: { not: null },
        deletedAt: null,
        quantityRemaining: { gt: 0 },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    let left = opts.quantity;
    for (const listing of listings) {
      if (left <= 0 || !listing.participationId) break;
      const release = Math.min(listing.quantityRemaining, left);
      if (release <= 0) continue;

      await tx.resaleListing.update({
        where: { id: listing.id },
        data: { quantityRemaining: { decrement: release } },
      });

      const allocLines = await tx.allocationLine.findMany({
        where: {
          productId: opts.productId,
          quantity: { gt: 0 },
          allocation: {
            participationId: listing.participationId,
            storeId: opts.storeId,
            kind: 'RESALE',
            status: { not: 'CANCELLED' },
          },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, allocationId: true, quantity: true },
      });
      let allocLeft = release;
      for (const al of allocLines) {
        if (allocLeft <= 0) break;
        const cut = Math.min(al.quantity, allocLeft);
        if (cut === al.quantity) {
          await tx.allocationLine.delete({ where: { id: al.id } });
          const remainCount = await tx.allocationLine.count({
            where: { allocationId: al.allocationId },
          });
          if (remainCount === 0) {
            await tx.allocation.update({
              where: { id: al.allocationId },
              data: { status: 'CANCELLED' },
            });
          }
        } else {
          await tx.allocationLine.update({
            where: { id: al.id },
            data: { quantity: { decrement: cut } },
          });
        }
        allocLeft -= cut;
      }

      left -= release;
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
