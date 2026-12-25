import { randomUUID } from 'node:crypto';

import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CnSourcingService } from './cn-sourcing.service';
import { assertRfqFile, cnScope, contactFile, latest } from './rfq-file-review';
import { hasWarehouseEvidence } from './sourcing-data-access';
import { VnIntakeService } from './vn-intake.service';

export type Variant = 'original' | 'thumbnail';
type Context = { requestId: string; fileId: string; variant: Variant } & (
  | { side: 'CONTACT'; logId: string; attachmentId: string }
  | { side: 'CN'; taskId: string; attachmentId: string }
  | { side: 'VN' | 'OWNER'; attachmentId: string }
  | { side: 'BUYER'; proposalId: string }
  | { side: 'QUOTE'; quoteId: string }
);
type Ticket = {
  sid: string;
  user: string;
  role: string;
  expires: number;
  scope: Context;
  stamp: string;
};
const ttl = 300;
export async function attachment(db: Prisma.TransactionClient, requestId: string, id: string) {
  const row = await db.sourcingRequestAttachment.findFirst({
    where: {
      id,
      requestId,
      kind: { in: ['SPEC_DOCUMENT', 'MEDIA'] },
      request: { deletedAt: null },
    },
    include: { fileObject: true, request: { select: { buyerId: true } } },
  });
  if (!row) {
    const added = await contactFile(db, requestId, id);
    if (!added.addedAt) throw new NotFoundException();
    return { ...added, request: { buyerId: null } };
  }
  if (!row?.fileObject || row.request.buyerId !== row.fileObject.ownerId)
    throw new NotFoundException();
  return row;
}
@Injectable()
export class RfqAccessService {
  constructor(
    private db: PrismaService,
    private cache: RedisService,
    private files: FilesService,
    private vn: VnIntakeService,
    private cn: CnSourcingService,
  ) {}
  private async check(user: AccessPayload, s: Context) {
    const { requestId, fileId } = s;
    let stamp = '',
      kind = 'QUOTE';
    if (s.side === 'CONTACT') {
      await this.vn.authorizeTechnicalReview(user, requestId);
      const link = await contactFile(this.db, requestId, s.attachmentId);
      if (link.logId !== s.logId || link.fileObjectId !== fileId) throw new NotFoundException();
      kind = link.kind;
    } else if (s.side === 'BUYER' || s.side === 'QUOTE') {
      const buyer = s.side === 'BUYER';
      if (buyer && user.role !== 'buyer') throw new ForbiddenException();
      if (!buyer) await this.vn.authorizeTechnicalReview(user, requestId);
      const revision = await this.db.sourcingRevision.findFirst({
        where: {
          requestId,
          ...(buyer
            ? {
                kind: 'PUBLICATION',
                proposalId: s.proposalId,
                proposal: {
                  status: { in: ['PUBLISHED', 'SELECTED'] },
                  request: { buyerId: user.sub, deletedAt: null },
                  mediaFileIds: { array_contains: [fileId] },
                },
              }
            : {
                kind: 'CN_HANDOFF',
                quoteId: s.quoteId,
                quote: { quoteAttachmentFileIds: { array_contains: [fileId] } },
              }),
        },
        orderBy: { version: 'desc' },
      });
      if (!revision) throw new NotFoundException();
      const grant = await latest(this.db, {
        requestId,
        revisionId: revision.id,
        fileId,
        target: buyer ? 'BUYER' : 'VN',
      });
      if (
        grant?.decision !== (buyer ? 'SHARED' : 'INTERNAL') ||
        (buyer && (await hasWarehouseEvidence(this.db, [fileId])))
      )
        throw new NotFoundException();
      stamp = revision.id + ':' + grant.sequence;
    } else {
      if (s.side === 'CN') {
        if ((await this.cn.authorizeTechnicalTask(user, s.taskId)) !== requestId)
          throw new ForbiddenException();
      } else if (s.side === 'VN') await this.vn.authorizeTechnicalReview(user, requestId);
      const link = await attachment(this.db, requestId, s.attachmentId);
      if (
        link.fileObjectId !== fileId ||
        (s.side === 'OWNER' && (user.role !== 'buyer' || user.sub !== link.request.buyerId))
      )
        throw new NotFoundException();
      kind = link.kind;
      if (s.side === 'CN') {
        const rev = await cnScope(this.db, requestId, s.taskId);
        if (!rev) throw new ForbiddenException();
        const grant = await this.db.sourcingFileReview.findFirst({
          where: {
            requestId,
            revisionId: rev.id,
            fileId,
            target: 'CN',
            attachment: { purpose: link.id },
          },
          orderBy: { sequence: 'desc' },
        });
        if (grant?.decision !== 'SHARED') throw new ForbiddenException();
        stamp = rev.id + ':' + grant.sequence;
      }
    }
    const file = await this.db.fileObject.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException();
    assertRfqFile(file, kind);
    if (s.variant === 'thumbnail' && !file.thumbnailKey) throw new NotFoundException();
    const mime =
      s.variant === 'thumbnail' ? 'image/webp' : (file.detectedMime ?? file.declaredMime);
    return { stamp: stamp + ':' + file.updatedAt.toISOString(), file, mime };
  }
  async issue(user: AccessPayload, scope: Context) {
    const { stamp, mime } = await this.check(user, scope);
    const id = randomUUID();
    const ticket: Ticket = {
      user: user.sub,
      sid: user.sid,
      role: user.role,
      scope,
      stamp,
      expires: Date.now() + ttl * 1000,
    };
    await this.cache.setWithTtl('rfq-file:' + id, JSON.stringify(ticket), ttl * 1000);
    return { url: '/api/v1/staff/rfq-content/' + id, expiresIn: ttl, mime, variant: scope.variant };
  }
  async open(user: AccessPayload, id: string) {
    const raw = await this.cache.get('rfq-file:' + id);
    if (!raw) throw new NotFoundException();
    const ticket = JSON.parse(raw) as Ticket;
    if (
      ticket.user !== user.sub ||
      ticket.sid !== user.sid ||
      ticket.role !== user.role ||
      ticket.expires <= Date.now()
    )
      throw new ForbiddenException();
    const { file, stamp, mime } = await this.check(user, ticket.scope);
    if (stamp !== ticket.stamp) throw new ForbiddenException();
    return { mime, stream: await this.files.streamRfq(user, file, ticket.scope.variant) };
  }
}
