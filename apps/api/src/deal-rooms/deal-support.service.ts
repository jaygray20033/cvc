import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { DealSupportCall, Notification, Prisma } from '@prisma/client';
import { z } from 'zod';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  activeSales,
  closed,
  lockSupportRoom,
  owner,
  salesFilter,
  supportInclude,
  type SupportRoom,
} from './support-policy';

export const requestSupportSchema = z.object({ requestKey: z.string().uuid() }).strict();
const SUPPORT_WAIT_MS = 15 * 60_000;
export const assignSupportSchema = z.object({ assigneeId: z.string().cuid() }).strict();
const managers: Prisma.UserWhereInput = {
  status: 'ACTIVE',
  AND: [
    { userRoles: { some: { role: 'admin' } } },
    { userRoles: { some: { role: { in: ['admin_super', 'admin_ops'] } } } },
  ],
};
type Action =
  | { kind: 'request'; requestKey: string }
  | { kind: 'join' | 'leave'; callId: string }
  | { kind: 'assign'; callId: string; assigneeId: string }
  | { kind: 'sweep' };
type Db = Prisma.TransactionClient;

@Injectable()
export class DealSupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  private async manager(db: Db, actor: AccessPayload) {
    return (
      actor.role === 'admin' &&
      !!(await db.user.findFirst({ where: { ...managers, id: actor.sub }, select: { id: true } }))
    );
  }
  async state(actor: AccessPayload, roomId: string) {
    const room = await this.prisma.dealRoom.findUnique({
      where: { id: roomId },
      include: supportInclude,
    });
    if (!room) throw new NotFoundException();
    const member = room.members.find((m) => m.userId === actor.sub);
    const manager = await this.manager(this.prisma, actor);
    const sales =
      actor.role === 'sales' &&
      owner(room) === actor.sub &&
      !!(await this.prisma.user.findFirst({
        where: { ...salesFilter, id: actor.sub },
        select: { id: true },
      }));
    const supplier = actor.role === 'supplier' && member?.role === 'supplier';
    if (
      !manager &&
      !sales &&
      !supplier &&
      !(member?.role === 'buyer' && actor.role === 'buyer') &&
      !(actor.role === 'sales' && member?.role === 'sales' && !owner(room))
    )
      throw new NotFoundException();
    const call = room.supportCalls[0];
    const state = closed(room)
      ? 'closed'
      : activeSales(room)
        ? 'active'
        : call
          ? 'waiting'
          : 'idle';
    const canAssign = manager && state === 'waiting';
    const choices = canAssign
      ? await this.prisma.user.findMany({
          where: salesFilter,
          select: { id: true, email: true, profile: { select: { displayName: true } } },
          orderBy: { email: 'asc' },
        })
      : [];
    return {
      state,
      callId: call?.id,
      canRequest: supplier && state === 'idle',
      canJoin: sales && state === 'waiting' && call?.assignedToId === actor.sub,
      canLeave: sales && state === 'active',
      canAssign,
      assigneeId: canAssign ? call?.assignedToId : undefined,
      choices: choices.map((u) => ({ id: u.id, label: u.profile?.displayName || u.email })),
      orderNo: room.order?.orderNo,
      product: room.sourcingRequest?.title ?? room.title,
    };
  }

  async change(actor: AccessPayload, roomId: string, action: Exclude<Action, { kind: 'sweep' }>) {
    await this.transition(roomId, action, actor);
    return this.state(actor, roomId);
  }

  private async transition(roomId: string, action: Action, actor?: AccessPayload) {
    const notifications: Notification[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      await lockSupportRoom(tx, roomId);
      const room = await tx.dealRoom.findUniqueOrThrow({
        where: { id: roomId },
        include: supportInclude,
      });
      const previous = room.supportCalls[0];
      const current = owner(room);
      // Do not disclose a closed room to an unrelated account.
      if (
        action.kind === 'request' &&
        (actor?.role !== 'supplier' ||
          !room.members.some((m) => m.userId === actor.sub && m.role === 'supplier'))
      )
        throw new NotFoundException();
      if (action.kind === 'assign' && (!actor || !(await this.manager(tx, actor))))
        throw new NotFoundException();
      if (
        (action.kind === 'join' || action.kind === 'leave') &&
        (!actor ||
          actor.role !== 'sales' ||
          actor.sub !== current ||
          actor.sub !== previous?.assignedToId)
      )
        throw new NotFoundException();
      const now = new Date();
      const event = (action: string, assignedToId: string | null) => ({
        action,
        actorId: actor?.sub ?? null,
        assignedToId,
      });
      if (closed(room)) {
        if (action.kind !== 'sweep') throw new ConflictException('Deal Room đã đóng.');
        if (!previous) return;
        return tx.dealSupportCall.update({
          where: { id: previous.id },
          data: {
            endedAt: now,
            openRoomId: null,
            events: { create: event('closed', previous.assignedToId) },
          },
        });
      }
      if (action.kind === 'request') {
        if (!actor) throw new NotFoundException();
        if (
          previous ||
          (await tx.dealSupportCall.findUnique({
            where: { roomId_requestKey: { roomId, requestKey: action.requestKey } },
          }))
        )
          return;
        const sales =
          current &&
          (await tx.user.findFirst({
            where: { id: current, ...salesFilter },
            select: { id: true },
          }));
        const assignedToId = sales ? sales.id : null;
        const call = await tx.dealSupportCall.create({
          data: {
            roomId,
            openRoomId: roomId,
            requestedBy: actor.sub,
            requestKey: action.requestKey,
            assignedToId,
            escalatedAt: sales ? null : now,
            events: { create: event('requested', assignedToId) },
          },
        });
        notifications.push(...(await this.notify(tx, room, call, assignedToId)));
        return call;
      }
      if (action.kind === 'sweep') {
        if (
          !previous ||
          previous.joinedAt ||
          previous.escalatedAt ||
          previous.assignedAt.getTime() > Date.now() - SUPPORT_WAIT_MS
        )
          return;
        const call = await tx.dealSupportCall.update({
          where: { id: previous.id },
          data: { escalatedAt: now, events: { create: event('escalated', previous.assignedToId) } },
        });
        notifications.push(...(await this.notify(tx, room, call, null)));
        return call;
      }
      if (!actor || !previous || previous.id !== action.callId) throw new NotFoundException();
      if (action.kind === 'assign') {
        if (previous.joinedAt) throw new ConflictException('Sales đang hỗ trợ.');
        const id = action.assigneeId;
        if (id === previous.assignedToId && current === id) return;
        if (
          !(await tx.user.findFirst({ where: { id, ...salesFilter }, select: { id: true } })) ||
          room.members.some((m) => m.userId === id && m.role !== 'sales')
        )
          throw new NotFoundException();
        if (room.sourcingRequest) {
          const rfq = room.sourcingRequest;
          await tx.sourcingRequest.update({
            where: { id: rfq.id, assignedToId: rfq.assignedToId, deletedAt: null },
            data: { assignedToId: id },
          });
          if (rfq.intakeSheet)
            await tx.sourcingIntakeSheet.update({
              where: { requestId: rfq.id, claimedByVnUserId: rfq.intakeSheet.claimedByVnUserId },
              data: { claimedByVnUserId: id, claimedAt: now },
            });
        } else await tx.dealRoom.update({ where: { id: roomId }, data: { supportOwnerId: id } });
        await this.ensureCoordinator(tx, roomId, id);
        const call = await tx.dealSupportCall.update({
          where: { id: previous.id },
          data: {
            assignedToId: id,
            assignedAt: now,
            escalatedAt: null,
            events: { create: event('assigned', id) },
          },
        });
        notifications.push(...(await this.notify(tx, room, call, id)));
        return call;
      }
      if (
        !(await tx.user.findFirst({
          where: { id: actor.sub, ...salesFilter },
          select: { id: true },
        }))
      )
        throw new NotFoundException();
      if (action.kind === 'join') {
        if (previous.joinedAt) return;
        await this.ensureCoordinator(tx, roomId, actor.sub);
        return tx.dealSupportCall.update({
          where: { id: previous.id },
          data: { joinedAt: now, events: { create: event('joined', actor.sub) } },
        });
      }
      if (!previous.joinedAt) throw new ConflictException('Chưa nhận hỗ trợ.');
      return tx.dealSupportCall.update({
        where: { id: previous.id },
        data: { endedAt: now, openRoomId: null, events: { create: event('left', actor.sub) } },
      });
    });
    if (!result) return;
    for (const row of notifications)
      this.realtime.toUser(row.userId, 'notification.new', { ...row, isMandatory: true });
    this.realtime.toDealRoom(roomId, 'support.changed', { roomId });
    if (result.assignedToId)
      this.realtime.toUser(result.assignedToId, 'support.changed', { roomId });
    if (result.endedAt) this.realtime.endSupport(result.id);
  }

  private async ensureCoordinator(tx: Db, roomId: string, userId: string) {
    const seat = await tx.dealRoomMember.upsert({
      where: { roomId_userId: { roomId, userId } },
      create: { roomId, userId, role: 'sales' },
      update: {},
    });
    if (seat.role !== 'sales') throw new ConflictException('Vai trò không hợp lệ.');
  }

  private async notify(tx: Db, room: SupportRoom, call: DealSupportCall, userId: string | null) {
    const recipients = userId
      ? [{ id: userId }]
      : await tx.user.findMany({ where: managers, select: { id: true } });
    const orderNo = room.order?.orderNo ?? room.id;
    const product = room.sourcingRequest?.title ?? room.title ?? '';
    return Promise.all(
      recipients.map((u) =>
        tx.notification.create({
          data: {
            userId: u.id,
            event: userId ? 'deal.support_requested' : 'deal.support_unassigned',
            title: userId ? 'Nhà cung cấp cần CVC hỗ trợ' : 'Cần phân công Sales hỗ trợ Deal Room',
            body: (orderNo + ' · ' + product).slice(0, 500),
            data: { roomId: room.id, callId: call.id, orderNo, product },
          },
        }),
      ),
    );
  }

  async sweep() {
    const calls = await this.prisma.dealSupportCall.findMany({
      where: {
        endedAt: null,
        OR: [
          {
            joinedAt: null,
            escalatedAt: null,
            assignedAt: { lte: new Date(Date.now() - SUPPORT_WAIT_MS) },
          },
          { room: { status: 'CLOSED' } },
          { room: { order: { status: { in: ['CANCELLED', 'COMPLETED'] } } } },
        ],
      },
      select: { roomId: true },
      take: 100,
      orderBy: { assignedAt: 'asc' },
    });
    for (const call of calls) await this.transition(call.roomId, { kind: 'sweep' });
    return { processed: calls.length };
  }
}
