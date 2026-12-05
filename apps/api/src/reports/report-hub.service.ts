import { campaignUnitEconomics, Role } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { RedisService } from '../redis/redis.service';
import {
  buildReportPdf,
  buildReportXlsx,
  type ReportCell,
  type ReportDocument,
} from './report-export';
import type {
  CreateReportExportInput,
  HubReportQueryInput,
  ReportExportFormat,
  ReportType,
} from './report-hub.dto';
import { ReportsService } from './reports.service';

// P4.53 — role-based reports.
//
// Each report is built from the same immutable rows the domain exposes:
// Order/Payment/Refund for customers, Sale/SaleLine for participants and
// retailers, InventoryMovement for stock, Settlement for reconciliations and
// the ledger for admin finance. There are no separate "report" numbers, so a
// figure that does not match its source is a bug, not a rounding difference.
//
// GET /reports/:type is cached in Redis for a short window (heavy queries);
// exports run in the `reports` BullMQ queue and the bytes are stored on the
// export row, readable only by its creator.

const DEFAULT_PERIOD_DAYS = 30;
const DAY_MS = 86_400_000;
const CACHE_TTL_MS = 60_000;

const PAID_PAYMENT_STATUSES: Prisma.PaymentWhereInput['status'] = {
  in: ['CONFIRMED', 'APPROVED', 'PARTIAL'],
};
const OPEN_TICKET_STATUSES = ['OPEN', 'PENDING'] as const;

interface Period {
  from: Date;
  to: Date;
}

interface ReportColumn {
  key: string;
  label: string;
}

interface ReportSection {
  key: string;
  title: string;
  columns: ReportColumn[];
  rows: Array<Record<string, ReportCell>>;
  totals?: Record<string, ReportCell>;
}

interface SummaryItem {
  key: string;
  label: string;
  value: ReportCell;
}

export interface HubReport {
  report: ReportType;
  title: string;
  period: { from: string; to: string };
  generatedAt: string;
  currency: string;
  summary: SummaryItem[];
  sections: ReportSection[];
}

export interface ReportExportView {
  id: string;
  reportType: ReportType;
  format: ReportExportFormat;
  status: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number | null;
  error: string | null;
  createdAt: string;
  readyAt: string | null;
  downloadUrl: string | null;
}

interface ExportFile {
  filename: string;
  contentType: string;
  body: Buffer;
}

interface AccessRule {
  roles: string[];
  groups?: string[];
}

const ACCESS: Record<ReportType, AccessRule> = {
  customer: { roles: [Role.Buyer] },
  buyer: { roles: [Role.Participant] },
  retailer: { roles: [Role.Retailer] },
  supplier: { roles: [Role.Supplier] },
  sales: { roles: [Role.Sales, Role.Admin] },
  'admin-overview': { roles: [Role.Admin], groups: ['admin_ops', 'admin_super'] },
  'admin-finance': { roles: [Role.Admin], groups: ['admin_finance', 'admin_super'] },
  'admin-operations': { roles: [Role.Admin], groups: ['admin_ops', 'admin_super'] },
  'admin-sales': { roles: [Role.Admin], groups: ['admin_ops', 'admin_super', 'admin_finance'] },
};

const TITLES: Record<ReportType, string> = {
  customer: 'Báo cáo khách hàng — đơn hàng và chi phí',
  buyer: 'Báo cáo người mua hộ — lô, lợi nhuận và hoàn tiền',
  retailer: 'Báo cáo bán giùm — doanh thu, tiền hưởng và tồn kho',
  supplier: 'Báo cáo nhà cung cấp — đơn hàng và doanh thu',
  sales: 'Báo cáo kinh doanh cá nhân — yêu cầu, đơn và CRM',
  'admin-overview': 'Báo cáo tổng quan vận hành',
  'admin-finance': 'Báo cáo tài chính (sổ cái)',
  'admin-operations': 'Báo cáo vận hành kho và chăm sóc khách hàng',
  'admin-sales': 'Báo cáo kinh doanh toàn hệ thống — chuyển đổi & doanh số',
};

const MIME: Record<ReportExportFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

function zero(): Prisma.Decimal {
  return new Prisma.Decimal(0);
}

function dec(value: Prisma.Decimal | null | undefined): Prisma.Decimal {
  return value ?? zero();
}

function money(value: Prisma.Decimal): string {
  return value.toFixed(2);
}

function isoDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

