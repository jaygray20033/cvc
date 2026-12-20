import { Role } from '@cvc/shared';
import type { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { roomDisplayName } from '../deal-rooms/guest-name';
import type { ConversationQuery } from './support.dto';

function buyerRoom(userId: string): Prisma.DealRoomWhereInput {
  return { order: { buyerId: userId }, members: { some: { userId, role: 'buyer' } } };
}

const chat = { type: { in: ['TEXT', 'OFFER'] } } satisfies Prisma.MessageWhereInput;
const latest = [
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.MessageOrderByWithRelationInput[];

export function unreadDealMessages(userId: string): Prisma.MessageWhereInput {
  return {
    ...chat,
    room: buyerRoom(userId),
    senderId: { not: userId },
    reads: { none: { userId } },
  };
}

export function unreadReplies(userId: string): Prisma.SupportMessageWhereInput {
  return {
    ticket: { userId },
    ownerUnread: true,
    fromStaff: true,
    internal: false,
    OR: [{ authorId: null }, { authorId: { not: userId } }],
  };
}

function excerpt(body: string) {
  const chars = Array.from(body.trim().replace(/\s+/gu, ' '));
  return chars.length > 120 ? chars.slice(0, 120).join('') + '…' : chars.join('');
}

function displayName(name?: string | null) {
  return name?.trim() && !name.includes('@') ? name.trim() : null;
}

// Rank only customer-visible messages. Ticket.lastMessageAt also changes for staff notes.
// Keep the rank, preview and unread count in the same transaction snapshot.
export async function listConversations(
  tx: Prisma.TransactionClient,
  actor: AccessPayload,
  { page, limit }: ConversationQuery,
) {
  const userId = actor.sub;
  const take = page * limit + 1;
  const deals =
    actor.role === Role.Buyer
      ? await tx.message.groupBy({
          by: ['roomId'],
          where: { ...chat, room: buyerRoom(userId) },
          _max: { createdAt: true },
          orderBy: [{ _max: { createdAt: 'desc' } }, { roomId: 'asc' }],
          take,
        })
      : [];
  const tickets = await tx.supportMessage.groupBy({
    by: ['ticketId'],
    where: { ticket: { userId }, internal: false },
    _max: { createdAt: true },
    orderBy: [{ _max: { createdAt: 'desc' } }, { ticketId: 'asc' }],
    take,
  });
  // Stable sort preserves channel then id order for ties.
  const ranked = [
    ...deals.map((row) => ({ channel: 'deal', id: row.roomId, at: row._max.createdAt! })),
    ...tickets.map((row) => ({ channel: 'support', id: row.ticketId, at: row._max.createdAt! })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const slice = ranked.slice((page - 1) * limit, page * limit);
  const dealPage = slice.filter((row) => row.channel === 'deal');
  const supportPage = slice.filter((row) => row.channel === 'support');
  const rooms = dealPage.length
    ? await tx.dealRoom.findMany({
        where: { ...buyerRoom(userId), id: { in: dealPage.map((row) => row.id) } },
        select: {
          order: { select: { id: true, orderNo: true } },
          sourcingRequest: { select: { productName: true, title: true } },
          members: { select: { userId: true, role: true } },
          messages: {
            where: { ...chat, createdAt: { in: dealPage.map((row) => row.at) } },
            orderBy: latest,
            take: 1,
            select: {
              body: true,
              createdAt: true,
              senderId: true,
              sender: {
                select: {
                  profile: { select: { displayName: true } },
                  guestRoomIdentity: { select: { supplierDisplayName: true } },
                },
              },
            },
          },
          _count: { select: { messages: { where: unreadDealMessages(userId) } } },
        },
        orderBy: { id: 'asc' },
      })
    : [];
  const support = supportPage.length
    ? await tx.supportTicket.findMany({
        where: { userId, id: { in: supportPage.map((row) => row.id) } },
        select: {
          id: true,
          ticketNo: true,
          subject: true,
          messages: {
            where: { internal: false, createdAt: { in: supportPage.map((row) => row.at) } },
            orderBy: latest,
            take: 1,
            select: {
              body: true,
              createdAt: true,
              fromStaff: true,
              authorId: true,
              author: { select: { profile: { select: { displayName: true } } } },
            },
          },
          _count: { select: { messages: { where: unreadReplies(userId) } } },
        },
        orderBy: { id: 'asc' },
      })
    : [];

  const items = [
    ...rooms.flatMap((room) => {
      const message = room.messages[0];
      if (!message || !room.order) return [];
      const role = room.members.find((member) => member.userId === message.senderId)?.role;
      const own = message.senderId === userId;
      const body = message.body
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&#39;', "'")
        .replaceAll('&amp;', '&');
      return [
        {
          channel: 'deal' as const,
          orderId: room.order.id,
          reference: room.order.orderNo,
          title: room.sourcingRequest?.productName || room.sourcingRequest?.title || null,
          sender: own
            ? 'self'
            : role === 'supplier'
              ? 'supplier'
              : role === 'sales' || role === 'admin'
                ? 'staff'
                : 'member',
          senderName: !own && message.sender ? displayName(roomDisplayName(message.sender)) : null,
          preview: excerpt(body),
          createdAt: message.createdAt,
          unreadCount: room._count.messages,
        },
      ];
    }),
    ...support.flatMap((ticket) => {
      const message = ticket.messages[0];
      if (!message) return [];
      const own = message.authorId === userId;
      return [
        {
          channel: 'support' as const,
          ticketId: ticket.id,
          reference: ticket.ticketNo,
          title: ticket.subject,
          sender: own ? 'self' : message.fromStaff ? 'staff' : 'member',
          senderName: own ? null : displayName(message.author?.profile?.displayName),
          preview: excerpt(message.body),
          createdAt: message.createdAt,
          unreadCount: ticket._count.messages,
        },
      ];
    }),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return { items, hasMore: ranked.length > page * limit };
}
