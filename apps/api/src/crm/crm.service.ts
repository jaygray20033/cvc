import { Role } from '@cvc/shared';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CrmContact, CrmPipelineStage, Prisma } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateActivityInput,
  CreateContactInput,
  ListContactsQueryInput,
  PipelineQueryInput,
  UpdateContactInput,
} from './crm.dto';
import { SourcingBuyersService } from './sourcing-buyers.service';

// P4.49 — network/CRM.
//
// One contact row is shared by the admin view and the sales pipeline. Sales
// users only ever see contacts assigned to them; every read/write goes through
// scopeWhere()/requireContact() so an unassigned id behaves like a 404 (never
// leaks that the contact exists). Admin can see and reassign everything.
const CONTACT_NOT_FOUND = 'Không tìm thấy liên hệ.';
const DAY_MS = 86_400_000;

const STAGE_ORDER: CrmPipelineStage[] = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'PROPOSAL',
  'NEGOTIATION',
  'WON',
  'LOST',
];

const STAGE_LABELS: Record<CrmPipelineStage, string> = {
  NEW: 'Mới',
  CONTACTED: 'Đã liên hệ',
  QUALIFIED: 'Đủ điều kiện',
  PROPOSAL: 'Đề xuất',
  NEGOTIATION: 'Thương lượng',
  WON: 'Thành công',
  LOST: 'Mất',
};

