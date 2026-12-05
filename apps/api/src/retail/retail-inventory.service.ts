import {
  allocationTransition,
  type InventoryActorRole,
  Role,
  transferOutcome,
  transferTransition,
} from '@cvc/shared';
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
import type {
  AdvanceAllocationInput,
  CreateAllocationInput,
  CreateTransferInput,
  ListAllocationsQueryInput,
  ListTransfersQueryInput,
  ReceiveTransferInput,
} from './retail-inventory.dto';
import {
  applyDeduction,
  DISCREPANCY_LOCATION,
  lockBalances,
  type LockedBalance,
  moveStock,
  planDeduction,
  StockShortError,
  TRANSIT_LOCATION,
} from './retail-stock';

// P4.41 — ops allocations from the central warehouse and store-to-store
// transfers. The transit bucket holds dispatched goods until the destination
// confirms; a short receipt moves the missing units into the discrepancy
// bucket so the total stock is still accounted for. Every stock change is an
// append-only InventoryMovement pair inside the same transaction.
const ALLOCATION_NOT_FOUND = 'Không tìm thấy phiếu phân bổ.';
const TRANSFER_NOT_FOUND = 'Không tìm thấy phiếu chuyển hàng.';
const STAFF_ROLES: string[] = [Role.Admin, Role.Sales];

const ALLOCATION_INCLUDE = {
  store: { select: { id: true, name: true, code: true, ownerId: true } },
  campaign: { select: { id: true, name: true, currency: true } },
  lines: {
    include: { product: { select: { id: true, sku: true, name: true } } },
    orderBy: { productId: 'asc' },
  },
} satisfies Prisma.AllocationInclude;

