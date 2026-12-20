import { createHash } from 'node:crypto';

import { Role } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RedisService } from '../redis/redis.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { hasWarehouseEvidence } from '../sourcing-ops/sourcing-data-access';
import { detectStorefrontContactViolation } from '../suppliers/suppliers.service';
import type {
  ListDealRoomMessagesInput,
  MarkDealRoomReadInput,
  SendDealRoomMessageInput,
} from './deal-rooms.dto';
import { DealRoomsService } from './deal-rooms.service';
import { roomDisplayName } from './guest-name';
import { sanitizeMessageBody } from './messages.sanitize';
import { activeCall, activeSales, lockSupportRoom } from './support-policy';
import { formatTranslationLabel } from './translations.service';

// P4.13 — Deal Room chat. Text is sanitized on write, attachments must be the
// sender's READY files, reads are tracked per member, and every page reuses
// the P4.12 membership check (outsiders get 404). Sends are rate limited per
// room+user through Redis so a single account cannot flood the room.
const SEND_LIMIT = 20;
const SEND_WINDOW_SECONDS = 10;

const MESSAGE_INCLUDE = {
  sender: {
    select: {
      id: true,
      profile: { select: { displayName: true } },
      guestRoomIdentity: { select: { supplierDisplayName: true } },
    },
  },
  attachments: {
    select: {
      id: true,
      fileObject: {
        select: {
          id: true,
          declaredMime: true,
          detectedMime: true,
          sizeBytes: true,
          status: true,
          scanStatus: true,
          thumbnailKey: true,
        },
      },
    },
    orderBy: { sortIndex: 'asc' as const },
  },
  translations: {
    orderBy: { lang: 'asc' as const },
    include: {
      author: {
        select: {
          id: true,
          email: true,
          profile: { select: { displayName: true } },
        },
      },
    },
  },
  reads: { select: { userId: true } },
} satisfies Prisma.MessageInclude;

type MessageRow = Prisma.MessageGetPayload<{ include: typeof MESSAGE_INCLUDE }>;

