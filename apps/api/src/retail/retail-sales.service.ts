import { createHash, randomBytes } from 'node:crypto';

import { Role } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MovementType, Prisma, SaleSource } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { lockRetailStore } from './retail-sale-lots';
import type {
  CreateSaleInput,
  ImportSalesInput,
  ListSalesQueryInput,
  PosSyncInput,
  ReverseSaleInput,
  SaleLineInput,
  ScanSaleInput,
} from './retail-sales.dto';
import {
  applyDeduction,
  lockBalances,
  type LockedBalance,
  moveStock,
  planDeduction,
  stockByProduct,
  StockShortError,
} from './retail-stock';

// P4.42 — POS sale recording. Every sale deducts store stock inside the same
// transaction (never negative), carries the actual line price for
// reconciliation, and is deduped by clientRef / import file hash. Cancelling is
// a reversal row, never a delete.
const SALE_NOT_FOUND = 'Không tìm thấy giao dịch bán.';
const IMPORT_NOT_FOUND = 'Không tìm thấy lần nhập bán.';
const STAFF_ROLES: string[] = [Role.Admin, Role.Sales];
const MAX_SALE_ROWS = 200;

const SALE_INCLUDE = {
  store: { select: { id: true, name: true, code: true, ownerId: true } },
  campaign: { select: { id: true, name: true, currency: true } },
  soldBy: { select: { id: true, email: true } },
  lines: {
    include: { product: { select: { id: true, sku: true, name: true } } },
    orderBy: { productId: 'asc' },
  },
  reversalOf: { select: { id: true, saleNo: true, status: true } },
  reversedBySale: { select: { id: true, saleNo: true, kind: true, status: true } },
} satisfies Prisma.SaleInclude;

interface ParsedRow {
  line: number;
  values: Record<string, string>;
}

interface ImportError {
  line: number;
  code: string;
  message: string;
  sku?: string;
}

interface ValidImportRow {
  line: number;
  productId: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  soldAt: Date | null;
}

interface ResolvedLine {
  productId: string;
  quantity: number;
  unitPrice: number;
}

