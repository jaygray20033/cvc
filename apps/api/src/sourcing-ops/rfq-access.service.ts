import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';

import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { buyerBoard } from './buyer-board';
import { buyerMaterial } from './buyer-materials';
import { CnSourcingService } from './cn-sourcing.service';
import { assertRfqFile, attachment, cnScope, contactFile, latest } from './rfq-file-review';
import { hasWarehouseEvidence } from './sourcing-data-access';
import { VnIntakeService } from './vn-intake.service';
import { warehouseRights } from './warehouse-access';

export type Variant = 'original' | 'thumbnail';
type Context = { requestId: string; fileId: string; variant: Variant; inspect?: string } & (
  | { side: 'CONTACT'; logId: string; attachmentId: string }
  | { side: 'CN'; taskId: string; attachmentId: string }
  | { side: 'VN' | 'OWNER'; attachmentId: string }
  | { side: 'BUYER'; proposalId: string }
  | { side: 'MATERIAL'; quoteId: string }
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
export { attachment } from './rfq-file-review';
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
    let approvedAt: Date | undefined;
    if (s.side === 'MATERIAL') {
      await this.vn.authorizeTechnicalReview(user, requestId);
      if (!(await warehouseRights(this.db, user)).costs) throw new ForbiddenException();
      kind = 'BUYER';
      stamp = (await buyerMaterial(this.db, requestId, s.quoteId, fileId)).stamp;
    } else if (s.side === 'CONTACT') {
      await this.vn.authorizeTechnicalReview(user, requestId);
      const link = await contactFile(this.db, requestId, s.attachmentId);
      if (link.logId !== s.logId || link.fileObjectId !== fileId) throw new NotFoundException();
      kind = link.kind;
    } else if (s.side === 'BUYER' || s.side === 'QUOTE') {
      const buyer = s.side === 'BUYER';
      if (buyer) kind = 'BUYER';
      if (buyer && user.role !== 'buyer') throw new ForbiddenException();
      if (!buyer) await this.vn.authorizeTechnicalReview(user, requestId);
      const board = buyer ? await buyerBoard(this.db, user.sub, requestId) : null;
      const revision = await this.db.sourcingRevision.findFirst({
        where: {
          requestId,
          ...(buyer
            ? {
                kind: 'PUBLICATION',
                proposalId: s.proposalId,
                id: { in: board?.ids ?? [] },
                proposal: {
                  status: { in: ['PUBLISHED', 'SELECTED'] },
                  publishedAt: { not: null },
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
      if (buyer) approvedAt = grant.decidedAt;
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
    if (!file || (approvedAt && file.updatedAt > approvedAt)) throw new NotFoundException();
    assertRfqFile(file, kind);
    if (s.variant === 'thumbnail' && !file.thumbnailKey) throw new NotFoundException();
    const mime =
      s.variant === 'thumbnail' ? 'image/webp' : (file.detectedMime ?? file.declaredMime);
    return { stamp: stamp + ':' + file.updatedAt.toISOString(), file, mime };
  }
  private async sequence(db: Prisma.TransactionClient, scope: Context) {
    const { requestId, fileId, inspect } = scope;
    const rev = await cnScope(db, requestId, inspect === 'original' ? undefined : inspect);
    return rev
      ? ((await latest(db, { requestId, fileId, revisionId: rev.id, target: 'CN' }))?.sequence ?? 0)
      : 0;
  }

  async requireInspection(
    db: Prisma.TransactionClient,
    user: AccessPayload,
    proof: string | undefined,
    requestId: string,
    attachmentId: string,
    fileId: string,
    taskId: string | undefined,
    updatedAt: Date,
  ) {
    const raw = proof && (await this.cache.get('rfq-read:' + proof));
    if (!raw) throw new ForbiddenException('Mở lại tệp gốc trước khi duyệt.');
    const ticket = JSON.parse(raw) as Ticket & { sequence: number };
    const s = ticket.scope;
    if (
      ticket.user !== user.sub ||
      ticket.sid !== user.sid ||
      ticket.role !== user.role ||
      ticket.expires <= Date.now() ||
      s.side !== 'VN' ||
      s.variant !== 'original' ||
      s.requestId !== requestId ||
      s.attachmentId !== attachmentId ||
      s.fileId !== fileId ||
      s.inspect !== (taskId ?? 'original') ||
      ticket.stamp !== ':' + updatedAt.toISOString() ||
      ticket.sequence !== (await this.sequence(db, s))
    )
      throw new ForbiddenException('Tệp hoặc quyền đã thay đổi. Mở lại tệp trước khi duyệt.');
  }
  async requireMaterialInspection(
    user: AccessPayload,
    proof: string | undefined,
    requestId: string,
    quoteId: string,
    fileId: string,
    material: Awaited<ReturnType<typeof buyerMaterial>>,
  ) {
    const raw = proof && (await this.cache.get('rfq-read:' + proof));
    if (!raw) throw new ForbiddenException('Mở lại bản gốc trước khi chia sẻ.');
    const ticket = JSON.parse(raw) as Ticket;
    const s = ticket.scope;
    if (
      ticket.user !== user.sub ||
      ticket.sid !== user.sid ||
      ticket.role !== user.role ||
      ticket.expires <= Date.now() ||
      s.side !== 'MATERIAL' ||
      s.requestId !== requestId ||
      s.quoteId !== quoteId ||
      s.fileId !== fileId ||
      s.variant !== 'original' ||
      ticket.stamp !== material.stamp + ':' + material.updatedAt.toISOString()
    )
      throw new ForbiddenException();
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
    const scope = ticket.scope;
    const inspecting =
      (scope.side === 'VN' || scope.side === 'MATERIAL') &&
      scope.variant === 'original' &&
      !!scope.inspect;
    const sequence = inspecting && scope.side === 'VN' ? await this.sequence(this.db, scope) : 0;
    const stream = await this.files.streamRfq(user, file, scope.variant);
    if (!inspecting) return { mime, stream };
    const cache = this.cache;
    // Only a complete transfer of the explicitly requested original qualifies.
    async function* inspected() {
      let bytes = 0;
      for await (const chunk of stream) {
        bytes += Buffer.byteLength(chunk);
        yield chunk;
      }
      const remaining = ticket.expires - Date.now();
      if (bytes === file.sizeBytes && remaining > 0)
        await cache.setWithTtl(
          'rfq-read:' + id,
          JSON.stringify({ ...ticket, sequence }),
          remaining,
        );
    }
    return { mime, stream: Readable.from(inspected()) };
  }
}
