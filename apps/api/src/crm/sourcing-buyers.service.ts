import { Role } from '@cvc/shared';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import type { SourcingBuyersQuery, SourcingHistoryQuery } from './crm.dto';

const PAGE_SIZE = 10;
const policy = { purpose: 'SERVICE', marketingAllowed: false, retentionMonths: 12 } as const;

// Calendar months in UTC, including the boundary. Clamp Feb 29 to Feb 28.
export function serviceCutoff(now: Date) {
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(now.getUTCFullYear() - 1);
  if (cutoff.getUTCMonth() !== now.getUTCMonth()) cutoff.setUTCDate(0);
  return cutoff;
}

@Injectable()
export class SourcingBuyersService {
  constructor(private readonly db: PrismaService) {}

  // Same scope for search, counts, detail and the legacy contact's RFQ link.
  async requestScope(actor: AccessPayload): Promise<Prisma.SourcingRequestWhereInput | null> {
    const base = {
      deletedAt: null,
      updatedAt: { gte: serviceCutoff(new Date()) },
      buyer: { status: 'ACTIVE' },
    } as const;
    if (actor.role === Role.Admin) {
      const allowed = await this.db.userRole.findFirst({
        where: { userId: actor.sub, role: { in: ['admin_super', 'admin_ops'] } },
        select: { userId: true },
      });
      return allowed ? base : null;
    }
    if (actor.role !== Role.Sales) return null;
    return {
      ...base,
      assignedToId: actor.sub,
      OR: [
        { intakeSheet: null },
        { intakeSheet: { claimedByVnUserId: null } },
        { intakeSheet: { claimedByVnUserId: actor.sub } },
      ],
    };
  }