const CONTACT_SUMMARY_SELECT = {
  id: true,
  name: true,
  phone: true,
  email: true,
  type: true,
  stage: true,
  stageUpdatedAt: true,
  nextFollowUpAt: true,
  reminderNote: true,
  assignedToId: true,
  storeId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CrmContactSelect;

const REMINDER_SELECT = {
  id: true,
  name: true,
  phone: true,
  type: true,
  stage: true,
  nextFollowUpAt: true,
  reminderNote: true,
  assignedTo: { select: { id: true, email: true } },
} satisfies Prisma.CrmContactSelect;

@Injectable()
export class CrmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly buyers: SourcingBuyersService,
  ) {}

  async listContacts(actor: AccessPayload, query: ListContactsQueryInput) {
    const where = this.listWhere(actor, query);
    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.crmContact.findMany({
        where,
        include: {
          assignedTo: { select: { id: true, email: true } },
          store: { select: { id: true, name: true, province: true } },
          _count: { select: { activities: true, visits: true } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.crmContact.count({ where }),
    ]);
    const contacts = await this.withVisibleRequests(actor, rows);
    return {
      items: contacts.map((row) => this.withStage(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detail(actor: AccessPayload, id: string) {
    const contact = await this.prisma.crmContact.findFirst({
      where: { id, ...this.scopeWhere(actor) },
      include: {
        assignedTo: { select: { id: true, email: true } },
        user: { select: { id: true, email: true } },
        store: { select: { id: true, name: true, province: true } },
        activities: {
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          include: { actor: { select: { id: true, email: true } } },
        },
        visits: {
          orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }],
          take: 20,
        },
        _count: { select: { activities: true, visits: true } },
      },
    });
    if (!contact) throw this.notFound();
    const [visible] = await this.withVisibleRequests(actor, [contact]);
    return this.withStage(visible);
  }

  async createContact(actor: AccessPayload, input: CreateContactInput) {
    const isAdmin = this.isAdmin(actor);
    let assignedToId = input.assignedToId ?? (isAdmin ? null : actor.sub);
    if (!isAdmin && assignedToId !== actor.sub) {
      throw new ForbiddenException({
        code: 'CRM_ASSIGN_FORBIDDEN',
        message: 'Chỉ quản trị viên được giao liên hệ cho người khác.',
      });
    }
    assignedToId = await this.requireUser(assignedToId);
    const userId = await this.requireUser(input.userId);
    const storeId = await this.requireStore(input.storeId);
    const sourcingRequestId = await this.requireSourcingRequest(
      actor,
      input.sourcingRequestId,
      userId,
    );

    const contact = await this.prisma.crmContact.create({
      data: {
        name: input.name,
        phone: this.clean(input.phone),
        email: this.clean(input.email),
        type: input.type,
        userId,
        storeId,
        assignedToId,
        stage: input.stage,
        stageUpdatedAt: new Date(),
        nextFollowUpAt: input.nextFollowUpAt ?? null,
        reminderNote: this.clean(input.reminderNote),
        sourcingRequestId,
        notes: this.clean(input.notes),
      },
      select: { id: true },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'crm.contact_created',
      entityType: 'CrmContact',
      entityId: contact.id,
      after: {
        name: input.name,
        type: input.type,
        stage: input.stage,
        assignedToId,
        storeId,
        sourcingRequestId,
      },
    });
    return this.detail(actor, contact.id);
  }

  async updateContact(actor: AccessPayload, id: string, input: UpdateContactInput) {
    const existing = await this.requireContact(actor, id);
    const isAdmin = this.isAdmin(actor);
    const data: Prisma.CrmContactUncheckedUpdateInput = {};

    if (input.name !== undefined) data.name = input.name;
    if (input.phone !== undefined) data.phone = this.clean(input.phone);
    if (input.email !== undefined) data.email = this.clean(input.email);
    if (input.type !== undefined) data.type = input.type;
    if (input.notes !== undefined) data.notes = this.clean(input.notes);
    if (input.reminderNote !== undefined) data.reminderNote = this.clean(input.reminderNote);
    if (input.nextFollowUpAt !== undefined) data.nextFollowUpAt = input.nextFollowUpAt;

    if (input.userId !== undefined) {
      data.userId = await this.requireUser(input.userId);
    }
    if (input.storeId !== undefined) {
      data.storeId = await this.requireStore(input.storeId);
    }
    if (
      input.sourcingRequestId !== undefined ||
      (input.userId !== undefined && existing.sourcingRequestId)
    ) {
      data.sourcingRequestId = await this.requireSourcingRequest(
        actor,
        input.sourcingRequestId === undefined
          ? existing.sourcingRequestId
          : input.sourcingRequestId,
        input.userId === undefined ? existing.userId : input.userId,
      );
    }
    if (input.assignedToId !== undefined) {
      if (!isAdmin && input.assignedToId !== actor.sub) {
        throw new ForbiddenException({
          code: 'CRM_ASSIGN_FORBIDDEN',
          message: 'Chỉ quản trị viên được giao liên hệ cho người khác.',
        });
      }
      data.assignedToId = await this.requireUser(input.assignedToId);
    }
    if (input.stage !== undefined) {
      data.stage = input.stage;
      data.stageUpdatedAt = new Date();
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException({
        code: 'CRM_NO_CHANGES',
        message: 'Không có thay đổi nào để cập nhật.',
      });
    }

    await this.prisma.crmContact.update({ where: { id }, data });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'crm.contact_updated',
      entityType: 'CrmContact',
      entityId: id,
      before: this.snapshot(existing),
      after: this.snapshot({ ...existing, ...data } as CrmContact),
    });
    return this.detail(actor, id);
  }

  async deleteContact(actor: AccessPayload, id: string) {
    const existing = await this.requireContact(actor, id);
    await this.prisma.crmContact.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'crm.contact_deleted',
      entityType: 'CrmContact',
      entityId: id,
      before: this.snapshot(existing),
      after: { deletedAt: new Date().toISOString() },
    });
    return { id, deleted: true };
  }

  async addActivity(actor: AccessPayload, id: string, input: CreateActivityInput) {
    const existing = await this.requireContact(actor, id);
    const activity = await this.prisma.crmActivity.create({
      data: {
        contactId: id,
        type: input.type,
        subject: input.subject,
        content: this.clean(input.content),
        occurredAt: input.occurredAt ?? new Date(),
        actorId: actor.sub,
      },
      select: { id: true, type: true, subject: true, occurredAt: true },
    });

    const contactData: Prisma.CrmContactUncheckedUpdateInput = {};
    if (input.stage !== undefined) {
      contactData.stage = input.stage;
      contactData.stageUpdatedAt = new Date();
    }
    if (input.nextFollowUpAt !== undefined) contactData.nextFollowUpAt = input.nextFollowUpAt;
    if (input.reminderNote !== undefined) contactData.reminderNote = this.clean(input.reminderNote);
    if (Object.keys(contactData).length > 0) {
      await this.prisma.crmContact.update({ where: { id }, data: contactData });
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'crm.activity_created',
      entityType: 'CrmActivity',
      entityId: activity.id,
      after: {
        contactId: id,
        type: activity.type,
        subject: activity.subject,
        occurredAt: activity.occurredAt.toISOString(),
      },
    });
    if (input.stage !== undefined && input.stage !== existing.stage) {
      await this.audit.log({
        actorId: actor.sub,
        actorRole: actor.role,
        action: 'crm.contact_stage_changed',
        entityType: 'CrmContact',
        entityId: id,
        before: { stage: existing.stage },
        after: { stage: input.stage, activityId: activity.id },
      });
    }
    return this.detail(actor, id);
  }

  async pipeline(actor: AccessPayload, query: PipelineQueryInput) {
    const isAdmin = this.isAdmin(actor);
    const contactScope: Prisma.CrmContactWhereInput = {
      deletedAt: null,
      ...(isAdmin ? {} : { assignedToId: actor.sub }),
      ...(isAdmin && query.assignedToId ? { assignedToId: query.assignedToId } : {}),
      ...(query.type ? { type: query.type } : {}),
    };
    const now = new Date();
    const reminderEnd = new Date(now.getTime() + query.reminderDays * DAY_MS);
    const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY_MS);

    const [stageCounts, typeCounts, total, won, lost, active, activityCount, newCount] =
      await Promise.all([
        this.prisma.crmContact.groupBy({
          by: ['stage'],
          where: contactScope,
          _count: { _all: true },
        }),
        this.prisma.crmContact.groupBy({
          by: ['type'],
          where: contactScope,
          _count: { _all: true },
        }),
        this.prisma.crmContact.count({ where: contactScope }),
        this.prisma.crmContact.count({ where: { ...contactScope, stage: 'WON' } }),
        this.prisma.crmContact.count({ where: { ...contactScope, stage: 'LOST' } }),
        this.prisma.crmContact.count({
          where: { ...contactScope, stage: { notIn: ['WON', 'LOST'] } },
        }),
        this.prisma.crmActivity.count({
          where: { occurredAt: { gte: sevenDaysAgo }, contact: contactScope },
        }),
        this.prisma.crmContact.count({
          where: { ...contactScope, createdAt: { gte: thirtyDaysAgo } },
        }),
      ]);

    const reminderWhere: Prisma.CrmContactWhereInput = {
      ...contactScope,
      nextFollowUpAt: { not: null },
      stage: { notIn: ['WON', 'LOST'] },
    };
    const [overdue, upcoming, stageContacts] = await Promise.all([
      this.prisma.crmContact.findMany({
        where: { ...reminderWhere, nextFollowUpAt: { lt: now } },
        orderBy: { nextFollowUpAt: 'asc' },
        take: 50,
        select: REMINDER_SELECT,
      }),
      this.prisma.crmContact.findMany({
        where: { ...reminderWhere, nextFollowUpAt: { gte: now, lte: reminderEnd } },
        orderBy: { nextFollowUpAt: 'asc' },
        take: 50,
        select: REMINDER_SELECT,
      }),
      Promise.all(
        STAGE_ORDER.map(async (stage) => {
          const count = stageCounts.find((row) => row.stage === stage)?._count._all ?? 0;
          const contacts =
            count === 0
              ? []
              : await this.prisma.crmContact.findMany({
                  where: { ...contactScope, stage },
                  orderBy: [{ nextFollowUpAt: 'asc' }, { updatedAt: 'desc' }],
                  take: 20,
                  select: CONTACT_SUMMARY_SELECT,
                });
          return {
            stage,
            label: STAGE_LABELS[stage],
            count,
            contacts: contacts.map((row) => this.withStage(row)),
          };
        }),
      ),
    ]);

    const decided = won + lost;
    return {
      generatedAt: now.toISOString(),
      scope: {
        role: actor.role,
        seesAll: isAdmin && !query.assignedToId,
        assignedToId: isAdmin ? (query.assignedToId ?? null) : actor.sub,
      },
      totals: {
        contacts: total,
        active,
        won,
        lost,
        winRate: decided > 0 ? Math.round((won / decided) * 1000) / 1000 : null,
      },
      kpis: {
        activitiesLast7Days: activityCount,
        newContactsLast30Days: newCount,
        overdueFollowUps: overdue.length,
        upcomingFollowUps: upcoming.length,
        byType: typeCounts
          .map((row) => ({ type: row.type, count: row._count._all }))
          .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
      },
      stages: stageContacts,
      reminders: {
        overdue: overdue.map((row) => this.withStage(row)),
        upcoming: upcoming.map((row) => this.withStage(row)),
      },
    };
  }

  private listWhere(
    actor: AccessPayload,
    query: ListContactsQueryInput,
  ): Prisma.CrmContactWhereInput {
    const isAdmin = this.isAdmin(actor);
    const where: Prisma.CrmContactWhereInput = {
      deletedAt: null,
      ...(isAdmin ? {} : { assignedToId: actor.sub }),
    };
    if (isAdmin && query.assignedToId) where.assignedToId = query.assignedToId;
    if (query.type) where.type = query.type;
    if (query.stage) where.stage = query.stage;
    if (query.q) {
      where.OR = [
        { name: { contains: query.q } },
        { phone: { contains: query.q } },
        { email: { contains: query.q } },
      ];
    }
    if (query.overdue) {
      where.nextFollowUpAt = { lt: new Date() };
      if (!query.stage) where.stage = { notIn: ['WON', 'LOST'] };
    }
    return where;
  }

  private scopeWhere(actor: AccessPayload): Prisma.CrmContactWhereInput {
    return {
      deletedAt: null,
      ...(this.isAdmin(actor) ? {} : { assignedToId: actor.sub }),
    };
  }

  private async requireContact(actor: AccessPayload, id: string): Promise<CrmContact> {
    const contact = await this.prisma.crmContact.findFirst({
      where: { id, ...this.scopeWhere(actor) },
    });
    if (!contact) throw this.notFound();
    return contact;
  }

  private async requireUser(id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!user) {
      throw new NotFoundException({
        code: 'CRM_USER_NOT_FOUND',
        message: 'Người dùng liên kết không tồn tại.',
      });
    }
    return user.id;
  }

  private async requireStore(id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    const store = await this.prisma.store.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!store) {
      throw new NotFoundException({
        code: 'CRM_STORE_NOT_FOUND',
        message: 'Điểm bán liên kết không tồn tại.',
      });
    }
    return store.id;
  }

  private async withVisibleRequests<T extends CrmContact>(actor: AccessPayload, contacts: T[]) {
    const ids = contacts.flatMap((c) => (c.sourcingRequestId ? [c.sourcingRequestId] : []));
    const scope = ids.length ? await this.buyers.requestScope(actor) : null;
    const requests = scope
      ? await this.prisma.sourcingRequest.findMany({
          where: { ...scope, id: { in: ids } },
          select: { id: true, buyerId: true, requestNo: true, title: true, status: true },
        })
      : [];
    const index = new Map(requests.map((r) => [r.id, r]));
    return contacts.map((c) => {
      const row = c.sourcingRequestId && index.get(c.sourcingRequestId);
      const sourcingRequest =
        row && (!c.userId || c.userId === row.buyerId)
          ? { id: row.id, requestNo: row.requestNo, title: row.title, status: row.status }
          : null;
      return { ...c, sourcingRequestId: sourcingRequest?.id ?? null, sourcingRequest };
    });
  }

  private async requireSourcingRequest(
    actor: AccessPayload,
    id: string | null | undefined,
    buyerId?: string | null,
  ): Promise<string | null> {
    if (!id) return null;
    const scope = await this.buyers.requestScope(actor);
    const request =
      scope &&
      (await this.prisma.sourcingRequest.findFirst({
        where: { ...scope, id, buyerId: buyerId ?? undefined },
        select: { id: true },
      }));
    if (!request) {
      throw new NotFoundException({
        code: 'CRM_SOURCING_REQUEST_NOT_FOUND',
        message: 'Yêu cầu tìm nguồn liên kết không tồn tại.',
      });
    }
    return request.id;
  }

  private snapshot(contact: CrmContact) {
    return {
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      type: contact.type,
      userId: contact.userId,
      storeId: contact.storeId,
      assignedToId: contact.assignedToId,
      stage: contact.stage,
      nextFollowUpAt: contact.nextFollowUpAt,
      reminderNote: contact.reminderNote,
      sourcingRequestId: contact.sourcingRequestId,
      notes: contact.notes,
    };
  }

  private withStage<T extends { stage: CrmPipelineStage }>(row: T): T & { stageLabel: string } {
    return { ...row, stageLabel: STAGE_LABELS[row.stage] };
  }

  private clean(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private isAdmin(actor: AccessPayload): boolean {
    return actor.role === Role.Admin;
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      code: 'CRM_CONTACT_NOT_FOUND',
      message: CONTACT_NOT_FOUND,
    });
  }
}