@Injectable()
export class DealRoomMessagesService {
  private readonly logger = new Logger(DealRoomMessagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rooms: DealRoomsService,
    private readonly files: FilesService,
    private readonly realtime: RealtimeService,
    private readonly redis: RedisService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  // GET /deal-rooms/:id/messages?cursor=&limit=
  async list(actor: AccessPayload, roomId: string, query: ListDealRoomMessagesInput) {
    const { room } = await this.rooms.assertChat(actor, roomId);
    const limit = query.limit ?? 30;

    let before: Prisma.MessageWhereInput | null = null;
    if (query.cursor) {
      const cursor = await this.prisma.message.findFirst({
        where: { id: query.cursor, roomId },
        select: { id: true, createdAt: true },
      });
      if (!cursor) throw new BadRequestException('Cursor không hợp lệ.');
      before = {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      };
    }

    const rows = await this.prisma.message.findMany({
      where: { roomId, ...(before ?? {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: MESSAGE_INCLUDE,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    // Return the page oldest→newest (chat order) while keeping the cursor at
    // the oldest message for the next (older) page.
    page.reverse();

    const activeProvider = (await this.settings.get<string>('translate.provider')) ?? 'off';
    if (
      actor.role === 'sales' &&
      (await activeCall(this.prisma, roomId, actor.sub)) !== room.supportCalls[0]?.id
    )
      throw new NotFoundException();

    return {
      roomId,
      productName: room.sourcingRequest?.title ?? room.title,
      viewerId: actor.sub,
      translationConfig: {
        provider: activeProvider,
        autoTranslateEnabled: activeProvider !== 'off',
      },
      messages: page.map((row) => ({
        ...this.mapMessage(row, actor.sub, roomId, actor.role),
        senderRole: room.members.find((member) => member.userId === row.senderId)?.role ?? null,
      })),
      nextCursor: hasMore ? page[0].id : null,
    };
  }

  // POST /deal-rooms/:id/messages
  async send(
    actor: AccessPayload,
    roomId: string,
    input: SendDealRoomMessageInput,
    guestName?: string | null,
  ) {
    const { room } = await this.rooms.assertChat(actor, roomId);
    await this.enforceSendRate(actor, roomId);

    const body = sanitizeMessageBody(input.body);
    if (!body) throw new BadRequestException('Nội dung tin nhắn không hợp lệ.');
    const attachmentIds = [...new Set(input.attachmentIds ?? [])];
    await this.validateAttachments(actor, attachmentIds);

    // G7: Non-blocking anti-circumvention flag in Deal Room chat (never blocks tracking numbers).
    const contactMatch =
      actor.role === Role.Sales || actor.role === Role.Admin
        ? null
        : detectStorefrontContactViolation(body);
    const messageData = contactMatch
      ? ({
          contactWarning: {
            detected: contactMatch,
            flaggedAt: new Date().toISOString(),
          },
        } satisfies Prisma.InputJsonValue)
      : undefined;

    // A retry after a lost HTTP response must hit the same primary key. Scope it to
    // the authenticated participant and room, keeping the existing cursor format.
    const stableId = input.clientMessageId
      ? 'c' +
        createHash('sha256')
          .update(JSON.stringify([roomId, actor.sub, input.clientMessageId]))
          .digest('hex')
          .slice(0, 24)
      : undefined;
    const created = await this.prisma
      .$transaction(async (tx) => {
        if (actor.role === 'sales') {
          await lockSupportRoom(tx, roomId);
          if ((await activeCall(tx, roomId, actor.sub)) !== room.supportCalls[0]?.id)
            throw new NotFoundException();
        }
        const message = await tx.message.create({
          data: {
            id: stableId,
            roomId,
            senderId: actor.sub,
            type: 'TEXT',
            body,
            // Reissuing an invitation can change the representative on the same room identity.
            ...(messageData || guestName
              ? { data: { ...messageData, ...(guestName ? { guestName } : {}) } }
              : {}),
            attachments: attachmentIds.length
              ? {
                  create: attachmentIds.map((fileObjectId, index) => ({
                    fileObjectId,
                    sortIndex: index,
                  })),
                }
              : undefined,
          },
          select: { id: true },
        });
        // Sender has implicitly read their own message.
        await tx.messageRead.create({ data: { messageId: message.id, userId: actor.sub } });
        return message;
      })
      .catch(async (error: unknown) => {
        if (
          !stableId ||
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== 'P2002'
        )
          throw error;
        const existing = await this.prisma.message.findFirst({
          where: { id: stableId, roomId, senderId: actor.sub },
          include: MESSAGE_INCLUDE,
        });
        if (!existing) throw error;
        if (
          existing.body !== body ||
          JSON.stringify(existing.attachments.map((a) => a.fileObject?.id)) !==
            JSON.stringify(attachmentIds)
        ) {
          throw new ConflictException('Mã tin nhắn đã được sử dụng cho nội dung khác.');
        }
        return { id: stableId, existing };
      });
    if ('existing' in created)
      return this.mapMessage(created.existing, actor.sub, roomId, actor.role);

    if (contactMatch) {
      const current = await this.rooms.assertMember(actor, roomId);
      const salesMembers = current.room.members.filter(
        (m) => m.role === 'admin' || (m.role === 'sales' && m.userId === activeSales(current.room)),
      );
      for (const sm of salesMembers) {
        await this.notifications
          .emit('deal.contact_flagged', sm.userId, {
            roomId,
            messageId: created.id,
            matches: contactMatch,
          })
          .catch(() => undefined);
      }
    }

    const message = await this.prisma.message.findUniqueOrThrow({
      where: { id: created.id },
      include: MESSAGE_INCLUDE,
    });
    const mapped = this.mapMessage(message, actor.sub, roomId, actor.role);
    this.realtime.toDealRoom(roomId, 'message.new', mapped);
    this.notifyInbox(room);
    this.logger.log({ roomId, messageId: message.id, actor: actor.sub }, 'deal message sent');
    return mapped;
  }

  // Personal sockets need only a refresh hint. Never send chat content outside the room.
  private notifyInbox(room: {
    order: { buyerId: string } | null;
    members: { userId: string; role: string }[];
  }) {
    const buyer = room.order?.buyerId;
    if (buyer && room.members.some((m) => m.userId === buyer && m.role === 'buyer'))
      this.realtime.toUser(buyer, 'inbox.changed', { channel: 'deal' });
  }

  // New viewers acknowledge only visible rows. Keep the cursor for legacy and guest clients.
  async markRead(actor: AccessPayload, roomId: string, input: MarkDealRoomReadInput) {
    await this.rooms.assertChat(actor, roomId);
    let scope: Prisma.MessageWhereInput;
    if ('messageIds' in input) {
      scope = {
        id: { in: input.messageIds },
        senderId: { not: actor.sub },
        type: { in: ['TEXT', 'OFFER'] },
      };
    } else {
      const target = await this.prisma.message.findFirst({
        where: { id: input.messageId, roomId },
        select: { id: true, createdAt: true },
      });
      if (!target) throw new NotFoundException('Tin nhắn không tồn tại.');
      scope = {
        OR: [
          { createdAt: { lt: target.createdAt } },
          { createdAt: target.createdAt, id: { lte: target.id } },
        ],
      };
    }
    const unread = await this.prisma.message.findMany({
      where: {
        roomId,
        ...scope,
        reads: { none: { userId: actor.sub } },
      },
      select: { id: true },
    });
    const marked = unread.length
      ? (
          await this.prisma.messageRead.createMany({
            data: unread.map((message) => ({ messageId: message.id, userId: actor.sub })),
            skipDuplicates: true,
          })
        ).count
      : 0;
    if (marked) {
      if (actor.role === 'buyer')
        this.realtime.toUser(actor.sub, 'inbox.changed', { channel: 'deal' });
      this.realtime.toDealRoom(roomId, 'message.read', {
        roomId,
        userId: actor.sub,
        messageIds: unread.map((message) => message.id),
      });
    }
    return { roomId, marked, ...('messageId' in input ? { upToMessageId: input.messageId } : {}) };
  }

  // GET /deal-rooms/:id/attachments/:attachmentId/download
  async downloadAttachment(actor: AccessPayload, roomId: string, attachmentId: string) {
    await this.rooms.assertChat(actor, roomId);
    // FilesService re-checks membership and only signs READY + CLEAN files.
    return this.files.downloadRoomAttachment(actor, roomId, attachmentId);
  }

  // Internal hook for order/status changes: writes a sender-less SYSTEM row
  // and pushes it to the room like any other message.
  async postSystemMessage(roomId: string, body: string): Promise<void> {
    const sanitized = sanitizeMessageBody(body);
    if (!sanitized) return;
    const message = await this.prisma.message.create({
      data: { roomId, type: 'SYSTEM', body: sanitized },
      include: MESSAGE_INCLUDE,
    });
    this.realtime.toDealRoom(roomId, 'message.new', this.mapMessage(message, '', roomId));
  }

  // P4.15 — offer traffic is a first-class OFFER message: rendered in the chat
  // timeline with the offer id in `data`, so the UI can deep-link to it.
  async postOfferMessage(
    roomId: string,
    senderId: string,
    body: string,
    data: Prisma.InputJsonValue,
  ): Promise<void> {
    const sanitized = sanitizeMessageBody(body);
    if (!sanitized) return;
    const message = await this.prisma.message.create({
      data: { roomId, senderId, type: 'OFFER', body: sanitized, data },
      include: {
        ...MESSAGE_INCLUDE,
        room: {
          select: {
            order: { select: { buyerId: true } },
            members: { select: { userId: true, role: true } },
          },
        },
      },
    });
    this.realtime.toDealRoom(roomId, 'message.new', this.mapMessage(message, senderId, roomId));
    this.notifyInbox(message.room);
  }

  // ---------------------------------------------------------------- helpers

  private async enforceSendRate(actor: AccessPayload, roomId: string): Promise<void> {
    const count = await this.redis.incrementWithTtl(
      `chat:send:${roomId}:${actor.sub}`,
      SEND_WINDOW_SECONDS,
    );
    if (count > SEND_LIMIT) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: `Bạn gửi quá nhanh. Vui lòng thử lại sau ${SEND_WINDOW_SECONDS} giây.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async validateAttachments(actor: AccessPayload, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const files = await this.prisma.fileObject.findMany({
      where: { id: { in: ids } },
      select: { id: true, ownerId: true, status: true },
    });
    if (files.length !== ids.length) {
      throw new BadRequestException('Tệp đính kèm không tồn tại.');
    }
    // Only files the sender uploaded (admins may forward any file).
    if (actor.role !== Role.Admin && files.some((file) => file.ownerId !== actor.sub)) {
      throw new ForbiddenException('Bạn chỉ có thể đính kèm tệp mình đã tải lên.');
    }
    if (files.some((file) => file.status !== 'READY')) {
      throw new BadRequestException('Tệp đính kèm chưa sẵn sàng.');
    }
    if (await hasWarehouseEvidence(this.prisma, ids))
      throw new ForbiddenException('Không được chuyển chứng từ nội bộ vào phòng giao dịch.');
  }

  private mapMessage(row: MessageRow, viewerId: string, roomId: string, viewerRole?: string) {
    const rawData =
      row.data && typeof row.data === 'object' && !Array.isArray(row.data)
        ? (row.data as Record<string, unknown>)
        : null;
    const canSeeModerationFlag = viewerRole === Role.Sales || viewerRole === Role.Admin;
    return {
      id: row.id,
      roomId: row.roomId,
      type: row.type,
      body: row.body,
      ...(canSeeModerationFlag && rawData?.contactWarning
        ? { contactWarning: rawData.contactWarning }
        : {}),
      sender: row.sender
        ? {
            id: row.sender.id,
            name:
              typeof rawData?.guestName === 'string'
                ? rawData.guestName
                : roomDisplayName(row.sender),
          }
        : null,
      attachments: row.attachments.map((attachment) => ({
        id: attachment.id,
        fileId: attachment.fileObject?.id ?? null,
        mime: attachment.fileObject?.detectedMime ?? attachment.fileObject?.declaredMime ?? null,
        sizeBytes: attachment.fileObject?.sizeBytes ?? null,
        status: attachment.fileObject?.status ?? null,
        scanStatus: attachment.fileObject?.scanStatus ?? null,
        hasThumbnail: Boolean(attachment.fileObject?.thumbnailKey),
        downloadUrl: attachment.fileObject
          ? `/api/v1/deal-rooms/${roomId}/attachments/${attachment.id}/download`
          : null,
      })),
      translations: row.translations.map((t) => {
        const meta = formatTranslationLabel(t);
        return {
          id: t.id,
          lang: t.lang,
          text: t.text,
          source: t.source,
          provider: t.provider,
          autoTranslated: meta.autoTranslated,
          authorId: t.authorId,
          authorName: meta.authorName,
          label: meta.label,
          updatedAt: t.updatedAt,
        };
      }),
      readCount: row.reads.length,
      readByOthers: row.reads.filter((read) => read.userId !== row.senderId).length,
      readByMe: row.reads.some((read) => read.userId === viewerId),
      createdAt: row.createdAt,
    };
  }
}
