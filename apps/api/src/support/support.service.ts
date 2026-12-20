import { randomBytes } from 'node:crypto';

import { Role } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, SupportTicket } from '@prisma/client';

import type { RequestMeta } from '../auth/auth.constants';
import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { listConversations, unreadDealMessages, unreadReplies } from './conversations';
import type {
  AdminCreateSupportMessageInput,
  AdminListSupportTicketsQueryInput,
  AssignSupportTicketInput,
  ConversationQuery,
  CreateSupportMessageInput,
  CreateSupportTicketInput,
  ListSupportTicketsQueryInput,
  PublicContactInput,
  ResolveSupportTicketInput,
} from './support.dto';

// P4.52 — support tickets.
//
// A ticket belongs to one user; every user-facing read is scoped by userId and
// an id belonging to someone else behaves like a 404 (never leaks existence).
// Staff can assign, reply (public or internal note) and resolve. Status flow:
// OPEN → PENDING → RESOLVED; a user reply reopens PENDING/RESOLVED tickets.
const TICKET_NOT_FOUND = 'Không tìm thấy ticket hỗ trợ.';
const SUPPORT_GROUPS = ['admin_support', 'admin_super', 'admin_ops'];

const LIST_INCLUDE = {
  user: { select: { id: true, email: true } },
  assignedTo: { select: { id: true, email: true } },
  _count: { select: { messages: true } },
} satisfies Prisma.SupportTicketInclude;

const MESSAGE_ATTACHMENT_INCLUDE = {
  fileObject: {
    select: {
      id: true,
      purpose: true,
      declaredMime: true,
      detectedMime: true,
      sizeBytes: true,
      scanStatus: true,
      createdAt: true,
    },
  },
} satisfies Prisma.SupportMessageAttachmentInclude;

const USER_DETAIL_INCLUDE = {
  user: { select: { id: true, email: true } },
  assignedTo: { select: { id: true, email: true } },
  resolvedBy: { select: { id: true, email: true } },
  messages: {
    where: { internal: false },
    orderBy: { createdAt: 'asc' },
    include: {
      author: { select: { id: true, email: true } },
      attachments: { include: MESSAGE_ATTACHMENT_INCLUDE },
    },
  },
  events: {
    // Internal-note events are staff-only; do not leak their existence.
    where: { action: { not: 'internal_note' } },
    orderBy: { createdAt: 'asc' },
    include: { actor: { select: { id: true, email: true } } },
  },
} satisfies Prisma.SupportTicketInclude;

const ADMIN_DETAIL_INCLUDE = {
  ...USER_DETAIL_INCLUDE,
  messages: {
    orderBy: { createdAt: 'asc' },
    include: {
      author: { select: { id: true, email: true } },
      attachments: { include: MESSAGE_ATTACHMENT_INCLUDE },
    },
  },
} satisfies Prisma.SupportTicketInclude;