  async list(actor: AccessPayload, query: SourcingBuyersQuery) {
    const scope = await this.requestScope(actor);
    if (!scope) throw new ForbiddenException();
    const match = { contains: query.q };
    const where: Prisma.UserWhereInput = {
      sourcingRequests: { some: scope },
      ...(query.q
        ? {
            OR: [
              { profile: { displayName: match } },
              {
                sourcingRequests: {
                  some: {
                    AND: [
                      scope,
                      {
                        OR: [
                          { requestNo: match },
                          { title: match },
                          { productName: match },
                          { category: { name: match } },
                          { categoryBreadcrumbSnapshot: match },
                          { contactFullName: match },
                          { contactName: match },
                        ],
                      },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.user.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          profile: { select: { displayName: true } },
          _count: { select: { sourcingRequests: { where: scope } } },
          sourcingRequests: {
            where: scope,
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: {
              requestNo: true,
              productName: true,
              title: true,
              contactFullName: true,
              contactName: true,
              updatedAt: true,
            },
          },
        },
      }),
      this.db.user.count({ where }),
    ]);
    const items = rows.map((row) => {
      const latest = row.sourcingRequests[0];
      return {
        buyerId: row.id,
        name:
          row.profile?.displayName ||
          latest.contactFullName ||
          latest.contactName ||
          latest.requestNo,
        requestCount: row._count.sourcingRequests,
        latestRequestNo: latest.requestNo,
        latestProduct: latest.productName || latest.title,
        updatedAt: latest.updatedAt,
      };
    });
    return { policy, items, total, limit: PAGE_SIZE, page: query.page };
  }

  async history(actor: AccessPayload, buyerId: string, query: SourcingHistoryQuery) {
    const scope = await this.requestScope(actor);
    if (!scope) throw new ForbiddenException();
    const where = { ...scope, buyerId };
    // A contact explicitly tied to an RFQ must pass that RFQ's scope even
    // when the same buyer also has other visible RFQs.
    const care: Prisma.CrmActivityWhereInput = {
      contact: {
        deletedAt: null,
        ...(actor.role === Role.Sales ? { assignedToId: actor.sub } : {}),
        OR: [
          { userId: buyerId, sourcingRequestId: null },
          { sourcingRequest: where, OR: [{ userId: null }, { userId: buyerId }] },
        ],
      },
    };
    return this.db.$transaction(async (tx) => {
      const total = await tx.sourcingRequest.count({ where });
      if (!total) throw new NotFoundException('Không tìm thấy hồ sơ tìm nguồn.');
      const requests = await tx.sourcingRequest.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          requestNo: true,
          updatedAt: true,
          status: true,
          title: true,
          productName: true,
          market: true,
          quantity: true,
          quantityUnit: true,
          quantityUndetermined: true,
          categoryBreadcrumbSnapshot: true,
          category: { select: { name: true } },
          targetPrice: true,
          currency: true,
          targetUnitPrice: true,
          targetCurrency: true,
          dealRoom: {
            select: {
              supportCalls: {
                orderBy: { createdAt: 'desc' },
                select: { createdAt: true, joinedAt: true, endedAt: true },
              },
            },
          },
          optionProposals: {
            where: { publishedAt: { not: null }, status: { not: 'DRAFT' } },
            orderBy: [{ publishedAt: 'desc' }, { sortOrder: 'asc' }],
            select: {
              optionLabel: true,
              displayUnitPriceVnd: true,
              displayUnitPriceCny: true,
              displayCurrency: true,
              status: true,
              publishedAt: true,
            },
          },
          selection: { select: { quoteId: true } },
          quotes: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { id: true, unitPrice: true, currency: true, status: true, createdAt: true },
          },
          orders: {
            where: { buyerId },
            orderBy: { createdAt: 'desc' },
            select: { orderNo: true, status: true, selectedQuoteId: true },
          },
        },
      });
      const items = requests.map((r) => ({
        requestNo: r.requestNo,
        updatedAt: r.updatedAt,
        status: r.status,
        support: r.dealRoom?.supportCalls ?? [],
        product: r.productName || r.title,
        category: r.categoryBreadcrumbSnapshot || r.category?.name || null,
        market: r.market,
        quantity: r.quantityUndetermined ? null : r.quantity,
        unit: r.quantityUnit,
        target:
          r.targetUnitPrice !== null
            ? { amount: r.targetUnitPrice.toString(), currency: r.targetCurrency, unitPrice: true }
            : r.targetPrice !== null
              ? { amount: r.targetPrice.toString(), currency: r.currency, unitPrice: false }
              : null,
        offers: [
          ...r.optionProposals.map((p) => {
            const cny = p.displayCurrency === 'CNY' && p.displayUnitPriceCny !== null;
            return {
              label: p.optionLabel,
              amount: (cny && p.displayUnitPriceCny
                ? p.displayUnitPriceCny
                : p.displayUnitPriceVnd
              ).toString(),
              currency: cny ? 'CNY' : 'VND',
              status: p.status,
              selected: p.status === 'SELECTED',
              sentAt: p.publishedAt,
            };
          }),
          ...r.quotes.map((q) => ({
            label: null,
            amount: q.unitPrice.toString(),
            currency: q.currency,
            status: q.status,
            selected:
              q.status === 'SELECTED' ||
              r.selection?.quoteId === q.id ||
              r.orders.some((o) => o.selectedQuoteId === q.id),
            sentAt: q.createdAt,
          })),
        ],
        orders: r.orders.map(({ orderNo, status }) => ({ orderNo, status })),
      }));
      const activities = await tx.crmActivity.findMany({
        where: care,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip: (query.activityPage - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          type: true,
          subject: true,
          content: true,
          occurredAt: true,
          contact: { select: { sourcingRequest: { select: { requestNo: true } } } },
        },
      });
      return {
        policy,
        items,
        total,
        limit: PAGE_SIZE,
        page: query.page,
        activityPage: query.activityPage,
        activityTotal: await tx.crmActivity.count({ where: care }),
        activities: activities.map(({ contact, ...a }) => ({
          ...a,
          requestNo: contact.sourcingRequest?.requestNo ?? null,
        })),
      };
    });
  }
}