const TRANSFER_INCLUDE = {
  fromStore: { select: { id: true, name: true, code: true, ownerId: true } },
  toStore: { select: { id: true, name: true, code: true, ownerId: true } },
  product: { select: { id: true, sku: true, name: true } },
  lot: { select: { id: true, lotNo: true, expiryAt: true } },
  campaign: { select: { id: true, name: true, currency: true } },
  receipts: {
    select: {
      id: true,
      fileObjectId: true,
      note: true,
      createdAt: true,
      uploadedBy: { select: { id: true, email: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.TransferInclude;

@Injectable()
export class RetailInventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------- allocations

  // POST /admin/allocations — central warehouse -> store, stock moves into the
  // transit bucket immediately (ALLOCATED) so it is not double-counted.
  async createAllocation(actor: AccessPayload, input: CreateAllocationInput) {
    if (!this.isStaff(actor)) {
      throw new ForbiddenException('Chỉ admin hoặc kinh doanh được tạo phiếu phân bổ.');
    }
    const store = await this.findStore(this.prisma, input.storeId);
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: input.campaignId },
      select: { id: true, name: true, currency: true },
    });
    if (!campaign) throw new NotFoundException('Lô hàng không tồn tại.');
    const productIds = input.lines.map((line) => line.productId);
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds }, deletedAt: null },
      select: { id: true },
    });
    if (products.length !== productIds.length) {
      throw new NotFoundException('Có sản phẩm không tồn tại hoặc đã ngừng kinh doanh.');
    }

    const allocationId = await this.prisma.$transaction(async (tx) => {
      for (const line of input.lines) {
        const lot = await tx.inventoryLot.findFirst({
          where: { productId: line.productId, campaignId: input.campaignId },
          select: { id: true },
          orderBy: { createdAt: 'asc' },
        });
        if (!lot) {
          throw this.conflict('ALLOCATION_LOT_NOT_FOUND', 'Chưa có lô kho cho một mặt hàng.');
        }
      }
      const central = await lockBalances(tx, {
        storeId: '',
        productIds,
        campaignId: input.campaignId,
      });
      const available = this.sumByProduct(central);
      for (const line of input.lines) {
        if ((available.get(line.productId) ?? 0) < line.quantity) {
          throw this.conflict(
            'ALLOCATION_STOCK_SHORT',
            `Kho trung tâm chỉ còn ${available.get(line.productId) ?? 0} cho một mã hàng.`,
            { productId: line.productId, available: available.get(line.productId) ?? 0 },
          );
        }
      }

      const allocation = await tx.allocation.create({
        data: {
          campaignId: input.campaignId,
          storeId: input.storeId,
          kind: 'RESALE',
          allocatedById: actor.sub,
          status: 'ALLOCATED',
          note: input.note?.slice(0, 500) ?? null,
          lines: {
            create: input.lines.map((line) => ({
              productId: line.productId,
              quantity: line.quantity,
            })),
          },
        },
        select: { id: true },
      });

      for (const line of input.lines) {
        const plan = planDeduction(central, line.productId, line.quantity);
        await applyDeduction(tx, plan, {
          storeId: '',
          type: MovementType.ISSUE,
          referenceType: 'allocation',
          referenceId: allocation.id,
          note: `Xuất kho trung tâm cho ${store.name}`,
          actorId: actor.sub,
        });
        for (const item of plan) {
          await moveStock(tx, {
            lotId: item.balance.lotId,
            storeId: TRANSIT_LOCATION,
            type: MovementType.TRANSFER_IN,
            quantity: item.take,
            referenceType: 'allocation',
            referenceId: allocation.id,
            note: 'Hàng đang trên đường tới điểm bán',
            actorId: actor.sub,
          });
        }
      }
      return allocation.id;
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'allocation.created',
      entityType: 'Allocation',
      entityId: allocationId,
      after: { campaignId: input.campaignId, storeId: input.storeId, lines: input.lines },
    });
    return this.allocationView(allocationId);
  }

  // POST /allocations/:id/next — ALLOCATED -> IN_TRANSIT -> RECEIVED. Stock is
  // already in transit at creation; receipt moves it from transit to the store.
  async advanceAllocation(
    actor: AccessPayload,
    allocationId: string,
    input: AdvanceAllocationInput,
  ) {
    const allocation = await this.prisma.allocation.findUnique({
      where: { id: allocationId },
      include: ALLOCATION_INCLUDE,
    });
    if (!allocation) throw new NotFoundException(ALLOCATION_NOT_FOUND);
    this.assertStoreWrite(actor, allocation.store);

    const target =
      allocation.status === 'ALLOCATED'
        ? ('IN_TRANSIT' as const)
        : allocation.status === 'IN_TRANSIT'
          ? ('RECEIVED' as const)
          : null;
    if (!target) {
      throw this.conflict(
        'INVALID_ALLOCATION_STATE',
        `Phiếu phân bổ đang ở ${allocation.status}, không thể chuyển bước.`,
      );
    }
    const transition = allocationTransition({ status: allocation.status }, target, {
      role: this.inventoryRole(actor),
    });
    if (!transition.ok) {
      throw transition.code === 'FORBIDDEN'
        ? new ForbiddenException(transition.message)
        : this.conflict('INVALID_ALLOCATION_STATE', transition.message);
    }

    await this.prisma.$transaction(async (tx) => {
      if (target === 'RECEIVED') {
        const productIds = allocation.lines.map((line) => line.productId);
        const transit = await lockBalances(tx, {
          storeId: TRANSIT_LOCATION,
          productIds,
          campaignId: allocation.campaignId,
        });
        for (const line of allocation.lines) {
          let plan: Array<{ balance: { lotId: string }; take: number }>;
          try {
            plan = planDeduction(transit, line.productId, line.quantity);
          } catch (error) {
            if (error instanceof StockShortError) {
              throw this.conflict(
                'ALLOCATION_TRANSIT_SHORT',
                'Hàng đang chuyển không đủ để xác nhận nhận.',
              );
            }
            throw error;
          }
          for (const item of plan) {
            await moveStock(tx, {
              lotId: item.balance.lotId,
              storeId: TRANSIT_LOCATION,
              type: MovementType.TRANSFER_OUT,
              quantity: -item.take,
              referenceType: 'allocation_receive',
              referenceId: allocation.id,
              note: 'Xác nhận nhận hàng phân bổ',
              actorId: actor.sub,
            });
            await moveStock(tx, {
              lotId: item.balance.lotId,
              storeId: allocation.storeId,
              type: MovementType.TRANSFER_IN,
              quantity: item.take,
              referenceType: 'allocation_receive',
              referenceId: allocation.id,
              note: 'Nhập hàng phân bổ vào điểm bán',
              actorId: actor.sub,
            });
          }
        }
      }
      await tx.allocation.update({
        where: { id: allocation.id },
        data: {
          status: target,
          receivedAt: target === 'RECEIVED' ? new Date() : allocation.receivedAt,
          note: input.note?.slice(0, 500) ?? allocation.note,
        },
      });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'allocation.advanced',
      entityType: 'Allocation',
      entityId: allocation.id,
      before: { status: allocation.status },
      after: { status: target },
    });
    return this.allocationView(allocation.id);
  }

  async listAllocations(actor: AccessPayload, query: ListAllocationsQueryInput) {
    const and: Prisma.AllocationWhereInput[] = [];
    if (query.storeId) and.push({ storeId: query.storeId });
    if (query.campaignId) and.push({ campaignId: query.campaignId });
    if (query.status) and.push({ status: query.status });
    if (!this.isStaff(actor)) and.push({ store: { ownerId: actor.sub } });
    const where: Prisma.AllocationWhereInput = and.length ? { AND: and } : {};

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.allocation.count({ where }),
      this.prisma.allocation.findMany({
        where,
        include: ALLOCATION_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: rows.map((row) => this.formatAllocation(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async allocationDetail(actor: AccessPayload, allocationId: string) {
    const allocation = await this.prisma.allocation.findUnique({
      where: { id: allocationId },
      include: ALLOCATION_INCLUDE,
    });
    if (!allocation) throw new NotFoundException(ALLOCATION_NOT_FOUND);
    this.assertStoreRead(actor, allocation.store);
    return this.formatAllocation(allocation);
  }

  // --------------------------------------------------------------- transfers

  // POST /transfers — validate the source stock, write the CREATED row, move
  // the units to the transit bucket and leave the transfer IN_TRANSIT.
  async createTransfer(actor: AccessPayload, input: CreateTransferInput) {
    const fromStore = await this.findStore(this.prisma, input.fromStoreId);
    const toStore = await this.findStore(this.prisma, input.toStoreId);
    this.assertStoreWrite(actor, fromStore);
    const product = await this.prisma.product.findUnique({
      where: { id: input.productId },
      select: { id: true, sku: true, name: true },
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    if (input.lotId) {
      const lot = await this.prisma.inventoryLot.findUnique({
        where: { id: input.lotId },
        select: { id: true, productId: true },
      });
      if (!lot || lot.productId !== input.productId) {
        throw new NotFoundException('Lô hàng không tồn tại hoặc không đúng sản phẩm.');
      }
    }

    const transition = transferTransition({ status: 'CREATED' }, 'IN_TRANSIT', {
      role: this.inventoryRole(actor),
    });
    if (!transition.ok) {
      throw transition.code === 'FORBIDDEN'
        ? new ForbiddenException(transition.message)
        : this.conflict('INVALID_TRANSFER_STATE', transition.message);
    }

    const transferId = await this.prisma.$transaction(async (tx) => {
      const balances = await lockBalances(tx, {
        storeId: input.fromStoreId,
        productIds: [input.productId],
        campaignId: input.campaignId ?? null,
      });
      const available = this.sumByProduct(balances).get(input.productId) ?? 0;
      if (available < input.quantity) {
        throw this.conflict(
          'TRANSFER_STOCK_SHORT',
          `Điểm bán gửi chỉ còn ${available} đơn vị, không đủ ${input.quantity} để chuyển.`,
          { available, requested: input.quantity },
        );
      }

      let plan: Array<{ balance: LockedBalance; take: number }>;
      try {
        plan = planDeduction(balances, input.productId, input.quantity);
      } catch (error) {
        if (error instanceof StockShortError) {
          throw this.conflict('TRANSFER_STOCK_SHORT', 'Tồn kho vừa thay đổi, vui lòng thử lại.');
        }
        throw error;
      }

      const transfer = await tx.transfer.create({
        data: {
          fromStoreId: input.fromStoreId,
          toStoreId: input.toStoreId,
          campaignId: input.campaignId ?? null,
          productId: input.productId,
          lotId: input.lotId ?? plan[0]?.balance.lotId ?? null,
          quantity: input.quantity,
          status: 'IN_TRANSIT',
          sentById: actor.sub,
          sentAt: new Date(),
          note: input.note?.slice(0, 500) ?? null,
        },
        select: { id: true },
      });

      await applyDeduction(tx, plan, {
        storeId: input.fromStoreId,
        type: MovementType.TRANSFER_OUT,
        referenceType: 'transfer',
        referenceId: transfer.id,
        note: `Chuyển hàng tới ${toStore.name}`,
        actorId: actor.sub,
      });
      for (const item of plan) {
        await moveStock(tx, {
          lotId: item.balance.lotId,
          storeId: TRANSIT_LOCATION,
          type: MovementType.TRANSFER_IN,
          quantity: item.take,
          referenceType: 'transfer',
          referenceId: transfer.id,
          note: 'Hàng đang trên đường chuyển điểm bán',
          actorId: actor.sub,
        });
      }
      return transfer.id;
    });

    const transfer = await this.transferView(transferId);
    if (toStore.ownerId && toStore.ownerId !== actor.sub) {
      await this.notifications.emit('retail.transfer_incoming', toStore.ownerId, {
        transferId,
        fromStoreName: fromStore.name,
        productName: product.name,
        quantity: input.quantity,
      });
    }
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'transfer.created',
      entityType: 'Transfer',
      entityId: transferId,
      after: {
        fromStoreId: input.fromStoreId,
        toStoreId: input.toStoreId,
        productId: input.productId,
        quantity: input.quantity,
      },
    });
    return transfer;
  }

  // POST /transfers/:id/receive — confirm the actual quantity. A short receipt
  // becomes DISCREPANCY, moves the missing units to the discrepancy bucket and
  // warns the sender + ops.
  async receiveTransfer(actor: AccessPayload, transferId: string, input: ReceiveTransferInput) {
    const existing = await this.prisma.transfer.findUnique({
      where: { id: transferId },
      include: TRANSFER_INCLUDE,
    });
    if (!existing) throw new NotFoundException(TRANSFER_NOT_FOUND);
    this.assertStoreWrite(actor, existing.toStore);
    if (existing.status !== 'IN_TRANSIT') {
      throw this.conflict(
        'INVALID_TRANSFER_STATE',
        `Phiếu chuyển hàng đang ở ${existing.status}, không thể xác nhận nhận.`,
      );
    }
    if (!existing.productId) {
      throw this.conflict('TRANSFER_PRODUCT_MISSING', 'Phiếu chuyển hàng thiếu sản phẩm.');
    }

    let outcome;
    try {
      outcome = transferOutcome(existing.quantity, input.receivedQuantity);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Số lượng thực nhận không hợp lệ.',
      );
    }
    const transition = transferTransition({ status: existing.status }, outcome.status, {
      role: this.inventoryRole(actor),
    });
    if (!transition.ok) {
      throw transition.code === 'FORBIDDEN'
        ? new ForbiddenException(transition.message)
        : this.conflict('INVALID_TRANSFER_STATE', transition.message);
    }

    await this.prisma.$transaction(async (tx) => {
      const transit = await lockBalances(tx, {
        storeId: TRANSIT_LOCATION,
        productIds: [existing.productId!],
        campaignId: existing.campaignId,
      });
      let plan: Array<{ balance: { lotId: string }; take: number }>;
      try {
        plan = planDeduction(transit, existing.productId!, existing.quantity);
      } catch (error) {
        if (error instanceof StockShortError) {
          throw this.conflict(
            'TRANSFER_TRANSIT_SHORT',
            'Hàng đang chuyển không đủ để xác nhận nhận.',
          );
        }
        throw error;
      }

      let remaining = outcome.receivedQuantity;
      for (const item of plan) {
        await moveStock(tx, {
          lotId: item.balance.lotId,
          storeId: TRANSIT_LOCATION,
          type: MovementType.TRANSFER_OUT,
          quantity: -item.take,
          referenceType: 'transfer_receive',
          referenceId: existing.id,
          note: 'Xác nhận nhận hàng chuyển',
          actorId: actor.sub,
        });
        const delivered = Math.min(item.take, remaining);
        remaining -= delivered;
        if (delivered > 0) {
          await moveStock(tx, {
            lotId: item.balance.lotId,
            storeId: existing.toStoreId,
            type: MovementType.TRANSFER_IN,
            quantity: delivered,
            referenceType: 'transfer_receive',
            referenceId: existing.id,
            note: 'Nhập hàng chuyển đến điểm bán',
            actorId: actor.sub,
          });
        }
        const short = item.take - delivered;
        if (short > 0) {
          await moveStock(tx, {
            lotId: item.balance.lotId,
            storeId: DISCREPANCY_LOCATION,
            type: MovementType.ADJUST,
            quantity: short,
            referenceType: 'transfer_discrepancy',
            referenceId: existing.id,
            note: 'Hàng thiếu khi nhận chuyển',
            actorId: actor.sub,
          });
        }
      }

      await tx.transfer.update({
        where: { id: existing.id },
        data: {
          status: outcome.status,
          receivedQuantity: outcome.receivedQuantity,
          discrepancyQuantity: outcome.discrepancyQuantity,
          discrepancyReason:
            outcome.discrepancyQuantity > 0
              ? (input.discrepancyReason ?? 'Nhận thiếu so với số lượng gửi').slice(0, 500)
              : null,
          receivedById: actor.sub,
          receivedAt: new Date(),
          note: input.note?.slice(0, 500) ?? existing.note,
        },
      });
      if (input.receipts?.length) {
        await tx.transferReceipt.createMany({
          data: input.receipts.map((receipt) => ({
            transferId: existing.id,
            fileObjectId: receipt.fileObjectId ?? null,
            uploadedById: actor.sub,
            note: receipt.note?.slice(0, 500) ?? null,
          })),
        });
      }

      if (existing.campaignId && existing.productId && outcome.receivedQuantity > 0) {
        await this.migrateConsignedShareOnTransfer(tx, {
          campaignId: existing.campaignId,
          productId: existing.productId,
          fromStoreId: existing.fromStoreId,
          toStoreId: existing.toStoreId,
          quantity: outcome.receivedQuantity,
          actorId: actor.sub,
        });
      }
    });

    const transfer = await this.transferView(existing.id);
    if (outcome.discrepancyQuantity > 0) {
      const data = {
        transferId: existing.id,
        fromStoreName: existing.fromStore.name,
        toStoreName: existing.toStore.name,
        productName: existing.product?.name ?? '',
        quantity: existing.quantity,
        receivedQuantity: outcome.receivedQuantity,
        discrepancyQuantity: outcome.discrepancyQuantity,
      };
      if (existing.fromStore.ownerId) {
        await this.notifications.emit(
          'retail.transfer_discrepancy',
          existing.fromStore.ownerId,
          data,
        );
      }
      await this.notifyAdmins('retail.transfer_discrepancy', data);
    } else if (existing.fromStore.ownerId) {
      await this.notifications.emit('retail.transfer_received', existing.fromStore.ownerId, {
        transferId: existing.id,
        toStoreName: existing.toStore.name,
        productName: existing.product?.name ?? '',
        quantity: outcome.receivedQuantity,
      });
    }
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: outcome.discrepancyQuantity > 0 ? 'transfer.discrepancy' : 'transfer.received',
      entityType: 'Transfer',
      entityId: existing.id,
      before: { status: existing.status },
      after: {
        status: outcome.status,
        receivedQuantity: outcome.receivedQuantity,
        discrepancyQuantity: outcome.discrepancyQuantity,
      },
    });
    return transfer;
  }

  async listTransfers(actor: AccessPayload, query: ListTransfersQueryInput) {
    const and: Prisma.TransferWhereInput[] = [];
    if (query.status) and.push({ status: query.status });
    if (query.campaignId) and.push({ campaignId: query.campaignId });
    if (query.storeId) {
      and.push({ OR: [{ fromStoreId: query.storeId }, { toStoreId: query.storeId }] });
    }
    if (!this.isStaff(actor)) {
      and.push({
        OR: [{ fromStore: { ownerId: actor.sub } }, { toStore: { ownerId: actor.sub } }],
      });
    }
    const where: Prisma.TransferWhereInput = and.length ? { AND: and } : {};

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.transfer.count({ where }),
      this.prisma.transfer.findMany({
        where,
        include: TRANSFER_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: rows.map((row) => this.formatTransfer(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async transferDetail(actor: AccessPayload, transferId: string) {
    const transfer = await this.prisma.transfer.findUnique({
      where: { id: transferId },
      include: TRANSFER_INCLUDE,
    });
    if (!transfer) throw new NotFoundException(TRANSFER_NOT_FOUND);
    if (
      !this.isStaff(actor) &&
      transfer.fromStore.ownerId !== actor.sub &&
      transfer.toStore.ownerId !== actor.sub
    ) {
      throw new NotFoundException('Không tìm thấy dữ liệu kho của điểm bán này.');
    }
    return this.formatTransfer(transfer);
  }

  // ------------------------------------------------------------------ helpers

  private async findStore(
    db: Prisma.TransactionClient | PrismaService,
    storeId: string,
  ): Promise<{ id: string; name: string; code: string | null; ownerId: string | null }> {
    const store = await db.store.findFirst({
      where: { id: storeId, deletedAt: null, isActive: true },
      select: { id: true, name: true, code: true, ownerId: true },
    });
    if (!store) throw new NotFoundException('Điểm bán không tồn tại hoặc đã ngừng hoạt động.');
    return store;
  }

  private isStaff(actor: AccessPayload): boolean {
    return STAFF_ROLES.includes(actor.role);
  }

  private inventoryRole(actor: AccessPayload): InventoryActorRole {
    if (actor.role === Role.Admin) return 'admin';
    if (actor.role === Role.Sales) return 'sales';
    if (actor.role === Role.Retailer) return 'retailer';
    return 'system';
  }

  private assertStoreRead(actor: AccessPayload, store: { ownerId: string | null }): void {
    if (this.isStaff(actor) || store.ownerId === actor.sub) return;
    throw new NotFoundException('Không tìm thấy dữ liệu kho của điểm bán này.');
  }

  private assertStoreWrite(actor: AccessPayload, store: { ownerId: string | null }): void {
    if (this.isStaff(actor) || store.ownerId === actor.sub) return;
    throw new ForbiddenException('Bạn không thao tác được trên điểm bán này.');
  }

  private sumByProduct(rows: Array<{ productId: string; quantity: number }>): Map<string, number> {
    const out = new Map<string, number>();
    for (const row of rows) {
      out.set(row.productId, (out.get(row.productId) ?? 0) + row.quantity);
    }
    return out;
  }

  private async allocationView(id: string) {
    const allocation = await this.prisma.allocation.findUniqueOrThrow({
      where: { id },
      include: ALLOCATION_INCLUDE,
    });
    return this.formatAllocation(allocation);
  }

  private formatAllocation(
    allocation: Prisma.AllocationGetPayload<{ include: typeof ALLOCATION_INCLUDE }>,
  ) {
    return {
      id: allocation.id,
      campaignId: allocation.campaignId,
      campaign: allocation.campaign,
      storeId: allocation.storeId,
      store: {
        id: allocation.store.id,
        name: allocation.store.name,
        code: allocation.store.code,
      },
      kind: allocation.kind,
      status: allocation.status,
      allocatedAt: allocation.allocatedAt,
      receivedAt: allocation.receivedAt,
      note: allocation.note,
      lines: allocation.lines.map((line) => ({
        productId: line.productId,
        sku: line.product.sku,
        productName: line.product.name,
        quantity: line.quantity,
      })),
      totalQuantity: allocation.lines.reduce((sum, line) => sum + line.quantity, 0),
    };
  }

  private async transferView(id: string) {
    const transfer = await this.prisma.transfer.findUniqueOrThrow({
      where: { id },
      include: TRANSFER_INCLUDE,
    });
    return this.formatTransfer(transfer);
  }

  private formatTransfer(
    transfer: Prisma.TransferGetPayload<{ include: typeof TRANSFER_INCLUDE }>,
  ) {
    return {
      id: transfer.id,
      fromStore: {
        id: transfer.fromStore.id,
        name: transfer.fromStore.name,
        code: transfer.fromStore.code,
      },
      toStore: {
        id: transfer.toStore.id,
        name: transfer.toStore.name,
        code: transfer.toStore.code,
      },
      campaignId: transfer.campaignId,
      campaign: transfer.campaign,
      productId: transfer.productId,
      product: transfer.product,
      lotId: transfer.lotId,
      lot: transfer.lot,
      quantity: transfer.quantity,
      receivedQuantity: transfer.receivedQuantity,
      discrepancyQuantity: transfer.discrepancyQuantity,
      discrepancyReason: transfer.discrepancyReason,
      status: transfer.status,
      sentAt: transfer.sentAt,
      receivedAt: transfer.receivedAt,
      note: transfer.note,
      receipts: transfer.receipts,
    };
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

  private async migrateConsignedShareOnTransfer(
    tx: Prisma.TransactionClient,
    opts: {
      campaignId: string;
      productId: string;
      fromStoreId: string;
      toStoreId: string;
      quantity: number;
      actorId: string;
    },
  ): Promise<void> {
    const sourceListings = await tx.resaleListing.findMany({
      where: {
        campaignId: opts.campaignId,
        productId: opts.productId,
        storeId: opts.fromStoreId,
        participationId: { not: null },
        deletedAt: null,
        quantityRemaining: { gt: 0 },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    let toMove = opts.quantity;
    for (const src of sourceListings) {
      if (toMove <= 0 || !src.participationId) break;
      const moved = Math.min(src.quantityRemaining, toMove);
      if (moved <= 0) continue;

      await tx.resaleListing.update({
        where: { id: src.id },
        data: { quantityRemaining: { decrement: moved } },
      });

      // Shrink source store RESALE allocation line(s) for this participant so
      // consigned == sold + remaining holds per store.
      const srcAllocs = await tx.allocationLine.findMany({
        where: {
          productId: opts.productId,
          quantity: { gt: 0 },
          allocation: {
            participationId: src.participationId,
            storeId: opts.fromStoreId,
            kind: 'RESALE',
            status: { not: 'CANCELLED' },
          },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, allocationId: true, quantity: true },
      });
      let allocReduce = moved;
      for (const al of srcAllocs) {
        if (allocReduce <= 0) break;
        const cut = Math.min(al.quantity, allocReduce);
        if (cut === al.quantity) {
          await tx.allocationLine.delete({ where: { id: al.id } });
          const leftInAlloc = await tx.allocationLine.count({
            where: { allocationId: al.allocationId },
          });
          if (leftInAlloc === 0) {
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
        allocReduce -= cut;
      }

      // Create or top up destination store RESALE listing + RECEIVED allocation.
      const destListing = await tx.resaleListing.findFirst({
        where: {
          campaignId: opts.campaignId,
          productId: opts.productId,
          storeId: opts.toStoreId,
          participationId: src.participationId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (destListing) {
        await tx.resaleListing.update({
          where: { id: destListing.id },
          data: { quantityRemaining: { increment: moved }, isActive: true },
        });
      } else {
        await tx.resaleListing.create({
          data: {
            campaignId: opts.campaignId,
            participationId: src.participationId,
            productId: opts.productId,
            lotId: src.lotId,
            storeId: opts.toStoreId,
            title: src.title,
            salePrice: src.salePrice,
            retailerShareAmount: src.retailerShareAmount,
            currency: src.currency,
            quantityRemaining: moved,
            isActive: true,
          },
        });
      }

      await tx.allocation.create({
        data: {
          campaignId: opts.campaignId,
          participationId: src.participationId,
          storeId: opts.toStoreId,
          kind: 'RESALE',
          status: 'RECEIVED',
          allocatedById: opts.actorId,
          receivedAt: new Date(),
          note: 'Điều chuyển hàng ký gửi sang điểm bán nhận',
          lines: {
            create: [{ productId: opts.productId, quantity: moved }],
          },
        },
      });

      toMove -= moved;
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