@Injectable()
export class RetailSalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------- manual sale

  async create(actor: AccessPayload, input: CreateSaleInput) {
    const store = await this.findStore(input.storeId);
    return this.createInternal(actor, store, input, 'MANUAL');
  }

  // ---------------------------------------------------------------- QR scan

  async scan(actor: AccessPayload, input: ScanSaleInput) {
    const store = await this.findStore(input.storeId);
    const product = await this.prisma.product.findFirst({
      where: { deletedAt: null, OR: [{ id: input.code }, { sku: input.code }] },
      select: { id: true, sku: true, name: true, priceRef: true },
    });
    let productId = product?.id;
    let parsedPrice: number | null = null;
    if (productId) {
      parsedPrice = product?.priceRef ? Number(product.priceRef) : null;
    } else {
      const listing = await this.prisma.resaleListing.findFirst({
        where: { id: input.code, isActive: true, deletedAt: null },
        select: { productId: true, salePrice: true },
      });
      if (listing) {
        productId = listing.productId;
        parsedPrice = Number(listing.salePrice);
      }
    }
    if (!productId) {
      throw new NotFoundException('Mã quét không khớp sản phẩm hoặc mặt hàng nhận bán nào.');
    }
    const unitPrice = input.unitPrice ?? parsedPrice;
    if (unitPrice === null) {
      throw new BadRequestException('Chưa có giá bán cho mã này, vui lòng nhập giá thực tế.');
    }
    return this.createInternal(
      actor,
      store,
      {
        storeId: input.storeId,
        campaignId: input.campaignId,
        clientRef: input.clientRef,
        note: input.note,
        lines: [{ productId, quantity: input.quantity, unitPrice }],
      },
      'SCAN',
    );
  }

  // ---------------------------------------------------------------- POS sync

  async posSync(actor: AccessPayload, input: PosSyncInput) {
    const store = await this.findStore(input.storeId);
    this.assertStoreAccess(actor, store);
    const results: Array<{
      externalId: string;
      status: 'CREATED' | 'SKIPPED' | 'FAILED';
      saleId?: string;
      code?: string;
      message?: string;
    }> = [];
    let created = 0;
    let skipped = 0;
    let failed = 0;

    for (const transaction of input.transactions) {
      const clientRef = `pos:${input.storeId}:${transaction.externalId}`;
      const existing = await this.prisma.sale.findUnique({
        where: { clientRef },
        select: { id: true },
      });
      if (existing) {
        skipped += 1;
        results.push({
          externalId: transaction.externalId,
          status: 'SKIPPED',
          saleId: existing.id,
        });
        continue;
      }
      try {
        const sale = await this.createInternal(
          actor,
          store,
          {
            storeId: input.storeId,
            clientRef,
            soldAt: transaction.soldAt,
            note: transaction.note,
            lines: transaction.lines,
          },
          'POS_SYNC',
        );
        created += 1;
        results.push({ externalId: transaction.externalId, status: 'CREATED', saleId: sale.id });
      } catch (error) {
        failed += 1;
        const info = this.errorInfo(error);
        results.push({
          externalId: transaction.externalId,
          status: 'FAILED',
          code: info.code,
          message: info.message,
        });
      }
    }
    return { created, skipped, failed, results };
  }

  // -------------------------------------------------------------- CSV import

  async importSales(actor: AccessPayload, input: ImportSalesInput) {
    const store = await this.findStore(input.storeId);
    this.assertStoreAccess(actor, store);

    const fileHash = createHash('sha256').update(input.content, 'utf8').digest('hex');
    const duplicate = await this.prisma.saleImport.findUnique({
      where: { fileHash },
      select: { id: true },
    });
    if (duplicate) {
      throw this.conflict(
        'SALE_IMPORT_DUPLICATE',
        `Tệp này đã được nhập trước đó (mã ${duplicate.id}).`,
        { importId: duplicate.id },
      );
    }

    const parsed = parseCsv(input.content);
    const { valid, errors } = await this.validateImportRows(parsed, store.id, input.campaignId);
    const preview = {
      fileName: input.fileName,
      fileHash,
      totalRows: parsed.length,
      successRows: valid.length,
      failedRows: errors.length,
      status:
        errors.length > 0
          ? input.onError === 'skip' && valid.length > 0
            ? 'PARTIAL'
            : 'FAILED'
          : 'COMPLETED',
      errors,
      rows: valid.map((row) => ({
        line: row.line,
        sku: row.sku,
        quantity: row.quantity,
        unitPrice: row.unitPrice,
        soldAt: row.soldAt,
      })),
    };
    if (input.dryRun) return preview;

    // 'abort' cancels the whole file; the batch row is still kept so the
    // cashier/ops can see which lines failed.
    if (errors.length > 0 && input.onError === 'abort') {
      const batch = await this.prisma.saleImport.create({
        data: {
          fileName: input.fileName,
          fileHash,
          storeId: store.id,
          totalRows: parsed.length,
          successRows: 0,
          failedRows: errors.length,
          status: 'FAILED',
          errors: errors as unknown as Prisma.InputJsonValue,
          uploadedById: actor.sub,
        },
        select: { id: true },
      });
      await this.audit.log({
        actorId: actor.sub,
        actorRole: actor.role,
        action: 'sale.import_failed',
        entityType: 'SaleImport',
        entityId: batch.id,
        after: { totalRows: parsed.length, failedRows: errors.length, onError: input.onError },
      });
      // Nothing was written, so the result reports no successful rows even
      // though some lines were individually valid.
      return { ...preview, successRows: 0, status: 'FAILED', importId: batch.id };
    }

    // 'skip' imports the valid rows; when every row is invalid the batch is
    // FAILED and no sale is written.
    if (valid.length === 0) {
      const batch = await this.prisma.saleImport.create({
        data: {
          fileName: input.fileName,
          fileHash,
          storeId: store.id,
          totalRows: parsed.length,
          successRows: 0,
          failedRows: errors.length,
          status: 'FAILED',
          errors: errors as unknown as Prisma.InputJsonValue,
          uploadedById: actor.sub,
        },
        select: { id: true },
      });
      return { ...preview, importId: batch.id };
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const batch = await tx.saleImport.create({
          data: {
            fileName: input.fileName,
            fileHash,
            storeId: store.id,
            totalRows: parsed.length,
            failedRows: errors.length,
            status: 'PROCESSING',
            errors: errors.length ? (errors as unknown as Prisma.InputJsonValue) : undefined,
            uploadedById: actor.sub,
          },
          select: { id: true },
        });
        const productIds = [...new Set(valid.map((row) => row.productId))];
        const balances = await lockBalances(tx, {
          storeId: store.id,
          productIds,
          campaignId: input.campaignId ?? null,
        });
        for (const row of valid) {
          let plan: Array<{ balance: LockedBalance; take: number }>;
          try {
            plan = planDeduction(balances, row.productId, row.quantity);
          } catch (error) {
            if (error instanceof StockShortError) {
              throw this.conflict(
                'SALE_STOCK_SHORT',
                `Dòng ${row.line}: SKU ${row.sku} chỉ còn ${error.available} đơn vị.`,
              );
            }
            throw error;
          }
          const inferredRowCampaignIds = new Set(
            plan.map((p) => p.balance.campaignId).filter((cid): cid is string => Boolean(cid)),
          );
          const resolvedRowCampaignId =
            input.campaignId ??
            (inferredRowCampaignIds.size === 1 ? [...inferredRowCampaignIds][0] : null);

          const sale = await tx.sale.create({
            data: {
              saleNo: this.nextSaleNo(),
              storeId: store.id,
              campaignId: resolvedRowCampaignId,
              saleImportId: batch.id,
              soldById: actor.sub,
              soldAt: row.soldAt ?? new Date(),
              totalAmount: this.money(row.quantity * row.unitPrice),
              currency: 'VND',
              source: 'IMPORT',
              status: 'COMPLETED',
              kind: 'SALE',
              clientRef: `import:${batch.id}:${row.line}`,
              note: `Nhập từ ${input.fileName}`.slice(0, 500),
              lines: {
                create: [
                  {
                    productId: row.productId,
                    quantity: row.quantity,
                    unitPrice: this.money(row.unitPrice),
                    currency: 'VND',
                  },
                ],
              },
            },
            select: { id: true },
          });
          await applyDeduction(tx, plan, {
            storeId: store.id,
            type: MovementType.ISSUE,
            referenceType: 'sale',
            referenceId: sale.id,
            note: 'Bán hàng nhập từ tệp',
            actorId: actor.sub,
          });
          await this.shrinkConsignedListings(tx, store.id, plan);
        }
        const status = errors.length > 0 ? 'PARTIAL' : 'COMPLETED';
        await tx.saleImport.update({
          where: { id: batch.id },
          data: { status, successRows: valid.length, failedRows: errors.length },
        });
        return { importId: batch.id, status };
      });

      await this.audit.log({
        actorId: actor.sub,
        actorRole: actor.role,
        action: 'sale.imported',
        entityType: 'SaleImport',
        entityId: result.importId,
        after: {
          status: result.status,
          totalRows: parsed.length,
          successRows: valid.length,
          failedRows: errors.length,
        },
      });
      return { ...preview, ...result };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw this.conflict('SALE_IMPORT_DUPLICATE', 'Tệp này đã được nhập trước đó.');
      }
      throw error;
    }
  }

  async importResult(actor: AccessPayload, importId: string) {
    const batch = await this.prisma.saleImport.findUnique({
      where: { id: importId },
      include: {
        store: { select: { id: true, name: true, code: true, ownerId: true } },
        sales: {
          select: { id: true, saleNo: true, totalAmount: true, soldAt: true },
          orderBy: { soldAt: 'asc' },
        },
      },
    });
    if (!batch) throw new NotFoundException(IMPORT_NOT_FOUND);
    this.assertStoreAccess(actor, batch.store);
    return {
      id: batch.id,
      fileName: batch.fileName,
      fileHash: batch.fileHash,
      store: { id: batch.store.id, name: batch.store.name, code: batch.store.code },
      status: batch.status,
      totalRows: batch.totalRows,
      successRows: batch.successRows,
      failedRows: batch.failedRows,
      errors: batch.errors,
      sales: batch.sales.map((sale) => ({
        id: sale.id,
        saleNo: sale.saleNo,
        totalAmount: Number(sale.totalAmount),
        soldAt: sale.soldAt,
      })),
    };
  }

  template(): string {
    return [
      'sku,quantity,unitPrice,soldAt',
      'CVC-001,2,120000,2026-12-01',
      'CVC-002,1,85000,2026-12-01 09:30:00',
    ].join('\r\n');
  }

  // ------------------------------------------------------------- reversal

  async reverse(actor: AccessPayload, saleId: string, input: ReverseSaleInput) {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: SALE_INCLUDE,
    });
    if (!sale) throw new NotFoundException(SALE_NOT_FOUND);
    this.assertStoreAccess(actor, sale.store);
    if (sale.kind !== 'SALE') {
      throw this.conflict('SALE_NOT_REVERSIBLE', 'Giao dịch đảo không thể đảo lại.');
    }
    if (sale.status === 'REVERSED') {
      throw this.conflict('SALE_ALREADY_REVERSED', 'Giao dịch này đã được đảo trước đó.');
    }
    const existingReversal = await this.prisma.sale.findUnique({
      where: { reversalOfId: sale.id },
      select: { id: true },
    });
    if (existingReversal) {
      throw this.conflict('SALE_ALREADY_REVERSED', 'Giao dịch này đã được đảo trước đó.');
    }

    let reversalId: string;
    try {
      reversalId = await this.prisma.$transaction(async (tx) => {
        await lockRetailStore(tx, sale.storeId);
        if (
          await tx.retailReturn.findFirst({
            where: { saleId: sale.id, status: { in: ['REQUESTED', 'APPROVED'] } },
            select: { id: true },
          })
        ) {
          throw this.conflict(
            'SALE_HAS_RETURNS',
            'Giao dịch đã có phiếu trả đang chờ hoặc được duyệt.',
          );
        }
        const movements = await tx.inventoryMovement.findMany({
          where: {
            referenceType: 'sale',
            referenceId: sale.id,
            storeId: sale.storeId,
            quantity: { lt: 0 },
          },
          select: { lotId: true, quantity: true },
        });
        for (const movement of movements) {
          await moveStock(tx, {
            lotId: movement.lotId,
            storeId: sale.storeId,
            type: MovementType.ADJUST,
            quantity: Math.abs(movement.quantity),
            referenceType: 'sale_reversal',
            referenceId: sale.id,
            note: 'Hoàn tồn do đảo giao dịch bán',
            actorId: actor.sub,
          });
        }
        if (sale.campaignId) {
          await this.restoreConsignedListings(
            tx,
            sale.storeId,
            sale.campaignId,
            sale.lines.map((line) => ({ productId: line.productId, quantity: line.quantity })),
          );
        }
        const reversal = await tx.sale.create({
          data: {
            saleNo: this.nextSaleNo(),
            storeId: sale.storeId,
            campaignId: sale.campaignId,
            soldById: actor.sub,
            soldAt: new Date(),
            totalAmount: sale.totalAmount,
            currency: sale.currency,
            source: sale.source,
            status: 'COMPLETED',
            kind: 'REVERSAL',
            clientRef: `reversal:${sale.id}`,
            reversalOfId: sale.id,
            note: `Đảo giao dịch ${sale.saleNo ?? sale.id}: ${input.reason}`.slice(0, 500),
            lines: {
              create: sale.lines.map((line) => ({
                productId: line.productId,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                currency: line.currency,
              })),
            },
          },
          select: { id: true },
        });
        await tx.sale.update({
          where: { id: sale.id },
          data: {
            status: 'REVERSED',
            reversedById: actor.sub,
            reversedAt: new Date(),
            reversalReason: input.reason.slice(0, 500),
          },
        });
        return reversal.id;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw this.conflict('SALE_ALREADY_REVERSED', 'Giao dịch này đã được đảo trước đó.');
      }
      throw error;
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sale.reversed',
      entityType: 'Sale',
      entityId: sale.id,
      before: { status: sale.status },
      after: { status: 'REVERSED', reversalId, reason: input.reason },
    });
    return {
      originalSaleId: sale.id,
      reversal: await this.saleView(reversalId),
    };
  }

  // ---------------------------------------------------------------- reads

  async list(actor: AccessPayload, query: ListSalesQueryInput) {
    const and: Prisma.SaleWhereInput[] = [];
    if (query.storeId) and.push({ storeId: query.storeId });
    if (query.campaignId) and.push({ campaignId: query.campaignId });
    if (query.status) and.push({ status: query.status });
    if (query.source) and.push({ source: query.source });
    if (query.from || query.to) {
      and.push({
        soldAt: {
          ...(query.from ? { gte: query.from } : {}),
          ...(query.to ? { lte: query.to } : {}),
        },
      });
    }
    if (!this.isStaff(actor)) and.push({ store: { ownerId: actor.sub } });
    const where: Prisma.SaleWhereInput = and.length ? { AND: and } : {};

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.sale.count({ where }),
      this.prisma.sale.findMany({
        where,
        include: SALE_INCLUDE,
        orderBy: { soldAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: rows.map((row) => this.formatSale(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detail(actor: AccessPayload, saleId: string) {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: SALE_INCLUDE,
    });
    if (!sale) throw new NotFoundException(SALE_NOT_FOUND);
    this.assertStoreAccess(actor, sale.store);
    return this.formatSale(sale);
  }

  // ------------------------------------------------------------------ core

  private async createInternal(
    actor: AccessPayload,
    store: { id: string; name: string; code: string | null; ownerId: string | null },
    input: {
      storeId: string;
      campaignId?: string;
      clientRef?: string;
      soldAt?: Date;
      note?: string;
      lines: SaleLineInput[];
    },
    source: SaleSource,
  ) {
    this.assertStoreAccess(actor, store);
    const lines = await this.resolveLines(input.lines);
    if (input.clientRef) {
      const duplicate = await this.prisma.sale.findUnique({
        where: { clientRef: input.clientRef },
        select: { id: true, saleNo: true },
      });
      if (duplicate) {
        throw this.conflict(
          'SALE_DUPLICATE',
          `Mã giao dịch ${input.clientRef} đã được ghi nhận (${duplicate.saleNo ?? duplicate.id}).`,
          { saleId: duplicate.id },
        );
      }
    }
    const totalCents = lines.reduce(
      (sum, line) => sum + line.quantity * Math.round(line.unitPrice * 100),
      0,
    );

    let saleId: string;
    try {
      saleId = await this.prisma.$transaction(async (tx) => {
        const balances = await lockBalances(tx, {
          storeId: store.id,
          productIds: lines.map((line) => line.productId),
          campaignId: input.campaignId ?? null,
        });
        const plans: Array<{
          line: ResolvedLine;
          plan: Array<{ balance: LockedBalance; take: number }>;
        }> = [];
        for (const line of lines) {
          const sku = line.productId;
          try {
            plans.push({ line, plan: planDeduction(balances, line.productId, line.quantity) });
          } catch (error) {
            if (error instanceof StockShortError) {
              throw this.conflict(
                'SALE_STOCK_SHORT',
                `Không đủ tồn: sản phẩm ${sku} chỉ còn ${error.available} đơn vị.`,
                { productId: line.productId, available: error.available },
              );
            }
            throw error;
          }
        }
        const inferredCampaignIds = new Set(
          plans
            .flatMap((item) => item.plan.map((p) => p.balance.campaignId))
            .filter((cid): cid is string => Boolean(cid)),
        );
        const resolvedCampaignId =
          input.campaignId ?? (inferredCampaignIds.size === 1 ? [...inferredCampaignIds][0] : null);

        const sale = await tx.sale.create({
          data: {
            saleNo: this.nextSaleNo(),
            storeId: store.id,
            campaignId: resolvedCampaignId,
            soldById: actor.sub,
            soldAt: input.soldAt ?? new Date(),
            totalAmount: this.money(totalCents / 100),
            currency: 'VND',
            note: input.note?.slice(0, 500) ?? null,
            source,
            status: 'COMPLETED',
            kind: 'SALE',
            clientRef: input.clientRef ?? null,
            lines: {
              create: lines.map((line) => ({
                productId: line.productId,
                quantity: line.quantity,
                unitPrice: this.money(line.unitPrice),
                currency: 'VND',
              })),
            },
          },
          select: { id: true },
        });
        for (const item of plans) {
          await applyDeduction(tx, item.plan, {
            storeId: store.id,
            type: MovementType.ISSUE,
            referenceType: 'sale',
            referenceId: sale.id,
            note: 'Bán hàng tại điểm bán',
            actorId: actor.sub,
          });
          await this.shrinkConsignedListings(tx, store.id, item.plan);
        }
        return sale.id;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw this.conflict('SALE_DUPLICATE', 'Mã giao dịch đã được ghi nhận trước đó.');
      }
      throw error;
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sale.created',
      entityType: 'Sale',
      entityId: saleId,
      after: { source, storeId: store.id, lines, totalCents: totalCents },
    });
    return this.saleView(saleId);
  }

  private async resolveLines(input: SaleLineInput[]): Promise<ResolvedLine[]> {
    if (input.length > MAX_SALE_ROWS) {
      throw new BadRequestException(`Một giao dịch tối đa ${MAX_SALE_ROWS} dòng.`);
    }
    const ids = input.map((line) => line.productId).filter((id): id is string => Boolean(id));
    const skus = input.map((line) => line.sku?.trim()).filter((sku): sku is string => Boolean(sku));
    if (ids.length === 0 && skus.length === 0) {
      throw new BadRequestException('Giao dịch bán cần ít nhất một sản phẩm.');
    }
    const products = await this.prisma.product.findMany({
      where: {
        deletedAt: null,
        OR: [{ id: { in: ids } }, { sku: { in: skus } }],
      },
      select: { id: true, sku: true },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    const bySku = new Map(products.map((product) => [product.sku, product]));
    const resolved: ResolvedLine[] = [];
    for (const line of input) {
      const product =
        (line.productId ? byId.get(line.productId) : undefined) ??
        (line.sku ? bySku.get(line.sku.trim()) : undefined);
      if (!product) {
        throw new NotFoundException(
          `Không tìm thấy sản phẩm ${line.sku ?? line.productId ?? ''} trong danh mục.`,
        );
      }
      resolved.push({
        productId: product.id,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
      });
    }
    return resolved;
  }

  private async validateImportRows(
    rows: ParsedRow[],
    storeId: string,
    campaignId?: string,
  ): Promise<{ valid: ValidImportRow[]; errors: ImportError[] }> {
    const valid: ValidImportRow[] = [];
    const errors: ImportError[] = [];
    const skus = [
      ...new Set(rows.map((row) => (row.values.sku ?? '').trim()).filter((sku) => sku.length > 0)),
    ];
    const products = await this.prisma.product.findMany({
      where: { sku: { in: skus }, deletedAt: null },
      select: { id: true, sku: true },
    });
    const bySku = new Map(products.map((product) => [product.sku, product.id]));
    const available = await stockByProduct(this.prisma, {
      storeId,
      productIds: products.map((product) => product.id),
      campaignId: campaignId ?? null,
    });

    for (const row of rows) {
      const sku = (row.values.sku ?? '').trim();
      if (!sku) {
        errors.push({ line: row.line, code: 'SALE_SKU_REQUIRED', message: 'Thiếu SKU.' });
        continue;
      }
      const productId = bySku.get(sku);
      if (!productId) {
        errors.push({
          line: row.line,
          code: 'SALE_SKU_UNKNOWN',
          message: `SKU ${sku} không có trong danh mục.`,
          sku,
        });
        continue;
      }
      const quantityText = (row.values.quantity ?? '').trim();
      if (!/^\d+$/.test(quantityText)) {
        errors.push({
          line: row.line,
          code: 'SALE_QUANTITY_INVALID',
          message: `Số lượng "${quantityText}" phải là số nguyên dương.`,
          sku,
        });
        continue;
      }
      const quantity = Number(quantityText);
      if (quantity < 1) {
        errors.push({
          line: row.line,
          code: 'SALE_QUANTITY_INVALID',
          message: 'Số lượng bán phải lớn hơn 0.',
          sku,
        });
        continue;
      }
      const priceText = (row.values.unitprice ?? row.values.unitPrice ?? '').trim();
      const unitPrice = Number(priceText);
      if (
        !priceText ||
        !Number.isFinite(unitPrice) ||
        unitPrice < 0 ||
        Math.abs(unitPrice * 100 - Math.round(unitPrice * 100)) > 1e-6
      ) {
        errors.push({
          line: row.line,
          code: 'SALE_PRICE_INVALID',
          message: `Đơn giá "${priceText}" không hợp lệ (tối đa 2 chữ số thập phân, không âm).`,
          sku,
        });
        continue;
      }
      const dateText = (row.values.soldat ?? row.values.soldAt ?? '').trim();
      let soldAt: Date | null = null;
      if (dateText) {
        soldAt = new Date(dateText);
        if (Number.isNaN(soldAt.getTime())) {
          errors.push({
            line: row.line,
            code: 'SALE_DATE_INVALID',
            message: `Ngày bán "${dateText}" không hợp lệ.`,
            sku,
          });
          continue;
        }
      }
      const left = available.get(productId) ?? 0;
      if (left < quantity) {
        errors.push({
          line: row.line,
          code: 'SALE_STOCK_SHORT',
          message: `SKU ${sku} chỉ còn ${left} đơn vị, không đủ ${quantity}.`,
          sku,
        });
        continue;
      }
      available.set(productId, left - quantity);
      valid.push({ line: row.line, productId, sku, quantity, unitPrice, soldAt });
    }
    return { valid, errors };
  }

  private async saleView(id: string) {
    const sale = await this.prisma.sale.findUniqueOrThrow({
      where: { id },
      include: SALE_INCLUDE,
    });
    return this.formatSale(sale);
  }

  private formatSale(sale: Prisma.SaleGetPayload<{ include: typeof SALE_INCLUDE }>) {
    return {
      id: sale.id,
      saleNo: sale.saleNo,
      store: {
        id: sale.store.id,
        name: sale.store.name,
        code: sale.store.code,
      },
      campaignId: sale.campaignId,
      campaign: sale.campaign,
      source: sale.source,
      status: sale.status,
      kind: sale.kind,
      clientRef: sale.clientRef,
      soldAt: sale.soldAt,
      soldBy: sale.soldBy,
      totalAmount: Number(sale.totalAmount),
      currency: sale.currency,
      note: sale.note,
      reversalOfId: sale.reversalOfId,
      reversalOf: sale.reversalOf,
      reversedBySale: sale.reversedBySale,
      reversedAt: sale.reversedAt,
      reversalReason: sale.reversalReason,
      totalQuantity: sale.lines.reduce((sum, line) => sum + line.quantity, 0),
      lines: sale.lines.map((line) => ({
        productId: line.productId,
        sku: line.product.sku,
        productName: line.product.name,
        quantity: line.quantity,
        unitPrice: Number(line.unitPrice),
        currency: line.currency,
        lineTotal: line.quantity * Number(line.unitPrice),
      })),
    };
  }

  private async findStore(storeId: string) {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, deletedAt: null, isActive: true },
      select: { id: true, name: true, code: true, ownerId: true },
    });
    if (!store) throw new NotFoundException('Điểm bán không tồn tại hoặc đã ngừng hoạt động.');
    return store;
  }

  private isStaff(actor: AccessPayload): boolean {
    return STAFF_ROLES.includes(actor.role);
  }

  private assertStoreAccess(actor: AccessPayload, store: { ownerId: string | null }): void {
    if (this.isStaff(actor) || store.ownerId === actor.sub) return;
    throw new ForbiddenException('Bạn không thao tác được trên điểm bán này.');
  }

  private money(value: number): Prisma.Decimal {
    return new Prisma.Decimal(value.toFixed(2));
  }

  private nextSaleNo(): string {
    return `CVC-SALE-${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  private errorInfo(error: unknown): { code: string; message: string } {
    if (error instanceof HttpException) {
      const body = error.getResponse();
      if (typeof body === 'string') return { code: 'SALE_FAILED', message: body };
      if (body && typeof body === 'object') {
        const record = body as Record<string, unknown>;
        return {
          code: typeof record.code === 'string' ? record.code : 'SALE_FAILED',
          message:
            typeof record.message === 'string' ? record.message : 'Không ghi được giao dịch.',
        };
      }
    }
    return { code: 'SALE_FAILED', message: 'Không ghi được giao dịch.' };
  }

  private async shrinkConsignedListings(
    tx: Prisma.TransactionClient,
    storeId: string,
    plan: Array<{ balance: LockedBalance; take: number }>,
  ): Promise<void> {
    for (const { balance, take } of plan) {
      if (!balance.campaignId || take <= 0) continue;
      const listings = await tx.resaleListing.findMany({
        where: {
          storeId,
          productId: balance.productId,
          campaignId: balance.campaignId,
          deletedAt: null,
          quantityRemaining: { gt: 0 },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, quantityRemaining: true },
      });
      let remaining = take;
      for (const listing of listings) {
        if (remaining <= 0) break;
        const deduct = Math.min(listing.quantityRemaining, remaining);
        if (deduct > 0) {
          await tx.resaleListing.update({
            where: { id: listing.id },
            data: { quantityRemaining: { decrement: deduct } },
          });
          remaining -= deduct;
        }
      }
    }
  }

  private async restoreConsignedListings(
    tx: Prisma.TransactionClient,
    storeId: string,
    campaignId: string,
    lines: Array<{ productId: string; quantity: number }>,
  ): Promise<void> {
    for (const line of lines) {
      if (line.quantity <= 0) continue;
      const listings = await tx.resaleListing.findMany({
        where: {
          storeId,
          productId: line.productId,
          campaignId,
          deletedAt: null,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, participationId: true, quantityRemaining: true },
      });
      let toRestore = line.quantity;
      for (const listing of listings) {
        if (toRestore <= 0) break;
        let cap = line.quantity + listing.quantityRemaining;
        if (listing.participationId) {
          const allocAgg = await tx.allocationLine.aggregate({
            where: {
              productId: line.productId,
              allocation: {
                participationId: listing.participationId,
                storeId,
                kind: 'RESALE',
                status: { not: 'CANCELLED' },
              },
            },
            _sum: { quantity: true },
          });
          cap = Math.max(listing.quantityRemaining, allocAgg._sum.quantity ?? 0);
        }
        const headroom = Math.max(0, cap - listing.quantityRemaining);
        const add = Math.min(toRestore, headroom);
        if (add > 0) {
          await tx.resaleListing.update({
            where: { id: listing.id },
            data: { quantityRemaining: { increment: add } },
          });
          toRestore -= add;
        }
      }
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

// Minimal CSV reader for the cashier file: comma separated, quoted fields,
// CRLF/LF, optional BOM. Sales files are line based, so quotes cannot contain
// newlines (a row would then be reported as a column-count error).
function parseCsv(content: string): ParsedRow[] {
  const text = content.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  const headerLine = lines.findIndex((line) => line.trim().length > 0);
  if (headerLine === -1) {
    throw new BadRequestException('Tệp CSV rỗng.');
  }
  const headers = splitCsvLine(lines[headerLine]).map((header) => header.trim().toLowerCase());
  for (const required of ['sku', 'quantity', 'unitprice']) {
    if (!headers.includes(required)) {
      throw new BadRequestException(
        `Tệp CSV thiếu cột bắt buộc "${required}" (sku, quantity, unitPrice, soldAt).`,
      );
    }
  }
  const rows: ParsedRow[] = [];
  for (let index = headerLine + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    const cells = splitCsvLine(line);
    const values: Record<string, string> = {};
    for (let column = 0; column < headers.length; column += 1) {
      values[headers[column]] = (cells[column] ?? '').trim();
    }
    rows.push({ line: index + 1, values });
  }
  if (rows.length > 5_000) {
    throw new BadRequestException('Tệp CSV tối đa 5.000 dòng dữ liệu.');
  }
  return rows;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}
