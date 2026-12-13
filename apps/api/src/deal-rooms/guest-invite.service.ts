import { createHash, randomBytes, randomInt } from 'node:crypto';

import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

const lifetime = 7 * 24 * 60 * 60 * 1000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const closed = (status?: string) => status === 'COMPLETED' || status === 'CANCELLED';
const audience = 'cvc-deal-guest';

@Injectable()
export class GuestInviteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {}
  private async coordinator(actor: AccessPayload, roomId: string) {
    const room = await this.prisma.dealRoom.findFirst({
      where: {
        id: roomId,
        members: { some: { userId: actor.sub, role: { in: ['admin', 'sales'] } } },
      },
      select: {
        status: true,
        sourcingRequestId: true,
        order: {
          select: {
            status: true,
            supplier: {
              select: {
                accounts: {
                  where: { status: 'ACTIVE', user: { status: 'ACTIVE' } },
                  select: { id: true },
                  take: 1,
                },
              },
            },
          },
        },
      },
    });
    if (!room?.order || !room.sourcingRequestId) throw new NotFoundException();
    return room;
  }

  async issue(actor: AccessPayload, roomId: string, withPin: boolean) {
    const room = await this.coordinator(actor, roomId);
    if (
      room.status === 'CLOSED' ||
      closed(room.order?.status) ||
      room.order?.supplier.accounts.length
    )
      throw new ConflictException('Room does not accept supplier guests');
    const selected = await this.prisma.sourcingOptionProposal.findFirst({
      where: { requestId: room.sourcingRequestId!, status: 'SELECTED' },
      select: { warehouseSupplierId: true, optionLabel: true },
    });
    if (!selected?.warehouseSupplierId) throw new ConflictException('No selected supplier');
    const token = randomBytes(32).toString('base64url');
    const pin = withPin ? randomInt(1_000_000).toString().padStart(6, '0') : null;
    const data = {
      tokenHash: digest(token),
      accessPinHash: pin ? await hash(pin) : null,
      warehouseSupplierId: selected.warehouseSupplierId,
      supplierDisplayName: selected.optionLabel,
      expiresAt: new Date(Date.now() + lifetime),
      createdByUserId: actor.sub,
    };
    await this.prisma.$transaction(async (tx) => {
      const prior = await tx.dealRoomGuestInvite.findUnique({ where: { dealRoomId: roomId } });
      if (prior) {
        if (prior.status === 'CLAIMED' && prior.expiresAt > new Date())
          throw new ConflictException('Revoke the current session first');
        const changed = await tx.dealRoomGuestInvite.updateMany({
          where: { id: prior.id, tokenHash: prior.tokenHash, status: prior.status },
          data: { ...data, status: 'ACTIVE', firstJoinedAt: null, lastSeenAt: null },
        });
        if (!changed.count) throw new ConflictException('Invite changed');
      } else await tx.dealRoomGuestInvite.create({ data: { ...data, dealRoomId: roomId } });
    });
    return { path: '/guest/deal/' + token, pin, expiresAt: data.expiresAt };
  }

  async revoke(actor: AccessPayload, roomId: string) {
    await this.coordinator(actor, roomId);
    await this.prisma.dealRoomGuestInvite.updateMany({
      where: { dealRoomId: roomId },
      data: { status: 'REVOKED' },
    });
    return { revoked: true };
  }

  async claim(token: string, name: string, pin?: string) {
    const invite = await this.prisma.dealRoomGuestInvite.findUnique({
      where: { tokenHash: digest(token) },
      include: { room: { include: { order: { select: { status: true } } } } },
    });
    if (
      !invite ||
      invite.status !== 'ACTIVE' ||
      invite.expiresAt <= new Date() ||
      invite.room.status === 'CLOSED' ||
      closed(invite.room.order?.status)
    )
      throw new ForbiddenException();
    if (invite.accessPinHash) {
      if ((await this.redis.incrementWithTtl('guest-pin:' + invite.tokenHash, 900)) > 8)
        throw new ForbiddenException();
      if (!pin || !(await verify(invite.accessPinHash, pin))) throw new ForbiddenException();
    }
    const now = new Date();
    const guestId = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.dealRoomGuestInvite.updateMany({
        where: {
          id: invite.id,
          tokenHash: invite.tokenHash,
          status: 'ACTIVE',
          expiresAt: { gt: now },
          room: {
            status: { not: 'CLOSED' },
            order: { status: { notIn: ['CANCELLED', 'COMPLETED'] } },
          },
        },
        data: { status: 'CLAIMED', firstJoinedAt: now, lastSeenAt: now },
      });
      if (!claimed.count) throw new ForbiddenException();
      const user = invite.guestUserId
        ? await tx.user.update({
            where: { id: invite.guestUserId },
            data: { profile: { update: { displayName: name } } },
          })
        : await tx.user.create({
            data: {
              email: 'guest-' + randomBytes(16).toString('hex') + '@guest.invalid',
              status: 'DISABLED',
              profile: { create: { displayName: name } },
            },
          });
      await tx.dealRoomMember.upsert({
        where: { roomId_userId: { roomId: invite.dealRoomId, userId: user.id } },
        create: { roomId: invite.dealRoomId, userId: user.id, role: 'supplier' },
        update: {},
      });
      await tx.dealRoomGuestInvite.update({
        where: { id: invite.id },
        data: { guestUserId: user.id },
      });
      return user.id;
    });
    const jwt = this.jwt.sign(
      { typ: 'DEAL_GUEST', scope: invite.dealRoomId, sub: guestId, jti: invite.tokenHash },
      {
        secret: this.config.getOrThrow<string>('jwt.accessSecret'),
        audience,
        expiresIn: Math.max(1, Math.floor((invite.expiresAt.getTime() - Date.now()) / 1000)),
      },
    );
    return { token: jwt, roomId: invite.dealRoomId };
  }

  async session(header: string | undefined, roomId: string, write: boolean) {
    const bearer = /^Bearer (\S+)$/.exec(header ?? '')?.[1];
    if (!bearer) throw new ForbiddenException();
    let payload: { typ: string; scope: string; sub: string; jti: string };
    try {
      payload = this.jwt.verify(bearer, {
        secret: this.config.getOrThrow<string>('jwt.accessSecret'),
        audience,
        algorithms: ['HS256'],
      });
    } catch {
      throw new ForbiddenException();
    }
    if (payload.typ !== 'DEAL_GUEST' || payload.scope !== roomId) throw new ForbiddenException();
    const invite = await this.prisma.dealRoomGuestInvite.findFirst({
      where: {
        dealRoomId: roomId,
        tokenHash: payload.jti,
        guestUserId: payload.sub,
        status: { in: ['CLAIMED', 'DEAL_CLOSED_READONLY'] },
        expiresAt: { gt: new Date() },
      },
      include: {
        room: {
          select: { status: true, order: { select: { id: true, status: true, currency: true } } },
        },
      },
    });
    if (!invite) throw new ForbiddenException();
    const readonly =
      invite.status === 'DEAL_CLOSED_READONLY' ||
      closed(invite.room.order?.status) ||
      invite.room.status === 'CLOSED';
    if (write && readonly) throw new ForbiddenException();
    const seen = await this.prisma.dealRoomGuestInvite.updateMany({
      where: {
        id: invite.id,
        tokenHash: payload.jti,
        status: { in: ['CLAIMED', 'DEAL_CLOSED_READONLY'] },
      },
      data: {
        lastSeenAt: new Date(),
        ...(closed(invite.room.order?.status) ? { status: 'DEAL_CLOSED_READONLY' as const } : {}),
      },
    });
    if (!seen.count) throw new ForbiddenException();
    return {
      actor: { sub: payload.sub, role: 'supplier', email: '', sid: invite.id },
      expiresAt: invite.expiresAt,
      orderId: invite.room.order?.id,
      currency: invite.room.order?.currency,
      readonly,
    };
  }
}