type ListRow = Prisma.SupportTicketGetPayload<{ include: typeof LIST_INCLUDE }>;
type UserDetailRow = Prisma.SupportTicketGetPayload<{ include: typeof USER_DETAIL_INCLUDE }>;
type AdminDetailRow = Prisma.SupportTicketGetPayload<{ include: typeof ADMIN_DETAIL_INCLUDE }>;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function makeTicketNo(): string {
  const shifted = new Date(Date.now() + 7 * 3600_000);
  const date = `${shifted.getUTCFullYear()}${pad(shifted.getUTCMonth() + 1)}${pad(
    shifted.getUTCDate(),
  )}`;
  return `SP-${date}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly realtime: RealtimeService,
  ) {}

  // ------------------------------------------------------- public contact (F17)

  async createFromPublicContact(input: PublicContactInput, meta?: RequestMeta) {
    if (input.website && input.website.trim().length > 0) {
      throw new BadRequestException({
        code: 'SPAM_DETECTED',
        message: 'Yêu cầu liên hệ không hợp lệ.',
      });
    }

    const cleanPhone = this.clean(input.phone);
    const headerLine = `[Liên hệ công khai — ${input.name} <${input.email}>${
      cleanPhone ? ` · ${cleanPhone}` : ''
    }]`;

    const ticket = await this.prisma.supportTicket.create({
      data: {
        ticketNo: makeTicketNo(),
        userId: null,
        guestName: input.name,
        guestEmail: input.email,
        guestPhone: cleanPhone,
        subject: input.subject,
        category: input.category,
        priority: 'NORMAL',
        status: 'OPEN',
        lastMessageAt: new Date(),
        messages: {
          create: {
            authorId: null,
            fromStaff: false,
            body: `${headerLine}\n\n${input.message}`,
          },
        },
        events: {
          create: {
            action: 'public_contact_created',
            toStatus: 'OPEN',
            note: `${input.name} <${input.email}>`,
          },
        },
      },
    });

    await this.audit.log({
      action: 'support.public_contact_created',
      entityType: 'SupportTicket',
      entityId: ticket.id,
      after: {
        ticketNo: ticket.ticketNo,
        guestEmail: ticket.guestEmail,
        guestName: ticket.guestName,
        subject: ticket.subject,
      },
      ip: meta?.ip ?? undefined,
      userAgent: meta?.userAgent ?? undefined,
    });

    await this.notifySupportStaff('support.ticket_created', {
      ticketId: ticket.id,
      ticketNo: ticket.ticketNo,
      subject: ticket.subject,
      priority: ticket.priority,
      userEmail: input.email,
    });

    return {
      id: ticket.id,
      ticketNo: ticket.ticketNo,
      status: ticket.status,
      createdAt: ticket.createdAt.toISOString(),
      message: 'Đã ghi nhận yêu cầu hỗ trợ. CVC sẽ phản hồi qua email của bạn.',
    };
  }

  // ---------------------------------------------------------------- user

  conversations(actor: AccessPayload, query: ConversationQuery) {
    return this.prisma.$transaction((tx) => listConversations(tx, actor, query));
  }

  async unreadSummary(actor: AccessPayload) {
    const userId = actor.sub;
    const support = unreadReplies(userId);
    const deal = unreadDealMessages(userId);
    return this.prisma.$transaction(async (tx) => {
      const supportCount = await tx.supportMessage.count({ where: support });
      const ticket = supportCount
        ? await tx.supportMessage.findFirst({
            where: support,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { ticketId: true },
          })
        : null;
      const dealCount = actor.role === Role.Buyer ? await tx.message.count({ where: deal }) : 0;
      const message = dealCount
        ? await tx.message.findFirst({
            where: deal,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { room: { select: { orderId: true } } },
          })
        : null;
      return {
        unreadCount: dealCount + supportCount,
        dealCount,
        supportCount,
        orderId: message?.room.orderId ?? null,
        ticketId: ticket?.ticketId ?? null,
      };
    });
  }

  async markRepliesRead(actor: AccessPayload, id: string, messageIds: string[]) {
    await this.requireOwnTicket(actor, id);
    const { count } = await this.prisma.supportMessage.updateMany({
      where: { ...unreadReplies(actor.sub), ticketId: id, id: { in: messageIds } },
      data: { ownerUnread: false },
    });
    if (count) this.realtime.toUser(actor.sub, 'inbox.changed', { channel: 'support' });
    return { marked: count };
  }

  async create(actor: AccessPayload, input: CreateSupportTicketInput) {
    const fileIds = await this.validateAttachments(actor, input.attachmentFileIds);
    const ticket = await this.prisma.supportTicket.create({
      data: {
        ticketNo: makeTicketNo(),
        userId: actor.sub,
        subject: input.subject,
        category: input.category,
        priority: input.priority,
        status: 'OPEN',
        lastMessageAt: new Date(),
        messages: {
          create: {
            authorId: actor.sub,
            fromStaff: false,
            body: input.message,
            ...(fileIds.length > 0
              ? {
                  attachments: {
                    create: fileIds.map((fileObjectId) => ({ fileObjectId })),
                  },
                }
              : {}),
          },
        },
        events: {
          create: {
            action: 'created',
            toStatus: 'OPEN',
            actorId: actor.sub,
          },
        },
      },
      include: USER_DETAIL_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'support.ticket_created',
      entityType: 'SupportTicket',
      entityId: ticket.id,
      after: { ticketNo: ticket.ticketNo, status: ticket.status, subject: ticket.subject },
    });
    await this.notifySupportStaff('support.ticket_created', {
      ticketId: ticket.id,
      ticketNo: ticket.ticketNo,
      subject: ticket.subject,
      priority: ticket.priority,
      userEmail: actor.email,
    });

    this.realtime.toUser(actor.sub, 'inbox.changed', { channel: 'support' });
    return this.mapUserDetail(ticket);
  }

  async listMine(actor: AccessPayload, query: ListSupportTicketsQueryInput) {
    const where: Prisma.SupportTicketWhereInput = { userId: actor.sub };
    if (query.status) where.status = query.status;
    const [items, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        include: LIST_INCLUDE,
        orderBy: { lastMessageAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.supportTicket.count({ where }),
    ]);
    return {
      items: items.map((row) => this.mapList(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detailMine(actor: AccessPayload, id: string) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: USER_DETAIL_INCLUDE,
    });
    if (!ticket || !ticket.userId || ticket.userId !== actor.sub) throw this.ticketNotFound();
    return this.mapUserDetail(ticket);
  }

  async addMessage(actor: AccessPayload, id: string, input: CreateSupportMessageInput) {
    const ticket = await this.requireOwnTicket(actor, id);
    const fileIds = await this.validateAttachments(actor, input.attachmentFileIds);
    const fromStatus = ticket.status;
    const now = new Date();

    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        // A user reply always needs staff attention again.
        status: 'OPEN',
        lastMessageAt: now,
        resolvedAt: null,
        resolvedById: null,
        resolutionNote: null,
        messages: {
          create: {
            authorId: actor.sub,
            fromStaff: false,
            body: input.body,
            ...(fileIds.length > 0
              ? {
                  attachments: {
                    create: fileIds.map((fileObjectId) => ({ fileObjectId })),
                  },
                }
              : {}),
          },
        },
        events: {
          create: {
            action: 'user_message',
            fromStatus,
            toStatus: 'OPEN',
            actorId: actor.sub,
          },
        },
      },
      include: USER_DETAIL_INCLUDE,
    });

    if (fromStatus !== 'OPEN') {
      await this.audit.log({
        actorId: actor.sub,
        actorRole: actor.role,
        action: 'support.ticket_reopened',
        entityType: 'SupportTicket',
        entityId: id,
        before: { status: fromStatus },
        after: { status: 'OPEN' },
      });
    }

    if (updated.assignedToId) {
      await this.notifications.emit('support.ticket_user_replied', updated.assignedToId, {
        ticketId: updated.id,
        ticketNo: updated.ticketNo,
        subject: updated.subject,
        userEmail: actor.email,
      });
    } else {
      await this.notifySupportStaff('support.ticket_user_replied', {
        ticketId: updated.id,
        ticketNo: updated.ticketNo,
        subject: updated.subject,
        userEmail: actor.email,
      });
    }

    this.realtime.toUser(actor.sub, 'inbox.changed', { channel: 'support' });
    return this.mapUserDetail(updated);
  }

  // --------------------------------------------------------------- admin

  async listAdmin(query: AdminListSupportTicketsQueryInput) {
    const where: Prisma.SupportTicketWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.priority) where.priority = query.priority;
    if (query.assignedToId) where.assignedToId = query.assignedToId;
    if (query.userId) where.userId = query.userId;
    if (query.q) {
      where.OR = [
        { ticketNo: { contains: query.q } },
        { subject: { contains: query.q } },
        { guestEmail: { contains: query.q } },
        { guestName: { contains: query.q } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        include: LIST_INCLUDE,
        orderBy: { lastMessageAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.supportTicket.count({ where }),
    ]);
    return {
      items: items.map((row) => this.mapList(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detailAdmin(id: string) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: ADMIN_DETAIL_INCLUDE,
    });
    if (!ticket) throw this.ticketNotFound();
    return this.mapAdminDetail(ticket);
  }

  async adminAddMessage(actor: AccessPayload, id: string, input: AdminCreateSupportMessageInput) {
    const ticket = await this.requireTicket(id);
    const fileIds = await this.validateAttachments(actor, input.attachmentFileIds);
    const fromStatus = ticket.status;
    const now = new Date();
    // Internal notes do not move the ticket or notify the owner.
    const toStatus = input.internal
      ? fromStatus
      : fromStatus === 'RESOLVED'
        ? 'PENDING'
        : fromStatus === 'OPEN'
          ? 'PENDING'
          : fromStatus;

    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status: toStatus,
        lastMessageAt: now,
        ...(input.internal
          ? {}
          : {
              resolvedAt: null,
              resolvedById: null,
              resolutionNote: null,
            }),
        messages: {
          create: {
            authorId: actor.sub,
            fromStaff: true,
            internal: input.internal,
            ownerUnread: !input.internal && !!ticket.userId && ticket.userId !== actor.sub,
            body: input.body,
            ...(fileIds.length > 0
              ? {
                  attachments: {
                    create: fileIds.map((fileObjectId) => ({ fileObjectId })),
                  },
                }
              : {}),
          },
        },
        events: {
          create: {
            action: input.internal ? 'internal_note' : 'staff_message',
            fromStatus,
            toStatus,
            actorId: actor.sub,
          },
        },
      },
      include: ADMIN_DETAIL_INCLUDE,
    });

    if (toStatus !== fromStatus) {
      await this.audit.log({
        actorId: actor.sub,
        actorRole: actor.role,
        action: 'support.ticket_status_changed',
        entityType: 'SupportTicket',
        entityId: id,
        before: { status: fromStatus },
        after: { status: toStatus },
      });
    }
    if (!input.internal && updated.userId) {
      this.realtime.toUser(updated.userId, 'inbox.changed', { channel: 'support' });
      await this.notifications.emit('support.ticket_replied', updated.userId, {
        ticketId: updated.id,
        ticketNo: updated.ticketNo,
        subject: updated.subject,
      });
    }
    return this.mapAdminDetail(updated);
  }

  async assign(actor: AccessPayload, id: string, input: AssignSupportTicketInput) {
    const ticket = await this.requireTicket(id);
    if (ticket.status === 'RESOLVED') {
      throw new ConflictException({
        code: 'SUPPORT_TICKET_RESOLVED',
        message: 'Ticket đã kết luận, không thể phân công lại.',
      });
    }
    const assignedToId = input.assignedToId ?? actor.sub;
    const assignee = await this.prisma.user.findFirst({
      where: {
        id: assignedToId,
        status: 'ACTIVE',
        AND: [
          { userRoles: { some: { role: 'admin' } } },
          { userRoles: { some: { role: { in: SUPPORT_GROUPS } } } },
        ],
      },
      select: { id: true, email: true },
    });
    if (!assignee) {
      throw new BadRequestException({
        code: 'SUPPORT_ASSIGNEE_INVALID',
        message: 'Nhân viên được phân công không hợp lệ.',
      });
    }

    const fromStatus = ticket.status;
    const toStatus = fromStatus === 'OPEN' ? 'PENDING' : fromStatus;
    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        assignedToId,
        status: toStatus,
        events: {
          create: {
            action: 'assigned',
            fromStatus,
            toStatus,
            note: assignee.email,
            actorId: actor.sub,
          },
        },
      },
      include: ADMIN_DETAIL_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'support.ticket_assigned',
      entityType: 'SupportTicket',
      entityId: id,
      before: { assignedToId: ticket.assignedToId, status: ticket.status },
      after: { assignedToId, status: updated.status },
    });
    await this.notifications.emit('support.ticket_assigned', assignedToId, {
      ticketId: updated.id,
      ticketNo: updated.ticketNo,
      subject: updated.subject,
      priority: updated.priority,
    });
    return this.mapAdminDetail(updated);
  }

  async resolve(actor: AccessPayload, id: string, input: ResolveSupportTicketInput) {
    const ticket = await this.requireTicket(id);
    if (ticket.status === 'RESOLVED') {
      throw new ConflictException({
        code: 'SUPPORT_TICKET_ALREADY_RESOLVED',
        message: 'Ticket đã được kết luận trước đó.',
      });
    }
    const note = this.clean(input.note);
    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        resolvedById: actor.sub,
        resolutionNote: note,
        events: {
          create: {
            action: 'resolved',
            fromStatus: ticket.status,
            toStatus: 'RESOLVED',
            note,
            actorId: actor.sub,
          },
        },
      },
      include: ADMIN_DETAIL_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'support.ticket_resolved',
      entityType: 'SupportTicket',
      entityId: id,
      before: { status: ticket.status },
      after: { status: updated.status, note },
    });
    if (updated.userId) {
      await this.notifications.emit('support.ticket_resolved', updated.userId, {
        ticketId: updated.id,
        ticketNo: updated.ticketNo,
        subject: updated.subject,
        note: note ?? '',
      });
    }
    return this.mapAdminDetail(updated);
  }

  async downloadAttachmentMine(actor: AccessPayload, ticketId: string, attachmentId: string) {
    const ticket = await this.requireOwnTicket(actor, ticketId);
    const attachment = await this.prisma.supportMessageAttachment.findFirst({
      where: {
        id: attachmentId,
        message: { ticketId: ticket.id, internal: false },
      },
      select: { fileObjectId: true },
    });
    if (!attachment) {
      throw new NotFoundException({
        code: 'SUPPORT_ATTACHMENT_NOT_FOUND',
        message: 'Không tìm thấy tệp đính kèm.',
      });
    }
    return this.files.presignAuthorized(actor, attachment.fileObjectId);
  }

  async downloadAttachmentAdmin(actor: AccessPayload, ticketId: string, attachmentId: string) {
    await this.requireTicket(ticketId);
    const attachment = await this.prisma.supportMessageAttachment.findFirst({
      where: {
        id: attachmentId,
        message: { ticketId },
      },
      select: { fileObjectId: true },
    });
    if (!attachment) {
      throw new NotFoundException({
        code: 'SUPPORT_ATTACHMENT_NOT_FOUND',
        message: 'Không tìm thấy tệp đính kèm.',
      });
    }
    return this.files.presignAuthorized(actor, attachment.fileObjectId);
  }

  // -------------------------------------------------------------- helpers

  private async validateAttachments(actor: AccessPayload, rawIds?: string[]): Promise<string[]> {
    if (!rawIds || rawIds.length === 0) return [];
    const uniqueIds = Array.from(new Set(rawIds));
    const files = await this.prisma.fileObject.findMany({
      where: {
        id: { in: uniqueIds },
        status: 'READY',
        ...(actor.role === 'admin' ? {} : { ownerId: actor.sub }),
      },
      select: { id: true },
    });
    if (files.length !== uniqueIds.length) {
      throw new BadRequestException({
        code: 'SUPPORT_INVALID_ATTACHMENTS',
        message: 'Một hoặc nhiều tệp đính kèm không hợp lệ hoặc chưa xác nhận tải lên.',
      });
    }
    return uniqueIds;
  }

  private async requireTicket(id: string): Promise<SupportTicket> {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (!ticket) throw this.ticketNotFound();
    return ticket;
  }

  private async requireOwnTicket(actor: AccessPayload, id: string): Promise<SupportTicket> {
    const ticket = await this.requireTicket(id);
    if (!ticket.userId || ticket.userId !== actor.sub) throw this.ticketNotFound();
    return ticket;
  }

  private async notifySupportStaff(event: string, data: Record<string, unknown>): Promise<void> {
    const staff = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: { some: { role: { in: SUPPORT_GROUPS } } },
      },
      select: { id: true },
    });
    for (const row of staff) await this.notifications.emit(event, row.id, data);
  }

  private clean(value?: string | null): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  }

  private ticketNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'SUPPORT_TICKET_NOT_FOUND',
      message: TICKET_NOT_FOUND,
    });
  }

  private mapList(row: ListRow) {
    return {
      ...this.mapBase(row),
      user: row.user,
      assignedTo: row.assignedTo,
      messageCount: row._count.messages,
    };
  }

  private mapBase(row: SupportTicket) {
    return {
      id: row.id,
      ticketNo: row.ticketNo,
      userId: row.userId,
      guestName: row.guestName,
      guestEmail: row.guestEmail,
      guestPhone: row.guestPhone,
      subject: row.subject,
      category: row.category,
      status: row.status,
      priority: row.priority,
      assignedToId: row.assignedToId,
      lastMessageAt: row.lastMessageAt.toISOString(),
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      resolvedById: row.resolvedById,
      resolutionNote: row.resolutionNote,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapUserDetail(row: UserDetailRow) {
    return {
      ...this.mapBase(row),
      user: row.user,
      assignedTo: row.assignedTo,
      resolvedBy: row.resolvedBy,
      messages: row.messages.map((message) => this.mapMessage(message)),
      events: row.events.map((event) => this.mapEvent(event)),
    };
  }

  private mapAdminDetail(row: AdminDetailRow) {
    return {
      ...this.mapBase(row),
      user: row.user,
      assignedTo: row.assignedTo,
      resolvedBy: row.resolvedBy,
      messages: row.messages.map((message) => this.mapMessage(message)),
      events: row.events.map((event) => this.mapEvent(event)),
    };
  }

  private mapMessage(message: {
    id: string;
    authorId: string | null;
    author: { id: string; email: string } | null;
    fromStaff: boolean;
    ownerUnread: boolean;
    internal: boolean;
    body: string;
    createdAt: Date;
    attachments?: Array<{
      id: string;
      fileObjectId: string;
      fileObject: {
        id: string;
        purpose: string | null;
        declaredMime: string;
        detectedMime: string | null;
        sizeBytes: number;
        scanStatus: string;
        createdAt: Date;
      };
    }>;
  }) {
    return {
      id: message.id,
      authorId: message.authorId,
      author: message.author,
      fromStaff: message.fromStaff,
      ownerUnread: message.ownerUnread,
      internal: message.internal,
      body: message.body,
      attachments: (message.attachments ?? []).map((att) => ({
        id: att.id,
        fileObjectId: att.fileObjectId,
        mime: att.fileObject.detectedMime ?? att.fileObject.declaredMime,
        sizeBytes: att.fileObject.sizeBytes,
        scanStatus: att.fileObject.scanStatus,
        purpose: att.fileObject.purpose,
        createdAt: att.fileObject.createdAt.toISOString(),
      })),
      createdAt: message.createdAt.toISOString(),
    };
  }

  private mapEvent(event: {
    id: string;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    note: string | null;
    actor: { id: string; email: string } | null;
    createdAt: Date;
  }) {
    return {
      id: event.id,
      action: event.action,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      note: event.note,
      actor: event.actor,
      createdAt: event.createdAt.toISOString(),
    };
  }
}
