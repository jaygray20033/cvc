import { createHash, randomBytes, randomInt } from 'node:crypto';

import {
  BadRequestException,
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
import { isRepresentative, roomDisplayName } from './guest-name';

const lifetime = 7 * 24 * 60 * 60 * 1000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const closed = (status?: string) => status === 'COMPLETED' || status === 'CANCELLED';
const audience = 'cvc-deal-guest';
function denied(code: string): never {
  throw new ForbiddenException({ code, message: 'Không thể sử dụng lời mời này.' });
}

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
        sourcingRequest: {
          select: { assignedToId: true, intakeSheet: { select: { claimedByVnUserId: true } } },
        },
        order: {
          select: {
            status: true,
            supplierId: true,
            sourcingRequestId: true,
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
    const owner =
      room?.sourcingRequest?.intakeSheet?.claimedByVnUserId ?? room?.sourcingRequest?.assignedToId;
    if (
      (actor.role === 'sales' && owner && owner !== actor.sub) ||
      !room?.order ||
      !room.sourcingRequestId ||
      room.order.sourcingRequestId !== room.sourcingRequestId
    )
      throw new NotFoundException();
    return { ...room, order: room.order, sourcingRequestId: room.sourcingRequestId };
  }

  async issue(actor: AccessPayload, roomId: string, withPin: boolean) {
    const room = await this.coordinator(actor, roomId);
    if (
      room.status === 'CLOSED' ||
      closed(room.order.status) ||
      room.order.supplier.accounts.length
    )
      throw new ConflictException('Room does not accept supplier guests');
    const selected = await this.prisma.sourcingOptionProposal.findFirst({
      where: {
        requestId: room.sourcingRequestId,
        status: 'SELECTED',
        warehouseSupplier: { supplierId: room.order.supplierId },
      },
      select: { warehouseSupplier: { select: { id: true, legalNameZh: true } } },
    });
    if (!selected?.warehouseSupplier) throw new ConflictException('No selected supplier');
    const token = randomBytes(32).toString('base64url');
    const pin = withPin ? randomInt(1_000_000).toString().padStart(6, '0') : null;
    const data = {
      tokenHash: digest(token),
      accessPinHash: pin ? await hash(pin) : null,
      warehouseSupplierId: selected.warehouseSupplier.id,
      supplierDisplayName: Array.from(selected.warehouseSupplier.legalNameZh)
        .slice(0, 120)
        .join(''),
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
    return {
      path: '/guest/deal/' + token,
      pin,
      expiresAt: data.expiresAt,
      supplierName: data.supplierDisplayName,
    };
  }

  async revoke(actor: AccessPayload, roomId: string) {
    await this.coordinator(actor, roomId);
    await this.prisma.dealRoomGuestInvite.updateMany({
      where: { dealRoomId: roomId },
      data: { status: 'REVOKED' },
    });
    return { revoked: true };
  }

  private async available(token: string) {
    const invite = await this.prisma.dealRoomGuestInvite.findUnique({
      where: { tokenHash: digest(token) },
      include: { room: { include: { order: { select: { status: true } } } } },
    });
    if (!invite || invite.status === 'REVOKED') denied('GUEST_REVOKED');
    if (
      !invite.room.order ||
      invite.room.status === 'CLOSED' ||
      closed(invite.room.order.status) ||
      invite.status === 'DEAL_CLOSED_READONLY'
    )
      denied('GUEST_CLOSED');
    if (invite.expiresAt <= new Date()) denied('GUEST_EXPIRED');
    if (invite.status !== 'ACTIVE') denied('GUEST_USED');
    return invite;
  }

  async preview(token: string) {
    const invite = await this.available(token);
    return { requiresPin: Boolean(invite.accessPinHash), expiresAt: invite.expiresAt };
  }

  async claim(token: string, name: string, pin?: string) {
    const invite = await this.available(token);
    if (!isRepresentative(name))
      throw new BadRequestException({
        code: 'GUEST_NAME',
        message: 'Vui lòng nhập tên người đại diện.',
      });
    if (invite.accessPinHash) {
      if ((await this.redis.incrementWithTtl('guest-pin:' + invite.tokenHash, 900)) > 8)
        denied('GUEST_LIMIT');
      if (!pin || !(await verify(invite.accessPinHash, pin))) denied('GUEST_PIN');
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
            sourcingRequest: {
              optionProposals: {
                some: { status: 'SELECTED', warehouseSupplierId: invite.warehouseSupplierId },
              },
            },
          },
        },
        data: { status: 'CLAIMED', firstJoinedAt: now, lastSeenAt: now },
      });
      if (!claimed.count) denied('GUEST_USED');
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
    } catch (error) {
      denied(
        error instanceof Error && error.name === 'TokenExpiredError'
          ? 'GUEST_EXPIRED'
          : 'GUEST_REVOKED',
      );
    }
    if (payload.typ !== 'DEAL_GUEST' || payload.scope !== roomId) throw new ForbiddenException();
    const invite = await this.prisma.dealRoomGuestInvite.findFirst({
      where: {
        dealRoomId: roomId,
        tokenHash: payload.jti,
        guestUserId: payload.sub,
        status: { in: ['CLAIMED', 'DEAL_CLOSED_READONLY'] },
      },
      include: {
        guestUser: { select: { profile: { select: { displayName: true } } } },
        room: {
          select: { status: true, order: { select: { id: true, status: true, currency: true } } },
        },
      },
    });
    if (!invite) denied('GUEST_REVOKED');
    if (invite.expiresAt <= new Date()) denied('GUEST_EXPIRED');
    const readonly =
      invite.status === 'DEAL_CLOSED_READONLY' ||
      closed(invite.room.order?.status) ||
      invite.room.status === 'CLOSED';
    if (write && readonly) denied('GUEST_CLOSED');
    const seen = await this.prisma.dealRoomGuestInvite.updateMany({
      where: {
        id: invite.id,
        tokenHash: payload.jti,
        expiresAt: { gt: new Date() },
        status: { in: ['CLAIMED', 'DEAL_CLOSED_READONLY'] },
      },
      data: {
        lastSeenAt: new Date(),
        ...(closed(invite.room.order?.status) ? { status: 'DEAL_CLOSED_READONLY' as const } : {}),
      },
    });
    if (!seen.count) denied('GUEST_REVOKED');
    return {
      actor: { sub: payload.sub, role: 'supplier', email: '', sid: invite.id },
      guestName:
        invite.guestUser &&
        roomDisplayName({ profile: invite.guestUser.profile, guestRoomIdentity: invite }),
      expiresAt: invite.expiresAt,
      orderId: invite.room.order?.id,
      currency: invite.room.order?.currency,
      readonly,
    };
  }
}
