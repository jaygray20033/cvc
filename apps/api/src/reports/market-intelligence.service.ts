import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { DISCREPANCY_LOCATION, TRANSIT_LOCATION } from '../retail/retail-stock';
import { SystemSettingsService } from '../settings/system-settings.service';
import type { ForecastQueryInput, IntelligenceQueryInput } from './intelligence.dto';

// P4.48 — market intelligence and demand forecast.
//
// Every figure is derived from Sale/SaleLine rows that actually happened:
// COMPLETED sales only, never a REVERSAL row, and never the REVERSED original.
// When the period contains no sales the endpoints return an explicit empty
// state with no invented numbers. The forecast is a moving-average estimate
// labelled "dự báo, không phải cam kết" — it is a suggestion, not a promise.

const DEFAULT_LOOKBACK_DAYS = 30;
const DEFAULT_HORIZON_DAYS = 30;
const DEFAULT_LEAD_DAYS = 25;
const DAY_MS = 86_400_000;
const DISCLAIMER =
  'Dự báo dựa trên dữ liệu bán thật trong kỳ, chỉ mang tính tham khảo — không phải cam kết.';

interface Period {
  from: Date;
  to: Date;
  days: number;
}

interface SaleEvent {
  saleId: string;
  productId: string;
  sku: string;
  name: string;
  storeId: string;
  storeName: string;
  region: string;
  quantity: number;
  revenue: Prisma.Decimal;
  soldAt: Date;
}

interface GroupTotals {
  unitsSold: number;
  revenue: Prisma.Decimal;
  saleIds: Set<string>;
}

export interface IntelligenceReport {
  report: 'intelligence';
  disclaimer: string;
  generatedAt: string;
  period: { from: string; to: string; days: number };
  filters: { sku: string | null };
  hasData: boolean;
  emptyState: { code: string; message: string } | null;
  totals: {
    unitsSold: number;
    revenue: string;
    sales: number;
    skuCount: number;
    storeCount: number;
    regionCount: number;
    dailyVelocity: number;
    trend: 'UP' | 'DOWN' | 'FLAT' | null;
  } | null;
  bySku: Array<{
    productId: string;
    sku: string;
    name: string;
    unitsSold: number;
    revenue: string;
    sales: number;
    dailyVelocity: number;
    storeCount: number;
    regionCount: number;
  }>;
  byRegion: Array<{
    region: string;
    unitsSold: number;
    revenue: string;
    sales: number;
    dailyVelocity: number;
    storeCount: number;
  }>;
  byStore: Array<{
    storeId: string;
    storeName: string;
    region: string;
    unitsSold: number;
    revenue: string;
    sales: number;
    dailyVelocity: number;
  }>;
}

export interface ForecastReport {
  report: 'forecast';
  disclaimer: string;
  generatedAt: string;
  period: { from: string; to: string; days: number };
  filters: { sku: string | null };
  settings: { horizonDays: number; leadDays: number };
  hasData: boolean;
  emptyState: { code: string; message: string } | null;
  items: Array<{
    productId: string;
    sku: string;
    name: string;
    unitsSold: number;
    dailyVelocity: number;
    available: number;
    incoming: number;
    demand: number;
    reorderQuantity: number;
    daysOfCover: number | null;
  }>;
}

