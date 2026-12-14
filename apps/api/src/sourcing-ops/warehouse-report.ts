import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

import type { PrismaService } from '../prisma/prisma.service';

export const reportSchema = z
  .object({
    from: z.string().date(),
    to: z.string().date(),
    group: z.enum(['month', 'source', 'category', 'staff']).default('source'),
  })
  .strict()
  .refine((q) => q.from <= q.to && Date.parse(q.to) - Date.parse(q.from) <= 365 * 86400000);
export type ReportQuery = z.infer<typeof reportSchema>;

function groupStats(label: string) {
  return {
    label,
    suppliers: new Set<string>(),
    added: new Set<string>(),
    requests: new Set<string>(),
    won: new Set<string>(),
    quotes: 0,
    low: null as Prisma.Decimal | null,
    high: null as Prisma.Decimal | null,
  };
}
type Stats = ReturnType<typeof groupStats>;
function summarize(s: Stats) {
  return {
    label: s.label,
    suppliers: s.suppliers.size,
    added: s.added.size,
    quotes: s.quotes,
    ...(s.low && s.high ? { low: s.low.toString(), high: s.high.toString() } : {}),
    requests: s.requests.size,
    won: s.won.size,
    rate: s.requests.size ? Math.round((10000 * s.won.size) / s.requests.size) / 100 : null,
  };
}

export async function warehouseReport(db: PrismaService, query: ReportQuery, costs: boolean) {
  const from = new Date(query.from);
  const end = new Date(query.to + 'T23:59:59.999Z');
  const rows = await db.warehouseQuoteHistory.findMany({
    where: { quotedAt: { gte: from, lte: end } },
    orderBy: [{ quotedAt: 'asc' }, { id: 'asc' }],
    take: 50001,
    select: {
      warehouseSupplierId: true,
      warehouseSupplier: { select: { createdAt: true } },
      warehouseProductId: true,
      warehouseProduct: {
        select: { nameVi: true, categoryId: true, category: { select: { name: true } } },
      },
      sourceChannel: true,
      quotedByUserId: true,
      quotedByUser: { select: { profile: { select: { displayName: true } } } },
      quotedAt: true,
      rfqId: true,
      optionProposals: { where: { status: 'SELECTED' }, select: { requestId: true } },
      quantity: true,
      unit: true,
      incoterms: true,
      taxIncluded: true,
      unitPriceCny: costs,
    },
  });
  if (rows.length > 50000)
    throw new BadRequestException('Vui lòng chọn kỳ ngắn hơn (tối đa 50.000 báo giá).');
  const total = groupStats('total');
  const groups = new Map<string, Stats>();
  const prices = new Map<
    string,
    {
      product: string;
      quantity: number;
      unit: string;
      incoterms: string;
      taxIncluded: boolean;
      first: string;
      last: string;
      start: Date;
      end: Date;
      points: number;
    }
  >();
  for (const q of rows) {
    const product = q.warehouseProduct;
    const key =
      {
        month: q.quotedAt.toISOString().slice(0, 7),
        source: q.sourceChannel,
        category: product.categoryId,
        staff: q.quotedByUserId,
      }[query.group] ?? 'UNKNOWN';
    const label =
      query.group === 'category'
        ? product.category?.name
        : query.group === 'staff'
          ? q.quotedByUser?.profile?.displayName
          : null;
    const group = groups.get(key) ?? groupStats(label || key);
    groups.set(key, group);
    const first = !total.suppliers.has(q.warehouseSupplierId);
    for (const stat of [group, total]) {
      stat.quotes++;
      if (costs) {
        if (!stat.low || q.unitPriceCny.lt(stat.low)) stat.low = q.unitPriceCny;
        if (!stat.high || q.unitPriceCny.gt(stat.high)) stat.high = q.unitPriceCny;
      }
      stat.suppliers.add(q.warehouseSupplierId);
      if (first && q.warehouseSupplier.createdAt >= from && q.warehouseSupplier.createdAt <= end)
        stat.added.add(q.warehouseSupplierId);
      if (q.rfqId) {
        stat.requests.add(q.rfqId);
        if (q.optionProposals.some((p) => p.requestId === q.rfqId)) stat.won.add(q.rfqId);
      }
    }
    if (costs) {
      const series = JSON.stringify([
        q.warehouseSupplierId,
        q.warehouseProductId,
        q.quantity,
        q.unit,
        q.incoterms,
        q.taxIncluded,
      ]);
      const value = q.unitPriceCny.toString();
      const entry = prices.get(series) ?? {
        product: product.nameVi,
        quantity: q.quantity,
        unit: q.unit,
        incoterms: q.incoterms,
        taxIncluded: q.taxIncluded,
        first: value,
        last: value,
        start: q.quotedAt,
        end: q.quotedAt,
        points: 0,
      };
      entry.last = value;
      entry.end = q.quotedAt;
      entry.points++;
      prices.set(series, entry);
    }
  }
  return {
    query,
    total: summarize(total),
    groups: [...groups.entries()].map(([key, s]) => ({ key, ...summarize(s) })),
    prices: costs
      ? [...prices.values()]
          .filter((p) => p.points > 1)
          .map((p) => ({ ...p, change: new Prisma.Decimal(p.last).minus(p.first).toString() }))
      : [],
  };
}