@Injectable()
export class ReportHubService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly queue: QueueService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
  ) {}

  // --------------------------------------------------------------- documents

  async report(
    actor: AccessPayload,
    type: ReportType,
    query: HubReportQueryInput,
  ): Promise<HubReport> {
    const period = this.resolvePeriod(query);
    await this.assertAccess(actor, type);

    // Default periods move with the clock, so bucket an omitted bound by the
    // cache TTL; explicit from/to keep their own exact key.
    const fromKey = query.from?.getTime() ?? 0;
    const toKey = query.to?.getTime() ?? Math.floor(Date.now() / CACHE_TTL_MS) * CACHE_TTL_MS;
    const key = `report:hub:${type}:${actor.sub}:${fromKey}:${toKey}`;
    if (query.refresh !== 'true') {
      const cached = await this.redis.get(key).catch(() => null);
      if (cached) {
        try {
          return JSON.parse(cached) as HubReport;
        } catch {
          // Corrupt entry: rebuild below.
        }
      }
    }

    const report = await this.build(actor.sub, type, period);
    await this.redis.setWithTtl(key, JSON.stringify(report), CACHE_TTL_MS).catch(() => undefined);
    return report;
  }

  async createExport(
    actor: AccessPayload,
    type: ReportType,
    input: CreateReportExportInput,
  ): Promise<ReportExportView> {
    const period = this.resolvePeriod(input);
    await this.assertAccess(actor, type);

    const row = await this.prisma.reportExport.create({
      data: {
        reportType: type,
        format: input.format,
        periodFrom: period.from,
        periodTo: period.to,
        ownerId: actor.sub,
        fileName: this.fileName(type, period, input.format),
        mimeType: MIME[input.format],
        status: 'QUEUED',
      },
    });

    const jobId = await this.queue.enqueue('reports', 'report.export', { exportId: row.id });
    const stored = jobId
      ? await this.prisma.reportExport.update({ where: { id: row.id }, data: { jobId } })
      : row;
    return this.exportView(stored);
  }

  async listExports(actor: AccessPayload): Promise<ReportExportView[]> {
    const rows = await this.prisma.reportExport.findMany({
      where: { ownerId: actor.sub },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => this.exportView(row));
  }

  async exportStatus(actor: AccessPayload, id: string): Promise<ReportExportView> {
    return this.exportView(await this.ownedExport(actor.sub, id));
  }

  async downloadExport(actor: AccessPayload, id: string): Promise<ExportFile> {
    const row = await this.ownedExport(actor.sub, id);
    if (row.status !== 'READY' || !row.body) {
      throw new ConflictException({
        code: ErrorCode.Conflict,
        message:
          row.status === 'FAILED'
            ? 'Bản xuất báo cáo bị lỗi, vui lòng tạo lại.'
            : 'Báo cáo đang được tạo, vui lòng thử lại sau ít giây.',
      });
    }
    return {
      filename: row.fileName,
      contentType: row.mimeType,
      body: Buffer.from(row.body),
    };
  }

  // Called by the queue worker; access was checked when the row was created.
  async runExport(exportId: string): Promise<void> {
    const row = await this.prisma.reportExport.findUnique({ where: { id: exportId } });
    if (!row) return;
    if (row.status === 'READY' || row.status === 'RUNNING') return;

    await this.prisma.reportExport.update({
      where: { id: row.id },
      data: { status: 'RUNNING', error: null },
    });

    try {
      const report = await this.build(row.ownerId, row.reportType as ReportType, {
        from: row.periodFrom,
        to: row.periodTo,
      });
      const document = this.documentOf(report);
      const body = row.format === 'pdf' ? buildReportPdf(document) : buildReportXlsx(document);
      await this.prisma.reportExport.update({
        where: { id: row.id },
        data: {
          status: 'READY',
          body,
          sizeBytes: body.length,
          readyAt: new Date(),
          error: null,
        },
      });
      await this.notifications
        .emit('report.export_ready', row.ownerId, {
          reportType: row.reportType,
          format: row.format,
          exportId: row.id,
          downloadUrl: `/api/v1/reports/exports/${row.id}/download`,
        })
        .catch(() => undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.reportExport.update({
        where: { id: row.id },
        data: { status: 'FAILED', error: message.slice(0, 1000) },
      });
    }
  }

  // ------------------------------------------------------------------ access

  private async assertAccess(actor: AccessPayload, type: ReportType): Promise<void> {
    const rule = ACCESS[type];
    if (!rule.roles.includes(actor.role)) {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Vai trò hiện tại không được xem loại báo cáo này.',
      });
    }
    if (rule.groups?.length) {
      const held = await this.prisma.userRole.count({
        where: { userId: actor.sub, role: { in: rule.groups } },
      });
      if (held === 0) {
        throw new ForbiddenException({
          code: ErrorCode.Forbidden,
          message: 'Nhóm quyền admin của bạn không đủ để xem báo cáo này.',
        });
      }
    }
  }

  private resolvePeriod(query: { from?: Date; to?: Date }): Period {
    const to = query.to ?? new Date();
    const from = query.from ?? new Date(to.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS);
    if (from > to) {
      throw new BadRequestException({
        code: ErrorCode.BadRequest,
        message: 'Ngày bắt đầu kỳ phải trước hoặc bằng ngày kết thúc kỳ.',
      });
    }
    return { from, to };
  }

  private async ownedExport(ownerId: string, id: string) {
    const row = await this.prisma.reportExport.findUnique({ where: { id } });
    // A different user must not learn that the export exists.
    if (!row || row.ownerId !== ownerId) {
      throw new NotFoundException({
        code: ErrorCode.NotFound,
        message: 'Không tìm thấy bản xuất báo cáo.',
      });
    }
    return row;
  }

  private exportView(row: {
    id: string;
    reportType: string;
    format: string;
    status: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number | null;
    error: string | null;
    createdAt: Date;
    readyAt: Date | null;
  }): ReportExportView {
    return {
      id: row.id,
      reportType: row.reportType as ReportType,
      format: row.format as ReportExportFormat,
      status: row.status,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      error: row.error,
      createdAt: row.createdAt.toISOString(),
      readyAt: row.readyAt ? row.readyAt.toISOString() : null,
      downloadUrl: row.status === 'READY' ? `/api/v1/reports/exports/${row.id}/download` : null,
    };
  }

  private fileName(type: ReportType, period: Period, format: ReportExportFormat): string {
    return `cvc-${type}-${isoDay(period.from)}_${isoDay(period.to)}.${format}`;
  }

  // ----------------------------------------------------------------- builder

  private async build(ownerId: string, type: ReportType, period: Period): Promise<HubReport> {
    switch (type) {
      case 'customer':
        return this.customerReport(ownerId, period);
      case 'buyer':
        return this.buyerReport(ownerId, period);
      case 'retailer':
        return this.retailerReport(ownerId, period);
      case 'supplier':
        return this.supplierReport(ownerId, period);
      case 'sales':
        return this.salesReport(ownerId, period, false);
      case 'admin-overview':
        return this.adminOverviewReport(period);
      case 'admin-finance':
        return this.adminFinanceReport(period);
      case 'admin-operations':
        return this.adminOperationsReport(period);
      case 'admin-sales':
        return this.salesReport(ownerId, period, true);
    }
  }

  private reportOf(
    type: ReportType,
    period: Period,
    summary: SummaryItem[],
    sections: ReportSection[],
  ): HubReport {
    return {
      report: type,
      title: TITLES[type],
      period: { from: period.from.toISOString(), to: period.to.toISOString() },
      generatedAt: new Date().toISOString(),
      currency: 'VND',
      summary,
      sections,
    };
  }

  private documentOf(report: HubReport): ReportDocument {
    return {
      title: `CVC - ${report.title}`,
      subtitle: `Kỳ ${report.period.from.slice(0, 10)} -> ${report.period.to.slice(0, 10)} (${report.currency})`,
      tables: [
        {
          name: 'Tổng hợp',
          headers: ['Chỉ tiêu', 'Giá trị'],
          rows: report.summary.map((item) => [item.label, item.value]),
        },
        ...report.sections.map((section) => ({
          name: section.title,
          headers: section.columns.map((column) => column.label),
          rows: section.rows.map((row) => section.columns.map((column) => row[column.key])),
        })),
      ],
    };
  }

  // -------------------------------------------------------------- customer

  private async customerReport(ownerId: string, period: Period): Promise<HubReport> {
    const range = { gte: period.from, lte: period.to };
    const [orders, payments, refunds] = await Promise.all([
      this.prisma.order.findMany({
        where: { buyerId: ownerId, createdAt: range },
        select: {
          orderNo: true,
          status: true,
          totalAmount: true,
          currency: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.payment.findMany({
        where: { userId: ownerId, createdAt: range },
        select: {
          paymentNo: true,
          purposeType: true,
          amount: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.refund.findMany({
        where: { order: { buyerId: ownerId }, createdAt: range },
        select: {
          amount: true,
          status: true,
          createdAt: true,
          order: { select: { orderNo: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    let orderValue = zero();
    for (const order of orders) orderValue = orderValue.plus(order.totalAmount);
    let paid = zero();
    for (const payment of payments) {
      if (['CONFIRMED', 'APPROVED', 'PARTIAL'].includes(payment.status)) {
        paid = paid.plus(payment.amount);
      }
    }
    let refunded = zero();
    for (const refund of refunds) {
      if (refund.status === 'COMPLETED') refunded = refunded.plus(refund.amount);
    }

    return this.reportOf(
      'customer',
      period,
      [
        { key: 'orderCount', label: 'Số đơn hàng', value: orders.length },
        { key: 'orderValue', label: 'Giá trị đơn hàng', value: money(orderValue) },
        { key: 'paid', label: 'Đã thanh toán', value: money(paid) },
        { key: 'refunded', label: 'Đã hoàn tiền', value: money(refunded) },
        { key: 'netSpend', label: 'Chi phí ròng', value: money(paid.minus(refunded)) },
      ],
      [
        {
          key: 'orders',
          title: 'Đơn hàng trong kỳ',
          columns: [
            { key: 'orderNo', label: 'Mã đơn' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'totalAmount', label: 'Giá trị' },
            { key: 'currency', label: 'Tiền tệ' },
            { key: 'createdAt', label: 'Ngày tạo' },
          ],
          rows: orders.map((order) => ({
            orderNo: order.orderNo,
            status: order.status,
            totalAmount: money(order.totalAmount),
            currency: order.currency,
            createdAt: order.createdAt.toISOString(),
          })),
        },
        {
          key: 'payments',
          title: 'Thanh toán trong kỳ',
          columns: [
            { key: 'paymentNo', label: 'Mã thanh toán' },
            { key: 'purposeType', label: 'Nghiệp vụ' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'amount', label: 'Số tiền' },
            { key: 'createdAt', label: 'Ngày tạo' },
          ],
          rows: payments.map((payment) => ({
            paymentNo: payment.paymentNo,
            purposeType: payment.purposeType ?? '',
            status: payment.status,
            amount: money(payment.amount),
            createdAt: payment.createdAt.toISOString(),
          })),
        },
        {
          key: 'refunds',
          title: 'Hoàn tiền trong kỳ',
          columns: [
            { key: 'orderNo', label: 'Mã đơn' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'amount', label: 'Số tiền' },
            { key: 'createdAt', label: 'Ngày tạo' },
          ],
          rows: refunds.map((refund) => ({
            orderNo: refund.order.orderNo,
            status: refund.status,
            amount: money(refund.amount),
            createdAt: refund.createdAt.toISOString(),
          })),
        },
      ],
    );
  }

  // ----------------------------------------------------------------- buyer

  private async buyerReport(ownerId: string, period: Period): Promise<HubReport> {
    const slots = await this.prisma.participation.findMany({
      where: { userId: ownerId },
      select: {
        id: true,
        campaignId: true,
        unitsBought: true,
        amountPaid: true,
        status: true,
        joinedAt: true,
        campaign: {
          select: {
            name: true,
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
        resaleListings: { select: { storeId: true } },
      },
    });

    if (slots.length === 0) {
      return this.reportOf(
        'buyer',
        period,
        [{ key: 'slots', label: 'Số lô tham gia', value: 0 }],
        [],
      );
    }

    const slotIds = slots.map((slot) => slot.id);
    const campaignIds = [...new Set(slots.map((slot) => slot.campaignId))];
    const storeIds = [
      ...new Set(
        slots
          .flatMap((slot) => slot.resaleListings.map((row) => row.storeId))
          .filter((value): value is string => Boolean(value)),
      ),
    ];

    const [saleLines, returns] = await Promise.all([
      storeIds.length
        ? this.prisma.saleLine.findMany({
            where: {
              sale: {
                campaignId: { in: campaignIds },
                storeId: { in: storeIds },
                soldAt: { gte: period.from, lte: period.to },
              },
            },
            select: {
              productId: true,
              quantity: true,
              unitPrice: true,
              product: { select: { sku: true, name: true } },
              sale: {
                select: { campaignId: true, storeId: true, kind: true, soldAt: true },
              },
            },
          })
        : Promise.resolve([]),
      this.prisma.returnRequest.findMany({
        where: {
          participationId: { in: slotIds },
          status: 'REFUNDED',
          createdAt: { gte: period.from, lte: period.to },
        },
        select: {
          participationId: true,
          quantity: true,
          goodsValue: true,
          bonusAmount: true,
          shippingFee: true,
          refundAmount: true,
          createdAt: true,
          campaign: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Attribute a line to the participation that shipped to that store.
    const slotByCampaign = new Map(slots.map((slot) => [slot.campaignId, slot]));
    const storeSetBySlot = new Map(
      slots.map((slot) => [
        slot.id,
        new Set(
          slot.resaleListings
            .map((row) => row.storeId)
            .filter((value): value is string => Boolean(value)),
        ),
      ]),
    );

    interface SoldRow {
      campaignId: string;
      campaignName: string;
      productId: string;
      sku: string;
      name: string;
      units: number;
      revenue: Prisma.Decimal;
    }
    const soldByKey = new Map<string, SoldRow>();
    const unitsBySlot = new Map<string, number>();

    for (const line of saleLines) {
      const slot = slotByCampaign.get(line.sale.campaignId ?? '');
      if (!slot) continue;
      if (!storeSetBySlot.get(slot.id)?.has(line.sale.storeId)) continue;
      const sign = line.sale.kind === 'REVERSAL' ? -1 : 1;
      unitsBySlot.set(slot.id, (unitsBySlot.get(slot.id) ?? 0) + sign * line.quantity);
      const key = `${slot.campaignId}:${line.productId}`;
      const bucket = soldByKey.get(key) ?? {
        campaignId: slot.campaignId,
        campaignName: slot.campaign.name,
        productId: line.productId,
        sku: line.product.sku,
        name: line.product.name,
        units: 0,
        revenue: zero(),
      };
      bucket.units += sign * line.quantity;
      bucket.revenue = bucket.revenue.plus(line.unitPrice.times(sign * line.quantity));
      soldByKey.set(key, bucket);
    }

    let profitShare = zero();
    let soldRevenue = zero();
    for (const [key, bucket] of soldByKey) {
      soldRevenue = soldRevenue.plus(bucket.revenue);
      const slot = slots.find((row) => row.campaignId === bucket.campaignId);
      if (!slot) continue;
      const unit = campaignUnitEconomics({
        costPrice: Number(slot.campaign.costPrice),
        retailPrice: Number(slot.campaign.retailPrice),
        logisticsCost: Number(slot.campaign.logisticsCost ?? 0),
        storageCost: Number(slot.campaign.storageCost ?? 0),
        otherCost: Number(slot.campaign.otherCost ?? 0),
        participantShareRate: Number(slot.campaign.participantShareRate),
        retailerShareRate: Number(slot.campaign.retailerShareRate),
        cvcFeeRate: Number(slot.campaign.cvcFeeRate),
      });
      profitShare = profitShare.plus(new Prisma.Decimal(unit.participantShare * bucket.units));
      void key;
    }

    let amountPaid = zero();
    let unitsBought = 0;
    for (const slot of slots) {
      amountPaid = amountPaid.plus(slot.amountPaid);
      unitsBought += slot.unitsBought;
    }
    let refunded = zero();
    for (const row of returns) refunded = refunded.plus(row.refundAmount);
    const soldUnits = [...unitsBySlot.values()].reduce((sum, value) => sum + value, 0);

    return this.reportOf(
      'buyer',
      period,
      [
        { key: 'slots', label: 'Số lô tham gia', value: slots.length },
        { key: 'unitsBought', label: 'Đơn vị đã mua', value: unitsBought },
        { key: 'amountPaid', label: 'Đã nộp', value: money(amountPaid) },
        { key: 'soldUnits', label: 'Đơn vị đã bán trong kỳ', value: soldUnits },
        { key: 'soldRevenue', label: 'Doanh thu bán trong kỳ', value: money(soldRevenue) },
        { key: 'profitShare', label: 'Phần lợi nhuận được chia', value: money(profitShare) },
        { key: 'refunded', label: 'Đã hoàn trong kỳ', value: money(refunded) },
      ],
      [
        {
          key: 'slots',
          title: 'Lô tham gia',
          columns: [
            { key: 'campaign', label: 'Lô hàng' },
            { key: 'unitsBought', label: 'Đơn vị' },
            { key: 'amountPaid', label: 'Đã nộp' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'joinedAt', label: 'Ngày tham gia' },
          ],
          rows: slots.map((slot) => ({
            campaign: slot.campaign.name,
            unitsBought: slot.unitsBought,
            amountPaid: money(slot.amountPaid),
            status: slot.status,
            joinedAt: slot.joinedAt.toISOString(),
          })),
        },
        {
          key: 'sold',
          title: 'Bán trong kỳ',
          columns: [
            { key: 'campaign', label: 'Lô hàng' },
            { key: 'sku', label: 'SKU' },
            { key: 'name', label: 'Sản phẩm' },
            { key: 'units', label: 'Đơn vị ròng' },
            { key: 'revenue', label: 'Doanh thu' },
          ],
          rows: [...soldByKey.values()].map((row) => ({
            campaign: row.campaignName,
            sku: row.sku,
            name: row.name,
            units: row.units,
            revenue: money(row.revenue),
          })),
        },
        {
          key: 'returns',
          title: 'Hoàn tiền trong kỳ',
          columns: [
            { key: 'campaign', label: 'Lô hàng' },
            { key: 'quantity', label: 'Số lượng' },
            { key: 'goodsValue', label: 'Giá trị hàng' },
            { key: 'bonus', label: 'Thưởng' },
            { key: 'refundAmount', label: 'Tổng hoàn' },
            { key: 'createdAt', label: 'Ngày tạo' },
          ],
          rows: returns.map((row) => ({
            campaign: row.campaign.name,
            quantity: row.quantity,
            goodsValue: money(row.goodsValue),
            bonus: money(row.bonusAmount),
            refundAmount: money(row.refundAmount),
            createdAt: row.createdAt.toISOString(),
          })),
        },
      ],
    );
  }

  // -------------------------------------------------------------- retailer

  private async retailerReport(ownerId: string, period: Period): Promise<HubReport> {
    const stores = await this.prisma.store.findMany({
      where: { ownerId },
      select: { id: true, name: true, code: true },
    });
    const storeIds = stores.map((store) => store.id);
    const storeName = new Map(stores.map((store) => [store.id, store.name]));

    const [sales, saleLines, settlements, movements] = await Promise.all([
      storeIds.length
        ? this.prisma.sale.findMany({
            where: {
              storeId: { in: storeIds },
              soldAt: { gte: period.from, lte: period.to },
            },
            select: {
              saleNo: true,
              kind: true,
              status: true,
              source: true,
              totalAmount: true,
              storeId: true,
              soldAt: true,
            },
            orderBy: { soldAt: 'desc' },
          })
        : Promise.resolve([]),
      storeIds.length
        ? this.prisma.saleLine.findMany({
            where: {
              sale: {
                storeId: { in: storeIds },
                soldAt: { gte: period.from, lte: period.to },
              },
            },
            select: {
              productId: true,
              quantity: true,
              sale: { select: { kind: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.settlement.findMany({
        where: {
          ownerType: 'retailer',
          OR: [{ ownerId }, ...(storeIds.length ? [{ storeId: { in: storeIds } }] : [])],
          periodEnd: { gte: period.from, lte: period.to },
        },
        select: {
          settlementNo: true,
          storeId: true,
          periodStart: true,
          periodEnd: true,
          salesRevenue: true,
          retailerEarning: true,
          returnAmount: true,
          amount: true,
          status: true,
        },
        orderBy: { periodEnd: 'desc' },
      }),
      storeIds.length
        ? this.prisma.inventoryMovement.findMany({
            where: { storeId: { in: storeIds }, createdAt: { lte: period.to } },
            select: {
              quantity: true,
              lot: {
                select: {
                  productId: true,
                  product: { select: { sku: true, name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    let netSales = zero();
    for (const sale of sales) {
      netSales =
        sale.kind === 'REVERSAL'
          ? netSales.minus(sale.totalAmount)
          : netSales.plus(sale.totalAmount);
    }
    const soldByProduct = new Map<string, number>();
    for (const line of saleLines) {
      const sign = line.sale.kind === 'REVERSAL' ? -1 : 1;
      soldByProduct.set(
        line.productId,
        (soldByProduct.get(line.productId) ?? 0) + sign * line.quantity,
      );
    }
    let earnings = zero();
    let reconciled = zero();
    let returned = zero();
    for (const settlement of settlements) {
      earnings = earnings.plus(settlement.retailerEarning);
      reconciled = reconciled.plus(settlement.salesRevenue);
      returned = returned.plus(settlement.returnAmount);
    }

    const stockByProduct = new Map<string, { sku: string; name: string; quantity: number }>();
    for (const movement of movements) {
      const productId = movement.lot.productId;
      const bucket = stockByProduct.get(productId) ?? {
        sku: movement.lot.product.sku,
        name: movement.lot.product.name,
        quantity: 0,
      };
      bucket.quantity += movement.quantity;
      stockByProduct.set(productId, bucket);
    }
    const stockTotal = [...stockByProduct.values()].reduce((sum, row) => sum + row.quantity, 0);
    const slowMovingRows = [...stockByProduct.entries()]
      .filter(([productId, row]) => {
        if (row.quantity <= 0) return false;
        const sold = Math.max(0, soldByProduct.get(productId) ?? 0);
        return sold <= Math.max(2, Math.floor(row.quantity * 0.1));
      })
      .map(([productId, row]) => ({
        sku: row.sku,
        name: row.name,
        quantity: row.quantity,
        soldUnits: Math.max(0, soldByProduct.get(productId) ?? 0),
      }))
      .sort((a, b) => a.soldUnits - b.soldUnits || b.quantity - a.quantity);

    return this.reportOf(
      'retailer',
      period,
      [
        { key: 'stores', label: 'Số điểm bán', value: stores.length },
        { key: 'netSales', label: 'Doanh thu ròng', value: money(netSales) },
        { key: 'earnings', label: 'Tiền hưởng theo đối soát', value: money(earnings) },
        { key: 'reconciledRevenue', label: 'Doanh thu đã đối soát', value: money(reconciled) },
        { key: 'returned', label: 'Giá trị hàng trả', value: money(returned) },
        { key: 'stockUnits', label: 'Tồn kho hiện tại', value: stockTotal },
        { key: 'slowMovingSkus', label: 'Mã hàng bán chậm', value: slowMovingRows.length },
      ],
      [
        {
          key: 'sales',
          title: 'Giao dịch bán trong kỳ',
          columns: [
            { key: 'saleNo', label: 'Mã giao dịch' },
            { key: 'store', label: 'Điểm bán' },
            { key: 'kind', label: 'Loại' },
            { key: 'source', label: 'Nguồn' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'amount', label: 'Giá trị' },
            { key: 'soldAt', label: 'Thời điểm' },
          ],
          rows: sales.map((sale) => ({
            saleNo: sale.saleNo ?? '',
            store: storeName.get(sale.storeId) ?? '',
            kind: sale.kind,
            source: sale.source,
            status: sale.status,
            amount: money(sale.totalAmount),
            soldAt: sale.soldAt.toISOString(),
          })),
        },
        {
          key: 'settlements',
          title: 'Đối soát trong kỳ',
          columns: [
            { key: 'settlementNo', label: 'Mã đối soát' },
            { key: 'store', label: 'Điểm bán' },
            { key: 'periodStart', label: 'Từ ngày' },
            { key: 'periodEnd', label: 'Đến ngày' },
            { key: 'salesRevenue', label: 'Doanh thu' },
            { key: 'retailerEarning', label: 'Tiền hưởng' },
            { key: 'returnAmount', label: 'Hàng trả' },
            { key: 'amount', label: 'Cần nộp' },
            { key: 'status', label: 'Trạng thái' },
          ],
          rows: settlements.map((settlement) => ({
            settlementNo: settlement.settlementNo,
            store: settlement.storeId ? (storeName.get(settlement.storeId) ?? '') : '',
            periodStart: settlement.periodStart.toISOString(),
            periodEnd: settlement.periodEnd.toISOString(),
            salesRevenue: money(settlement.salesRevenue),
            retailerEarning: money(settlement.retailerEarning),
            returnAmount: money(settlement.returnAmount),
            amount: money(settlement.amount),
            status: settlement.status,
          })),
        },
        {
          key: 'stock',
          title: 'Tồn kho hiện tại',
          columns: [
            { key: 'sku', label: 'SKU' },
            { key: 'name', label: 'Sản phẩm' },
            { key: 'quantity', label: 'Số lượng' },
          ],
          rows: [...stockByProduct.values()].map((row) => ({
            sku: row.sku,
            name: row.name,
            quantity: row.quantity,
          })),
          totals: { sku: 'Tổng', name: '', quantity: stockTotal },
        },
        {
          key: 'slowMoving',
          title: 'Hàng bán chậm',
          columns: [
            { key: 'sku', label: 'SKU' },
            { key: 'name', label: 'Sản phẩm' },
            { key: 'quantity', label: 'Tồn hiện tại' },
            { key: 'soldUnits', label: 'Đã bán trong kỳ' },
          ],
          rows: slowMovingRows,
        },
      ],
    );
  }

  // -------------------------------------------------------------- supplier

  private async supplierReport(ownerId: string, period: Period): Promise<HubReport> {
    const account = await this.prisma.supplierAccount.findUnique({
      where: { userId: ownerId },
      select: { supplierId: true, supplier: { select: { name: true } } },
    });

    if (!account) {
      return this.reportOf(
        'supplier',
        period,
        [
          { key: 'orders', label: 'Số đơn hàng', value: 0 },
          { key: 'revenue', label: 'Doanh thu đã nhận', value: '0.00' },
        ],
        [],
      );
    }

    const orders = await this.prisma.order.findMany({
      where: { supplierId: account.supplierId, createdAt: { gte: period.from, lte: period.to } },
      select: {
        id: true,
        orderNo: true,
        status: true,
        totalAmount: true,
        currency: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    const orderIds = orders.map((order) => order.id);

    const [payments, settlements] = await Promise.all([
      orderIds.length
        ? this.prisma.payment.findMany({
            where: {
              purposeType: 'order',
              purposeId: { in: orderIds },
              status: PAID_PAYMENT_STATUSES,
              createdAt: { gte: period.from, lte: period.to },
            },
            select: {
              paymentNo: true,
              purposeId: true,
              amount: true,
              status: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      this.prisma.settlement.findMany({
        where: {
          ownerType: 'supplier',
          ownerId: account.supplierId,
          periodEnd: { gte: period.from, lte: period.to },
        },
        select: {
          settlementNo: true,
          periodStart: true,
          periodEnd: true,
          amount: true,
          salesRevenue: true,
          status: true,
        },
        orderBy: { periodEnd: 'desc' },
      }),
    ]);

    const orderByPayment = new Map(orders.map((order) => [order.id, order.orderNo]));
    let revenue = zero();
    for (const payment of payments) revenue = revenue.plus(payment.amount);
    let orderValue = zero();
    for (const order of orders) orderValue = orderValue.plus(order.totalAmount);
    let settled = zero();
    for (const settlement of settlements) settled = settled.plus(settlement.amount);

    return this.reportOf(
      'supplier',
      period,
      [
        { key: 'supplier', label: 'Nhà cung cấp', value: account.supplier.name },
        { key: 'orders', label: 'Số đơn hàng', value: orders.length },
        { key: 'orderValue', label: 'Giá trị đơn hàng', value: money(orderValue) },
        { key: 'revenue', label: 'Doanh thu đã nhận', value: money(revenue) },
        { key: 'settled', label: 'Đã đối soát', value: money(settled) },
      ],
      [
        {
          key: 'orders',
          title: 'Đơn hàng trong kỳ',
          columns: [
            { key: 'orderNo', label: 'Mã đơn' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'totalAmount', label: 'Giá trị' },
            { key: 'currency', label: 'Tiền tệ' },
            { key: 'createdAt', label: 'Ngày tạo' },
          ],
          rows: orders.map((order) => ({
            orderNo: order.orderNo,
            status: order.status,
            totalAmount: money(order.totalAmount),
            currency: order.currency,
            createdAt: order.createdAt.toISOString(),
          })),
        },
        {
          key: 'payments',
          title: 'Thanh toán đã xác nhận',
          columns: [
            { key: 'paymentNo', label: 'Mã thanh toán' },
            { key: 'orderNo', label: 'Đơn hàng' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'amount', label: 'Số tiền' },
            { key: 'createdAt', label: 'Ngày tạo' },
          ],
          rows: payments.map((payment) => ({
            paymentNo: payment.paymentNo,
            orderNo: payment.purposeId ? (orderByPayment.get(payment.purposeId) ?? '') : '',
            status: payment.status,
            amount: money(payment.amount),
            createdAt: payment.createdAt.toISOString(),
          })),
        },
        {
          key: 'settlements',
          title: 'Đối soát trong kỳ',
          columns: [
            { key: 'settlementNo', label: 'Mã đối soát' },
            { key: 'periodStart', label: 'Từ ngày' },
            { key: 'periodEnd', label: 'Đến ngày' },
            { key: 'salesRevenue', label: 'Doanh thu' },
            { key: 'amount', label: 'Số tiền' },
            { key: 'status', label: 'Trạng thái' },
          ],
          rows: settlements.map((settlement) => ({
            settlementNo: settlement.settlementNo,
            periodStart: settlement.periodStart.toISOString(),
            periodEnd: settlement.periodEnd.toISOString(),
            salesRevenue: money(settlement.salesRevenue),
            amount: money(settlement.amount),
            status: settlement.status,
          })),
        },
      ],
    );
  }

  // ---------------------------------------------------------------- admin

  private async adminOverviewReport(period: Period): Promise<HubReport> {
    const range = { gte: period.from, lte: period.to };
    const [users, orders, campaigns, saleAgg, reversalAgg, fees, payouts, tickets] =
      await Promise.all([
        this.prisma.user.count({ where: { createdAt: range } }),
        this.prisma.order.findMany({
          where: { createdAt: range },
          select: { status: true, totalAmount: true },
        }),
        this.prisma.campaign.count({ where: { createdAt: range } }),
        this.prisma.sale.aggregate({
          where: { soldAt: range, kind: 'SALE' },
          _sum: { totalAmount: true },
          _count: { _all: true },
        }),
        this.prisma.sale.aggregate({
          where: { soldAt: range, kind: 'REVERSAL' },
          _sum: { totalAmount: true },
          _count: { _all: true },
        }),
        this.prisma.ledgerEntry.groupBy({
          by: ['side'],
          where: { account: { type: 'REVENUE' }, createdAt: range },
          _sum: { amount: true },
        }),
        this.prisma.payout.aggregate({
          where: { status: 'COMPLETED', paidAt: range },
          _sum: { amount: true },
        }),
        this.prisma.supportTicket.count({ where: { status: { in: [...OPEN_TICKET_STATUSES] } } }),
      ]);

    const orderByStatus = new Map<string, { count: number; value: Prisma.Decimal }>();
    for (const order of orders) {
      const bucket = orderByStatus.get(order.status) ?? { count: 0, value: zero() };
      bucket.count += 1;
      bucket.value = bucket.value.plus(order.totalAmount);
      orderByStatus.set(order.status, bucket);
    }
    let orderValue = zero();
    for (const order of orders) orderValue = orderValue.plus(order.totalAmount);

    const grossSales = dec(saleAgg._sum.totalAmount).minus(dec(reversalAgg._sum.totalAmount));
    let feeRevenue = zero();
    for (const row of fees) {
      feeRevenue =
        row.side === 'CREDIT'
          ? feeRevenue.plus(dec(row._sum.amount))
          : feeRevenue.minus(dec(row._sum.amount));
    }

    return this.reportOf(
      'admin-overview',
      period,
      [
        { key: 'newUsers', label: 'Người dùng mới', value: users },
        { key: 'orders', label: 'Đơn hàng mới', value: orders.length },
        { key: 'orderValue', label: 'Giá trị đơn hàng', value: money(orderValue) },
        { key: 'campaigns', label: 'Lô hàng mới', value: campaigns },
        { key: 'netSales', label: 'Doanh thu bán lẻ ròng', value: money(grossSales) },
        {
          key: 'saleCount',
          label: 'Giao dịch bán ròng',
          value: saleAgg._count._all - reversalAgg._count._all,
        },
        { key: 'feeRevenue', label: 'Doanh thu phí (sổ cái)', value: money(feeRevenue) },
        { key: 'payouts', label: 'Đã chi trả', value: money(dec(payouts._sum.amount)) },
        { key: 'openTickets', label: 'Ticket đang mở', value: tickets },
      ],
      [
        {
          key: 'ordersByStatus',
          title: 'Đơn hàng theo trạng thái',
          columns: [
            { key: 'status', label: 'Trạng thái' },
            { key: 'count', label: 'Số đơn' },
            { key: 'value', label: 'Giá trị' },
          ],
          rows: [...orderByStatus.entries()]
            .sort((a, b) => b[1].count - a[1].count)
            .map(([status, bucket]) => ({
              status,
              count: bucket.count,
              value: money(bucket.value),
            })),
          totals: { status: 'Tổng', count: orders.length, value: money(orderValue) },
        },
      ],
    );
  }

  private async adminFinanceReport(period: Period): Promise<HubReport> {
    const cashflow = await this.reports.cashflow(period);
    return this.reportOf(
      'admin-finance',
      period,
      [
        { key: 'moneyIn', label: 'Tiền vào', value: cashflow.cashflow.moneyIn },
        { key: 'moneyOut', label: 'Tiền ra', value: cashflow.cashflow.moneyOut },
        { key: 'net', label: 'Chênh lệch', value: cashflow.cashflow.net },
        { key: 'feeRevenue', label: 'Doanh thu phí', value: cashflow.feeRevenue.total },
        {
          key: 'supplierPayables',
          label: 'Công nợ nhà cung cấp',
          value: cashflow.supplierPayables.total,
        },
        { key: 'heldMoney', label: 'Tiền đang giữ', value: cashflow.heldMoney.total },
        { key: 'userLiabilities', label: 'Nợ người dùng', value: cashflow.userLiabilities.total },
      ],
      [
        {
          key: 'cashflow',
          title: 'Dòng tiền theo nghiệp vụ',
          columns: [
            { key: 'type', label: 'Nghiệp vụ' },
            { key: 'moneyIn', label: 'Tiền vào' },
            { key: 'moneyOut', label: 'Tiền ra' },
            { key: 'net', label: 'Chênh lệch' },
            { key: 'transactions', label: 'Số bút toán' },
          ],
          rows: cashflow.cashflow.byType.map((row) => ({
            type: row.type,
            moneyIn: row.moneyIn,
            moneyOut: row.moneyOut,
            net: row.net,
            transactions: row.transactions,
          })),
          totals: {
            type: 'Tổng',
            moneyIn: cashflow.cashflow.moneyIn,
            moneyOut: cashflow.cashflow.moneyOut,
            net: cashflow.cashflow.net,
            transactions: '',
          },
        },
        {
          key: 'fees',
          title: 'Doanh thu phí theo tài khoản',
          columns: [
            { key: 'accountCode', label: 'Mã tài khoản' },
            { key: 'accountName', label: 'Tên tài khoản' },
            { key: 'amount', label: 'Số tiền' },
          ],
          rows: cashflow.feeRevenue.byAccount.map((row) => ({
            accountCode: row.accountCode,
            accountName: row.accountName,
            amount: row.amount,
          })),
          totals: { accountCode: 'Tổng', accountName: '', amount: cashflow.feeRevenue.total },
        },
        {
          key: 'payables',
          title: 'Công nợ nhà cung cấp',
          columns: [
            { key: 'accountCode', label: 'Mã tài khoản' },
            { key: 'accountName', label: 'Tên tài khoản' },
            { key: 'balance', label: 'Số dư' },
          ],
          rows: cashflow.supplierPayables.byAccount.map((row) => ({
            accountCode: row.accountCode,
            accountName: row.accountName,
            balance: row.balance,
          })),
          totals: {
            accountCode: 'Tổng',
            accountName: '',
            balance: cashflow.supplierPayables.total,
          },
        },
        {
          key: 'held',
          title: 'Tiền đang giữ của người dùng',
          columns: [
            { key: 'userId', label: 'Người dùng' },
            { key: 'currency', label: 'Tiền tệ' },
            { key: 'balance', label: 'Tổng ví' },
            { key: 'held', label: 'Tạm giữ' },
            { key: 'available', label: 'Khả dụng' },
          ],
          rows: cashflow.heldMoney.byUser.map((row) => ({
            userId: row.userId,
            currency: row.currency,
            balance: row.balance,
            held: row.held,
            available: row.available,
          })),
          totals: {
            userId: 'Tổng',
            currency: '',
            balance: '',
            held: cashflow.heldMoney.total,
            available: '',
          },
        },
      ],
    );
  }

  private async adminOperationsReport(period: Period): Promise<HubReport> {
    const [movements, counts, stockRows, openTickets] = await Promise.all([
      this.prisma.inventoryMovement.groupBy({
        by: ['type'],
        where: { createdAt: { gte: period.from, lte: period.to } },
        _sum: { quantity: true },
        _count: { _all: true },
      }),
      this.prisma.stockCount.findMany({
        where: {
          countedAt: { gte: period.from, lte: period.to },
          differenceQuantity: { not: 0 },
        },
        select: {
          countedQuantity: true,
          differenceQuantity: true,
          status: true,
          countedAt: true,
          reason: true,
          lot: { select: { product: { select: { sku: true, name: true } } } },
        },
        orderBy: { countedAt: 'desc' },
      }),
      this.prisma.inventoryMovement.findMany({
        where: { createdAt: { lte: period.to } },
        select: {
          quantity: true,
          lot: {
            select: { productId: true, product: { select: { sku: true, name: true } } },
          },
        },
      }),
      this.prisma.supportTicket.count({ where: { status: { in: [...OPEN_TICKET_STATUSES] } } }),
    ]);

    const stockByProduct = new Map<string, { sku: string; name: string; quantity: number }>();
    for (const movement of stockRows) {
      const productId = movement.lot.productId;
      const bucket = stockByProduct.get(productId) ?? {
        sku: movement.lot.product.sku,
        name: movement.lot.product.name,
        quantity: 0,
      };
      bucket.quantity += movement.quantity;
      stockByProduct.set(productId, bucket);
    }
    const stockTotal = [...stockByProduct.values()].reduce((sum, row) => sum + row.quantity, 0);

    let netMovements = 0;
    let movementCount = 0;
    for (const row of movements) {
      netMovements += row._sum.quantity ?? 0;
      movementCount += row._count._all;
    }
    let variance = 0;
    for (const count of counts) variance += count.differenceQuantity;

    return this.reportOf(
      'admin-operations',
      period,
      [
        { key: 'stockUnits', label: 'Tồn kho hiện tại', value: stockTotal },
        { key: 'movements', label: 'Lượt chuyển động kho', value: movementCount },
        { key: 'netMovement', label: 'Chênh lệch chuyển động', value: netMovements },
        { key: 'varianceCounts', label: 'Phiếu kiểm kê lệch', value: counts.length },
        { key: 'varianceUnits', label: 'Tổng đơn vị lệch', value: variance },
        { key: 'openTickets', label: 'Ticket đang mở', value: openTickets },
      ],
      [
        {
          key: 'movements',
          title: 'Chuyển động kho theo loại',
          columns: [
            { key: 'type', label: 'Loại' },
            { key: 'entries', label: 'Số bút toán' },
            { key: 'quantity', label: 'Tổng số lượng' },
          ],
          rows: movements.map((row) => ({
            type: row.type,
            entries: row._count._all,
            quantity: row._sum.quantity ?? 0,
          })),
          totals: { type: 'Tổng', entries: movementCount, quantity: netMovements },
        },
        {
          key: 'stock',
          title: 'Tồn kho theo sản phẩm',
          columns: [
            { key: 'sku', label: 'SKU' },
            { key: 'name', label: 'Sản phẩm' },
            { key: 'quantity', label: 'Số lượng' },
          ],
          rows: [...stockByProduct.values()].map((row) => ({
            sku: row.sku,
            name: row.name,
            quantity: row.quantity,
          })),
          totals: { sku: 'Tổng', name: '', quantity: stockTotal },
        },
        {
          key: 'counts',
          title: 'Kiểm kê có chênh lệch',
          columns: [
            { key: 'sku', label: 'SKU' },
            { key: 'name', label: 'Sản phẩm' },
            { key: 'countedQuantity', label: 'Đếm được' },
            { key: 'difference', label: 'Chênh lệch' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'reason', label: 'Lý do' },
            { key: 'countedAt', label: 'Ngày kiểm' },
          ],
          rows: counts.map((count) => ({
            sku: count.lot.product.sku,
            name: count.lot.product.name,
            countedQuantity: count.countedQuantity,
            difference: count.differenceQuantity,
            status: count.status,
            reason: count.reason ?? '',
            countedAt: count.countedAt.toISOString(),
          })),
        },
      ],
    );
  }

  private async salesReport(
    ownerId: string,
    period: Period,
    allSales: boolean,
  ): Promise<HubReport> {
    const rfqWhere: Prisma.SourcingRequestWhereInput = {
      deletedAt: null,
      createdAt: { gte: period.from, lte: period.to },
      ...(allSales ? {} : { assignedToId: ownerId }),
    };
    const [rfqs, orders, crmContacts, campaigns] = await Promise.all([
      this.prisma.sourcingRequest.findMany({
        where: rfqWhere,
        include: { assignedTo: { select: { email: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      this.prisma.order.findMany({
        where: {
          createdAt: { gte: period.from, lte: period.to },
          ...(allSales
            ? {}
            : {
                OR: [
                  { sourcingRequest: { assignedToId: ownerId } },
                  { dealRoom: { members: { some: { userId: ownerId } } } },
                ],
              }),
        },
        include: { supplier: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      this.prisma.crmContact.findMany({
        where: {
          deletedAt: null,
          createdAt: { gte: period.from, lte: period.to },
          ...(allSales ? {} : { assignedToId: ownerId }),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      this.prisma.campaign.findMany({
        where: {
          createdAt: { gte: period.from, lte: period.to },
          ...(allSales ? {} : { createdById: ownerId }),
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);

    const convertedRfqs = rfqs.filter(
      (r) => r.status === 'SELECTED' || r.status === 'CONVERTED',
    ).length;
    const totalOrderValue = orders.reduce((acc, o) => acc.add(o.totalAmount), zero());
    const wonContacts = crmContacts.filter((c) => c.stage === 'WON').length;

    return this.reportOf(
      allSales ? 'admin-sales' : 'sales',
      period,
      [
        { key: 'rfqsHandled', label: 'Yêu cầu tìm nguồn trong kỳ', value: rfqs.length },
        { key: 'rfqsConverted', label: 'Yêu cầu đã chốt / chuyển đơn', value: convertedRfqs },
        { key: 'ordersCount', label: 'Đơn hàng phát sinh', value: orders.length },
        { key: 'orderValue', label: 'Tổng giá trị đơn hàng', value: money(totalOrderValue) },
        { key: 'crmContacts', label: 'Khách hàng CRM mới', value: crmContacts.length },
        { key: 'crmWon', label: 'Cơ hội CRM chốt thành công', value: wonContacts },
        { key: 'campaignsCreated', label: 'Lô mua hộ khởi tạo', value: campaigns.length },
      ],
      [
        {
          key: 'rfqs',
          title: 'Chi tiết yêu cầu tìm nguồn',
          columns: [
            { key: 'requestNo', label: 'Mã YC' },
            { key: 'title', label: 'Tiêu đề' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'assignee', label: 'Phụ trách' },
            { key: 'createdAt', label: 'Ngày tạo' },
          ],
          rows: rfqs.map((r) => ({
            requestNo: r.requestNo,
            title: r.title,
            status: r.status,
            assignee: r.assignedTo?.email ?? '—',
            createdAt: r.createdAt.toISOString(),
          })),
        },
        {
          key: 'orders',
          title: 'Đơn hàng phát sinh trong kỳ',
          columns: [
            { key: 'orderNo', label: 'Mã đơn' },
            { key: 'supplier', label: 'Nhà cung cấp' },
            { key: 'status', label: 'Trạng thái' },
            { key: 'totalAmount', label: 'Giá trị' },
            { key: 'currency', label: 'Tiền tệ' },
          ],
          rows: orders.map((o) => ({
            orderNo: o.orderNo,
            supplier: o.supplier.name,
            status: o.status,
            totalAmount: money(o.totalAmount),
            currency: o.currency,
          })),
        },
      ],
    );
  }
}
