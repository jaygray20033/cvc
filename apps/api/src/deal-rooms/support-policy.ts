import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const supportInclude = {
  sourcingRequest: {
    select: {
      id: true,
      title: true,
      assignedToId: true,
      intakeSheet: { select: { claimedByVnUserId: true } },
    },
  },
  order: { select: { status: true, orderNo: true } },
  supportCalls: { where: { endedAt: null }, take: 1 },
  members: { select: { userId: true, role: true } },
} satisfies Prisma.DealRoomInclude;
export type SupportRoom = Prisma.DealRoomGetPayload<{ include: typeof supportInclude }>;

export function owner(room: SupportRoom) {
  const request = room.sourcingRequest;
  return request
    ? (request.intakeSheet?.claimedByVnUserId ?? request.assignedToId)
    : room.supportOwnerId;
}
export function closed(room: SupportRoom) {
  return room.status === 'CLOSED' || ['COMPLETED', 'CANCELLED'].includes(room.order?.status ?? '');
}
export function activeSales(room: SupportRoom) {
  const call = room.supportCalls[0];
  return call?.joinedAt && !closed(room) && owner(room) === call.assignedToId
    ? call.assignedToId
    : null;
}
export const salesFilter: Prisma.UserWhereInput = {
  status: 'ACTIVE',
  userRoles: {
    some: { role: 'sales' },
    none: { role: { in: ['cn_sourcing', 'cn_sourcing_lead'] } },
  },
  OR: [
    { sourcingStaffProfile: null },
    {
      sourcingStaffProfile: {
        isActive: true,
        sourcingRole: { in: ['VN_INTAKE', 'VN_INTAKE_LEAD'] },
      },
    },
  ],
};

export async function activeCall(db: Prisma.TransactionClient, roomId: string, userId: string) {
  const room = await db.dealRoom.findUnique({ where: { id: roomId }, include: supportInclude });
  if (
    !room ||
    activeSales(room) !== userId ||
    !room.members.some((m) => m.role === 'sales' && m.userId === userId)
  )
    return null;
  const eligible = await db.user.findFirst({
    where: { id: userId, ...salesFilter },
    select: { id: true },
  });
  return eligible ? room.supportCalls[0].id : null;
}

export async function lockSupportRoom(tx: Prisma.TransactionClient, roomId: string) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM deal_rooms WHERE id = ${roomId} FOR UPDATE`;
  if (!rows.length) throw new NotFoundException();
}
