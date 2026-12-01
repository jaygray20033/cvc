import { randomBytes } from 'node:crypto';

import { Role } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MovementType, Prisma, type RetailReturn } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { LedgerService } from '../common/ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  ApproveRetailReturnInput,
  CreateRetailReturnInput,
  ListRetailReturnsQueryInput,
  RejectRetailReturnInput,
} from './retail-returns.dto';
import { RetailSettlementsService } from './retail-settlements.service';
import { moveStock } from './retail-stock';

// P4.45 — faulty/returned goods at a point of sale. A request keeps its photo
// evidence and lines; approval either restocks the units (append-only RETURN
// movement) or scraps them. Open settlements are recomputed; a settlement that
// was already approved gets a correcting ledger entry instead.
const RETURN_NOT_FOUND = 'Không tìm thấy yêu cầu trả hàng.';
const STAFF_ROLES: string[] = [Role.Admin, Role.Sales];

interface ResolvedReturnLine {
  productId: string;
  quantity: number;
  unitPrice: Prisma.Decimal;
  amount: Prisma.Decimal;
}

@Injectable()
export class RetailReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly ledger: LedgerService,
    private readonly settlements: RetailSettlementsService,
    private readonly audit: AuditService,
  ) {}

  // POST /retail/returns
  async create(actor: AccessPayload, input: CreateRetailReturnInput) {
    const store = await this.loadStore(input.storeId);
    this.assertStoreAccess(actor, store);
    const sale = input.saleId
      ? await this.prisma.sale.findUnique({
          where: { id: input.saleId },
          include: { lines: true },
        })
      : null;
    if (input.saleId && !sale) throw new NotFoundException('Giao dịch bán không tồn tại.');
    if (sale && sale.storeId !== store.id) {
      throw new BadRequestException('Giao dịch bán không thuộc điểm bán này.');
    }

    const lines = await this.resolveLines(input, sale);
    const refundAmount = lines.reduce((sum, line) => sum.plus(line.amount), new Prisma.Decimal(0));
    const created = await this.prisma.retailReturn.create({
      data: {
        returnNo: this.nextNo(),
        storeId: store.id,
        saleId: sale?.id ?? null,
        reason: input.reason.slice(0, 1000),
        photos: input.photos as unknown as Prisma.InputJsonValue,
        status: 'REQUESTED',
        refundAmount,
        currency: 'VND',
        requestedById: actor.sub,
        lines: {
          create: lines.map((line) => ({
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            amount: line.amount,
          })),
        },
      },
      select: { id: true },
    });

    await this.notifyAdmins('retail.return_requested', {
      returnId: created.id,
      storeName: store.name,
      refundAmount: refundAmount.toFixed(2),
      reason: input.reason,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail_return.requested',
      entityType: 'RetailReturn',
      entityId: created.id,
      after: {
        storeId: store.id,
        saleId: sale?.id ?? null,
        reason: input.reason,
        lines: lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
          amount: line.amount.toFixed(2),
        })),
      },
    });
    return this.view(created.id);
  }

  // POST /admin/retail-returns/:id/approve
  async approve(actor: AccessPayload, returnId: string, input: ApproveRetailReturnInput) {
    const record = await this.load(returnId);
    if (record.status !== 'REQUESTED') {
      throw this.conflict('INVALID_RETURN_STATE', 'Yêu cầu trả hàng không còn chờ duyệt.');
    }
    const store = await this.loadStore(record.storeId);
    const sale = record.saleId
      ? await this.prisma.sale.findUnique({
          where: { id: record.saleId },
          select: { id: true, campaignId: true, soldAt: true },
        })
      : null;
    const restock = input.resolution === 'RESTOCK' || input.resolution === 'EXCHANGE';
    const refundAmount =
      input.resolution === 'EXCHANGE' ? new Prisma.Decimal(0) : record.refundAmount;
    const at = sale?.soldAt ?? record.createdAt;

    const settlementId = await this.prisma.$transaction(async (tx) => {
      if (restock) {
        await this.restockLines(tx, record, sale?.campaignId ?? null, actor.sub);
      }
      await tx.retailReturn.update({
        where: { id: record.id },
        data: {
          status: 'APPROVED',
          resolution: input.resolution,
          refundAmount,
          decidedById: actor.sub,
          decidedAt: new Date(),
          decisionNote: input.note?.slice(0, 1000) ?? null,
          restockedAt: restock ? new Date() : null,
        },
      });

      // Open settlements are recomputed from the sales/returns source of truth,
      // so no extra ledger entry is needed. An already-approved settlement is
      // immutable and gets a correcting entry below.
      const open = await this.settlements.recomputeForReturn(tx, record.storeId, at);
      if (open) {
        await tx.retailReturn.update({
          where: { id: record.id },
          data: { settlementId: open },
        });
        return open;
      }
      const approved = await tx.settlement.findFirst({
        where: {
          storeId: record.storeId,
          status: { in: ['APPROVED', 'PAID'] },
          periodStart: { lte: at },
          periodEnd: { gte: at },
        },
        select: { id: true },
      });
      if (!approved || refundAmount.lte(0)) return null;
      const ledger = await this.ledger.post(tx, {
        type: 'REFUND',
        refType: 'retail_return',
        refId: record.id,
        currency: record.currency,
        createdById: actor.sub,
        note: `Giảm doanh thu do trả hàng ${record.returnNo}`,
        idempotencyKey: `retail-return:${record.id}`,
        lines: [
          {
            accountCode: 'REV-RETAIL-SALES',
            accountName: 'Doanh thu bán giùm',
            accountType: 'REVENUE',
            side: 'DEBIT',
            amount: refundAmount,
          },
          {
            accountCode: `CVC-SETTLE-${record.storeId}`,
            accountName: `Phải thu điểm bán ${record.storeId}`,
            accountType: 'ASSET',
            side: 'CREDIT',
            amount: refundAmount,
          },
        ],
      });
      await tx.retailReturn.update({
        where: { id: record.id },
        data: { settlementId: approved.id, ledgerTransactionId: ledger.transactionId },
      });
      return approved.id;
    });

    if (store.ownerId) {
      await this.notifications.emit('retail.return_approved', store.ownerId, {
        returnId: record.id,
        returnNo: record.returnNo,
        resolution: input.resolution,
        refundAmount: refundAmount.toFixed(2),
      });
    }
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail_return.approved',
      entityType: 'RetailReturn',
      entityId: record.id,
      before: { status: record.status },
      after: {
        status: 'APPROVED',
        resolution: input.resolution,
        refundAmount: refundAmount.toFixed(2),
        settlementId,
      },
    });
    return this.view(record.id);
  }

  // POST /admin/retail-returns/:id/reject
  async reject(actor: AccessPayload, returnId: string, input: RejectRetailReturnInput) {
    const record = await this.load(returnId);
    if (record.status !== 'REQUESTED') {
      throw this.conflict('INVALID_RETURN_STATE', 'Yêu cầu trả hàng không còn chờ duyệt.');
    }
    const store = await this.loadStore(record.storeId);
    await this.prisma.retailReturn.update({
      where: { id: record.id },
      data: {
        status: 'REJECTED',
        decidedById: actor.sub,
        decidedAt: new Date(),
        decisionNote: input.reason.slice(0, 1000),
      },
    });
    if (store.ownerId) {
      await this.notifications.emit('retail.return_rejected', store.ownerId, {
        returnId: record.id,
        returnNo: record.returnNo,
        reason: input.reason,
      });
    }
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail_return.rejected',
      entityType: 'RetailReturn',
      entityId: record.id,
      before: { status: record.status },
      after: { status: 'REJECTED', reason: input.reason },
    });
    return this.view(record.id);
  }

  // GET /retail/returns + GET /admin/retail-returns
  async list(actor: AccessPayload, query: ListRetailReturnsQueryInput) {
    const where: Prisma.RetailReturnWhereInput = {};
    if (query.storeId) where.storeId = query.storeId;
    if (query.status) where.status = query.status;
    if (!this.isStaff(actor)) {
      const stores = await this.prisma.store.findMany({
        where: { ownerId: actor.sub, deletedAt: null },
        select: { id: true },
      });
      where.storeId = { in: stores.map((store) => store.id) };
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.retailReturn.count({ where }),
      this.prisma.retailReturn.findMany({
        where,
        include: { lines: true },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: await this.formatMany(rows),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detail(actor: AccessPayload, returnId: string) {
    const record = await this.load(returnId);
    if (!this.isStaff(actor)) {
      const store = await this.loadStore(record.storeId);
      this.assertStoreAccess(actor, store);
    }
    return this.view(record.id);
  }

  // ------------------------------------------------------------------ helpers

  private async resolveLines(
    input: CreateRetailReturnInput,
    sale: {
      lines: Array<{ productId: string; quantity: number; unitPrice: Prisma.Decimal }>;
    } | null,
  ): Promise<ResolvedReturnLine[]> {
    const ids = input.lines.map((line) => line.productId).filter((id): id is string => Boolean(id));
    const skus = input.lines
      .map((line) => line.sku?.trim())
      .filter((sku): sku is string => Boolean(sku));
    const products = await this.prisma.product.findMany({
      where: { deletedAt: null, OR: [{ id: { in: ids } }, { sku: { in: skus } }] },
      select: { id: true, sku: true, priceRef: true },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    const bySku = new Map(products.map((product) => [product.sku, product]));
    const saleLines = new Map((sale?.lines ?? []).map((line) => [line.productId, line]));
    const seen = new Set<string>();
    const resolved: ResolvedReturnLine[] = [];
    for (const line of input.lines) {
      const product =
        (line.productId ? byId.get(line.productId) : undefined) ??
        (line.sku ? bySku.get(line.sku.trim()) : undefined);
      if (!product) {
        throw new NotFoundException(
          `Không tìm thấy sản phẩm ${line.sku ?? line.productId ?? ''} trong danh mục.`,
        );
      }
      if (seen.has(product.id)) {
        throw new BadRequestException('Mỗi sản phẩm chỉ được xuất hiện một lần trong yêu cầu trả.');
      }
      seen.add(product.id);
      const saleLine = saleLines.get(product.id);
      if (sale && !saleLine) {
        throw new BadRequestException('Sản phẩm trả không có trong giao dịch bán đã chọn.');
      }
      if (saleLine && line.quantity > saleLine.quantity) {
        throw new BadRequestException(
          `Số lượng trả của ${product.sku} vượt số lượng đã bán (${saleLine.quantity}).`,
        );
      }
      const price =
        line.unitPrice !== undefined
          ? new Prisma.Decimal(line.unitPrice.toFixed(2))
          : (saleLine?.unitPrice ??
            (product.priceRef ? new Prisma.Decimal(product.priceRef) : new Prisma.Decimal(0)));
      if (price.lte(0)) {
        throw new BadRequestException(
          `Chưa có đơn giá cho ${product.sku}; vui lòng nhập đơn giá trả lại.`,
        );
      }
      resolved.push({
        productId: product.id,
        quantity: line.quantity,
        unitPrice: price,
        amount: this.money(price.mul(line.quantity)),
      });
    }
    return resolved;
  }

  private async restockLines(
    tx: Prisma.TransactionClient,
    record: RetailReturn,
    campaignId: string | null,
    actorId: string,
  ): Promise<void> {
    const lines = await tx.retailReturnLine.findMany({ where: { retailReturnId: record.id } });
    for (const line of lines) {
      const lot = await this.resolveReturnLot(tx, line.productId, campaignId);
      await moveStock(tx, {
        lotId: lot.id,
        storeId: record.storeId,
        type: MovementType.RETURN,
        quantity: line.quantity,
        referenceType: 'retail_return',
        referenceId: record.id,
        note: `Nhập lại hàng trả ${record.returnNo}`,
        actorId,
      });
    }
  }

  private async resolveReturnLot(
    tx: Prisma.TransactionClient,
    productId: string,
    campaignId: string | null,
  ): Promise<{ id: string }> {
    const existing = await tx.inventoryLot.findFirst({
      where: { productId, ...(campaignId ? { campaignId } : {}) },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (existing) return existing;
    return tx.inventoryLot.create({
      data: {
        productId,
        campaignId,
        lotNo: `RET-${randomBytes(4).toString('hex').toUpperCase()}`,
      },
      select: { id: true },
    });
  }

  private async load(returnId: string): Promise<RetailReturn> {
    const record = await this.prisma.retailReturn.findUnique({ where: { id: returnId } });
    if (!record) throw new NotFoundException(RETURN_NOT_FOUND);
    return record;
  }

  private async loadStore(storeId: string) {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, deletedAt: null },
      select: { id: true, name: true, code: true, ownerId: true },
    });
    if (!store) throw new NotFoundException('Điểm bán không tồn tại.');
    return store;
  }

  private assertStoreAccess(actor: AccessPayload, store: { ownerId: string | null }): void {
    if (this.isStaff(actor) || store.ownerId === actor.sub) return;
    throw new ForbiddenException('Bạn không thao tác được trên điểm bán này.');
  }

  private isStaff(actor: AccessPayload): boolean {
    return STAFF_ROLES.includes(actor.role);
  }

  private async view(id: string) {
    const record = await this.prisma.retailReturn.findUniqueOrThrow({
      where: { id },
      include: { lines: true },
    });
    const [view] = await this.formatMany([record]);
    return view;
  }

  private async formatMany(
    rows: Array<
      RetailReturn & {
        lines: Array<{
          productId: string;
          quantity: number;
          unitPrice: Prisma.Decimal;
          amount: Prisma.Decimal;
        }>;
      }
    >,
  ) {
    const storeIds = [...new Set(rows.map((row) => row.storeId))];
    const productIds = [...new Set(rows.flatMap((row) => row.lines.map((line) => line.productId)))];
    const [stores, products] = await Promise.all([
      this.prisma.store.findMany({
        where: { id: { in: storeIds } },
        select: { id: true, name: true, code: true },
      }),
      this.prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, sku: true, name: true },
      }),
    ]);
    const storeById = new Map(stores.map((store) => [store.id, store]));
    const productById = new Map(products.map((product) => [product.id, product]));
    return rows.map((row) => ({
      id: row.id,
      returnNo: row.returnNo,
      storeId: row.storeId,
      store: storeById.get(row.storeId) ?? null,
      saleId: row.saleId,
      reason: row.reason,
      photos: row.photos,
      status: row.status,
      resolution: row.resolution,
      refundAmount: Number(row.refundAmount),
      currency: row.currency,
      requestedById: row.requestedById,
      decidedById: row.decidedById,
      decidedAt: row.decidedAt,
      decisionNote: row.decisionNote,
      restockedAt: row.restockedAt,
      settlementId: row.settlementId,
      ledgerTransactionId: row.ledgerTransactionId,
      lines: row.lines.map((line) => ({
        productId: line.productId,
        product: productById.get(line.productId) ?? null,
        quantity: line.quantity,
        unitPrice: Number(line.unitPrice),
        amount: Number(line.amount),
      })),
      totalQuantity: row.lines.reduce((sum, line) => sum + line.quantity, 0),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  private money(value: Prisma.Decimal): Prisma.Decimal {
    return new Prisma.Decimal(value.toFixed(2));
  }

  private nextNo(): string {
    return `CVC-RET-${Date.now().toString(36).toUpperCase()}${randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;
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

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }
}
