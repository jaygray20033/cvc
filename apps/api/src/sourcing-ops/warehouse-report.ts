import { CN_QUOTE_SOURCES, computeSourcingSlaState } from '@cvc/shared';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

import type { PrismaService } from '../prisma/prisma.service';

export const reportSchema = z
  .object({
    from: z.string().date(),
    to: z.string().date(),
    group: z.enum(['month', 'source', 'category', 'staff', 'team']).default('source'),
  })
  .strict()
  .refine((q) => q.from <= q.to && Date.parse(q.to) - Date.parse(q.from) <= 365 * 86400000);
export type ReportQuery = z.infer<typeof reportSchema>;

function groupStats(label: string) {
  return {
    label,
    suppliers: new Set<string>(),
    linked: new Set<string>(),
    buyers: new Set<string>(),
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
    linked: s.linked.size,
    external: s.suppliers.size - s.linked.size,
    buyers: s.buyers.size,
    added: s.added.size,
    quotes: s.quotes,
    ...(s.low && s.high ? { low: s.low.toString(), high: s.high.toString() } : {}),
    requests: s.requests.size,
    won: s.won.size,
    rate: s.requests.size ? Math.round((10000 * s.won.size) / s.requests.size) / 100 : null,
  };
}

const limit = 50000;
function checkLimit(count: number) {
  if (count > limit)
    throw new BadRequestException(
      'Vui lòng chọn kỳ ngắn hơn (tối đa 50.000 báo giá, phiếu hoặc nhiệm vụ mỗi loại).',
    );
}

// RFQs enter demand when created, including requests still waiting for their first quote.
// A team enters the workload when dispatched, independently of the quote-date report.
async function management(db: PrismaService, period: { gte: Date; lte: Date }) {
  const [created, linked, requests, tasks] = await db.$transaction([
    db.warehouseSupplier.count({ where: { createdAt: period } }),
    db.warehouseSupplier.count({
      where: { createdAt: period, supplier: { accounts: { some: {} } } },
    }),
    db.sourcingRequest.findMany({
      where: { createdAt: period, deletedAt: null },
      take: limit + 1,
      select: {
        buyerId: true,
        category: { select: { id: true, name: true } },
        intakeSheet: { select: { confirmedCategory: { select: { id: true, name: true } } } },
      },
    }),
    db.cnSourcingTask.findMany({
      where: { dispatchedAt: period, request: { deletedAt: null } },
      take: limit + 1,
      select: {
        teamCode: true,
        acceptedAt: true,
        completedAt: true,
        intakeSheet: { select: { slaDueAt: true } },
      },
    }),
  ]);
  checkLimit(requests.length);
  checkLimit(tasks.length);
  const buyers = new Set<string>();
  const categories = new Map<
    string,
    { label: string | null; requests: number; buyers: Set<string> }
  >();
  for (const request of requests) {
    const category = request.intakeSheet?.confirmedCategory ?? request.category;
    const key = category?.id ?? 'UNKNOWN';
    const row = categories.get(key) ?? {
      label: category?.name ?? null,
      requests: 0,
      buyers: new Set<string>(),
    };
    row.requests++;
    row.buyers.add(request.buyerId);
    buyers.add(request.buyerId);
    categories.set(key, row);
  }
  const teams = new Map<
    string,
    { team: string; assigned: number; accepted: number; completed: number; onTime: number }
  >();
  for (const task of tasks) {
    const row = teams.get(task.teamCode) ?? {
      team: task.teamCode,
      assigned: 0,
      accepted: 0,
      completed: 0,
      onTime: 0,
    };
    row.assigned++;
    if (task.acceptedAt) row.accepted++;
    if (task.completedAt) {
      row.completed++;
      if (
        !computeSourcingSlaState({
          slaDueAt: task.intakeSheet.slaDueAt,
          completedOrPublishedAt: task.completedAt,
        }).isBreached
      )
        row.onTime++;
    }
    teams.set(task.teamCode, row);
  }
  return {
    newSuppliers: { created, linked, external: created - linked },
    demand: {
      requests: requests.length,
      buyers: buyers.size,
      categories: [...categories.values()]
        .map((row) => ({
          label: row.label,
          requests: row.requests,
          buyers: row.buyers.size,
        }))
        .sort((a, b) => b.requests - a.requests || (a.label ?? '').localeCompare(b.label ?? '')),
    },
    teams: [...teams.values()].sort((a, b) => a.team.localeCompare(b.team)),
  };
}

export async function warehouseReport(db: PrismaService, query: ReportQuery, costs: boolean) {
  const from = new Date(query.from);
  const end = new Date(query.to + 'T23:59:59.999Z');
  const rows = await db.warehouseQuoteHistory.findMany({
    where: {
      quotedAt: { gte: from, lte: end },
      OR: [{ rfqId: null }, { rfq: { deletedAt: null } }],
    },
    orderBy: [{ quotedAt: 'asc' }, { id: 'asc' }],
    take: limit + 1,
    select: {
      warehouseSupplierId: true,
      warehouseSupplier: {
        select: {
          createdAt: true,
          supplier: { select: { _count: { select: { accounts: true } } } },
        },
      },
      rfq: { select: { buyerId: true } },
      cnTask: { select: { teamCode: true } },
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
  checkLimit(rows.length);
  const overview = await management(db, { gte: from, lte: end });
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
        source: CN_QUOTE_SOURCES.find((channel) => channel === q.sourceChannel),
        team: q.cnTask?.teamCode,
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
      if (q.warehouseSupplier.supplier?._count.accounts) stat.linked.add(q.warehouseSupplierId);
      if (q.rfq) stat.buyers.add(q.rfq.buyerId);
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
  const changes = [...prices.values()]
    .filter((p) => p.points > 1)
    .map((p) => ({ ...p, change: new Prisma.Decimal(p.last).minus(p.first).toString() }));
  const movement = { up: 0, down: 0, flat: 0 };
  for (const p of changes) {
    const delta = new Prisma.Decimal(p.change);
    movement[delta.gt(0) ? 'up' : delta.lt(0) ? 'down' : 'flat']++;
  }
  return {
    ...overview,
    query,
    total: summarize(total),
    groups: [...groups.entries()].map(([key, s]) => ({ key, ...summarize(s) })),
    prices: changes,
    ...(costs ? { movement } : {}),
  };
}