@Injectable()
export class MarketIntelligenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
  ) {}

  async intelligence(query: IntelligenceQueryInput): Promise<IntelligenceReport> {
    const period = this.period(query);
    const events = await this.salesEvents(query, period);

    if (events.length === 0) {
      return {
        report: 'intelligence',
        disclaimer: DISCLAIMER,
        generatedAt: new Date().toISOString(),
        period: this.periodView(period),
        filters: { sku: query.sku ?? null },
        hasData: false,
        emptyState: {
          code: 'NO_SALES_DATA',
          message: query.sku
            ? `Chưa có dữ liệu bán thật cho SKU ${query.sku} trong kỳ đã chọn.`
            : 'Chưa có dữ liệu bán thật trong kỳ đã chọn.',
        },
        totals: null,
        bySku: [],
        byRegion: [],
        byStore: [],
      };
    }

    const totals = this.aggregateTotals(events);
    const skuGroups = new Map<
      string,
      GroupTotals & { sku: string; name: string; storeIds: Set<string>; regions: Set<string> }
    >();
    const regionGroups = new Map<string, GroupTotals & { storeIds: Set<string> }>();
    const storeGroups = new Map<string, GroupTotals & { storeName: string; region: string }>();

    for (const event of events) {
      const skuBucket = skuGroups.get(event.productId) ?? {
        sku: event.sku,
        name: event.name,
        unitsSold: 0,
        revenue: new Prisma.Decimal(0),
        saleIds: new Set<string>(),
        storeIds: new Set<string>(),
        regions: new Set<string>(),
      };
      skuBucket.unitsSold += event.quantity;
      skuBucket.revenue = skuBucket.revenue.plus(event.revenue);
      skuBucket.saleIds.add(event.saleId);
      skuBucket.storeIds.add(event.storeId);
      skuBucket.regions.add(event.region);
      skuGroups.set(event.productId, skuBucket);

      const regionBucket = regionGroups.get(event.region) ?? {
        unitsSold: 0,
        revenue: new Prisma.Decimal(0),
        saleIds: new Set<string>(),
        storeIds: new Set<string>(),
      };
      regionBucket.unitsSold += event.quantity;
      regionBucket.revenue = regionBucket.revenue.plus(event.revenue);
      regionBucket.saleIds.add(event.saleId);
      regionBucket.storeIds.add(event.storeId);
      regionGroups.set(event.region, regionBucket);

      const storeBucket = storeGroups.get(event.storeId) ?? {
        storeName: event.storeName,
        region: event.region,
        unitsSold: 0,
        revenue: new Prisma.Decimal(0),
        saleIds: new Set<string>(),
      };
      storeBucket.unitsSold += event.quantity;
      storeBucket.revenue = storeBucket.revenue.plus(event.revenue);
      storeBucket.saleIds.add(event.saleId);
      storeGroups.set(event.storeId, storeBucket);
    }

    return {
      report: 'intelligence',
      disclaimer: DISCLAIMER,
      generatedAt: new Date().toISOString(),
      period: this.periodView(period),
      filters: { sku: query.sku ?? null },
      hasData: true,
      emptyState: null,
      totals: {
        unitsSold: totals.unitsSold,
        revenue: this.money(totals.revenue),
        sales: totals.saleIds.size,
        skuCount: skuGroups.size,
        storeCount: storeGroups.size,
        regionCount: regionGroups.size,
        dailyVelocity: this.velocity(totals.unitsSold, period),
        trend: this.trend(events, period),
      },
      bySku: [...skuGroups.entries()]
        .map(([productId, group]) => ({
          productId,
          sku: group.sku,
          name: group.name,
          unitsSold: group.unitsSold,
          revenue: this.money(group.revenue),
          sales: group.saleIds.size,
          dailyVelocity: this.velocity(group.unitsSold, period),
          storeCount: group.storeIds.size,
          regionCount: group.regions.size,
        }))
        .sort((a, b) => b.unitsSold - a.unitsSold || a.sku.localeCompare(b.sku)),
      byRegion: [...regionGroups.entries()]
        .map(([region, group]) => ({
          region,
          unitsSold: group.unitsSold,
          revenue: this.money(group.revenue),
          sales: group.saleIds.size,
          dailyVelocity: this.velocity(group.unitsSold, period),
          storeCount: group.storeIds.size,
        }))
        .sort((a, b) => b.unitsSold - a.unitsSold || a.region.localeCompare(b.region)),
      byStore: [...storeGroups.entries()]
        .map(([storeId, group]) => ({
          storeId,
          storeName: group.storeName,
          region: group.region,
          unitsSold: group.unitsSold,
          revenue: this.money(group.revenue),
          sales: group.saleIds.size,
          dailyVelocity: this.velocity(group.unitsSold, period),
        }))
        .sort((a, b) => b.unitsSold - a.unitsSold || a.storeName.localeCompare(b.storeName)),
    };
  }

  async forecast(query: ForecastQueryInput): Promise<ForecastReport> {
    const period = this.period(query);
    const events = await this.salesEvents(query, period);
    const [horizon, lead] = await Promise.all([
      this.settings.get<{ days?: number }>('sourcing.horizon_days'),
      this.settings.get<{ days?: number }>('sourcing.default_lead_days'),
    ]);
    const horizonDays = this.positiveInt(horizon?.days, DEFAULT_HORIZON_DAYS);
    const leadDays = this.positiveInt(lead?.days, DEFAULT_LEAD_DAYS);

    const base = {
      report: 'forecast' as const,
      disclaimer: DISCLAIMER,
      generatedAt: new Date().toISOString(),
      period: this.periodView(period),
      filters: { sku: query.sku ?? null },
      settings: { horizonDays, leadDays },
    };

    if (events.length === 0) {
      return {
        ...base,
        hasData: false,
        emptyState: {
          code: 'NO_SALES_DATA',
          message: query.sku
            ? `Chưa có dữ liệu bán thật cho SKU ${query.sku} trong kỳ đã chọn nên chưa thể dự báo.`
            : 'Chưa có dữ liệu bán thật trong kỳ đã chọn nên chưa thể dự báo.',
        },
        items: [],
      };
    }

    const unitsByProduct = new Map<string, { sku: string; name: string; unitsSold: number }>();
    for (const event of events) {
      const bucket = unitsByProduct.get(event.productId) ?? {
        sku: event.sku,
        name: event.name,
        unitsSold: 0,
      };
      bucket.unitsSold += event.quantity;
      unitsByProduct.set(event.productId, bucket);
    }

    const productIds = [...unitsByProduct.keys()];
    const balances = await this.prisma.inventoryBalance.findMany({
      where: {
        quantity: { gt: 0 },
        lot: { productId: { in: productIds } },
      },
      select: {
        storeId: true,
        quantity: true,
        lot: { select: { productId: true } },
      },
    });

    const availableByProduct = new Map<string, number>();
    const incomingByProduct = new Map<string, number>();
    for (const balance of balances) {
      const productId = balance.lot.productId;
      if (balance.storeId === DISCREPANCY_LOCATION) continue;
      if (balance.storeId === TRANSIT_LOCATION) {
        incomingByProduct.set(
          productId,
          (incomingByProduct.get(productId) ?? 0) + balance.quantity,
        );
      } else {
        availableByProduct.set(
          productId,
          (availableByProduct.get(productId) ?? 0) + balance.quantity,
        );
      }
    }

    const demandWindow = horizonDays + leadDays;
    const items = [...unitsByProduct.entries()]
      .map(([productId, group]) => {
        const dailyVelocity = this.velocity(group.unitsSold, period);
        const available = availableByProduct.get(productId) ?? 0;
        const incoming = incomingByProduct.get(productId) ?? 0;
        const demand = Math.ceil(dailyVelocity * demandWindow);
        const reorderQuantity = Math.max(0, demand - available - incoming);
        return {
          productId,
          sku: group.sku,
          name: group.name,
          unitsSold: group.unitsSold,
          dailyVelocity,
          available,
          incoming,
          demand,
          reorderQuantity,
          daysOfCover: dailyVelocity > 0 ? Math.round((available / dailyVelocity) * 10) / 10 : null,
        };
      })
      .sort(
        (a, b) =>
          b.reorderQuantity - a.reorderQuantity ||
          b.dailyVelocity - a.dailyVelocity ||
          a.sku.localeCompare(b.sku),
      );

    return { ...base, hasData: true, emptyState: null, items };
  }

  private async salesEvents(query: IntelligenceQueryInput, period: Period): Promise<SaleEvent[]> {
    const sku = query.sku?.trim();
    const lines = await this.prisma.saleLine.findMany({
      where: {
        sale: {
          status: 'COMPLETED',
          kind: 'SALE',
          soldAt: { gte: period.from, lte: period.to },
        },
        ...(sku ? { product: { sku } } : {}),
      },
      select: {
        quantity: true,
        unitPrice: true,
        productId: true,
        product: { select: { sku: true, name: true } },
        sale: {
          select: {
            id: true,
            soldAt: true,
            store: { select: { id: true, name: true, province: true } },
          },
        },
      },
    });

    return lines.map((line) => {
      const province = line.sale.store.province?.trim();
      return {
        saleId: line.sale.id,
        productId: line.productId,
        sku: line.product.sku,
        name: line.product.name,
        storeId: line.sale.store.id,
        storeName: line.sale.store.name,
        region: province && province.length > 0 ? province : 'Chưa rõ khu vực',
        quantity: line.quantity,
        revenue: line.unitPrice.mul(line.quantity),
        soldAt: line.sale.soldAt,
      };
    });
  }

  private aggregateTotals(events: SaleEvent[]): GroupTotals {
    const totals: GroupTotals = {
      unitsSold: 0,
      revenue: new Prisma.Decimal(0),
      saleIds: new Set<string>(),
    };
    for (const event of events) {
      totals.unitsSold += event.quantity;
      totals.revenue = totals.revenue.plus(event.revenue);
      totals.saleIds.add(event.saleId);
    }
    return totals;
  }

  private trend(events: SaleEvent[], period: Period): 'UP' | 'DOWN' | 'FLAT' | null {
    const saleDays = new Set(events.map((event) => event.soldAt.toISOString().slice(0, 10)));
    if (saleDays.size < 2) return null;
    const midpoint = period.from.getTime() + (period.to.getTime() - period.from.getTime()) / 2;
    let first = 0;
    let second = 0;
    for (const event of events) {
      if (event.soldAt.getTime() < midpoint) first += event.quantity;
      else second += event.quantity;
    }
    if (first === 0 && second === 0) return null;
    if (first === 0) return 'UP';
    if (second === 0) return 'DOWN';
    const change = (second - first) / first;
    if (change > 0.05) return 'UP';
    if (change < -0.05) return 'DOWN';
    return 'FLAT';
  }

  private velocity(units: number, period: Period): number {
    return Math.round((units / period.days) * 100) / 100;
  }

  private money(value: Prisma.Decimal): string {
    return value.toFixed(2);
  }

  private positiveInt(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.trunc(value)
      : fallback;
  }

  private periodView(period: Period): { from: string; to: string; days: number } {
    return {
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      days: period.days,
    };
  }

  private period(input: { from?: Date; to?: Date }): Period {
    const to = input.to ?? new Date();
    const from = input.from ?? new Date(to.getTime() - DEFAULT_LOOKBACK_DAYS * DAY_MS);
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      from.getTime() > to.getTime()
    ) {
      throw new BadRequestException({
        code: 'REPORT_INVALID_PERIOD',
        message: 'Khoảng thời gian báo cáo không hợp lệ.',
      });
    }
    const days = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / DAY_MS));
    return { from, to, days };
  }
}
