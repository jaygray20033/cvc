import { createHash } from 'node:crypto';

import { hasSupplementDetail, Role, SUPPLEMENT_GROUPS } from '@cvc/shared';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { chatProvider, safeChatText } from '../deal-rooms/translation.provider';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { ActiveSourcingGuard } from './active-sourcing.guard';
import { type RevisionAction, revisionAction, updateHandoff } from './cn-revision';
import { correction, publicHandoff, sendCorrection } from './issue-correction';
import { attachment } from './rfq-access.service';
import { assertRfqFile, cnScope } from './rfq-file-review';
import { assertPiiFreeNotesForCn } from './sourcing-data-access';
import { SourcingDataSeparationService } from './sourcing-data-separation.service';
import { mapWriteConflict } from './sourcing-write';
import { VnIntakeService } from './vn-intake.service';
import { warehouseRights } from './warehouse-access';

const send = z
  .object({
    replyToId: z.string().min(1).max(40).optional(),
    group: z.enum(SUPPLEMENT_GROUPS).optional(),
    clientKey: z.string().uuid(),
    body: z.string().trim().min(1).max(2000),
    attachments: z.array(z.string().min(1).max(191)).max(10),
  })
  .strict()
  .refine((input) => !input.replyToId || (!input.group && hasSupplementDetail(input.body)))
  .refine((input) => !input.group || hasSupplementDetail(input.body), {
    path: ['body'],
    message: 'Cần mô tả cụ thể nội dung bổ sung.',
  });
type Db = Prisma.TransactionClient;

async function allowedFiles(db: Db, requestId: string, taskId: string) {
  const revision = await cnScope(db, requestId, taskId);
  if (!revision) return [];
  const files = await db.sourcingRevisionFile.findMany({
    where: { requestId, revisionId: revision.id },
    include: { grants: { where: { target: 'CN' }, orderBy: { sequence: 'desc' }, take: 1 } },
  });
  const result = [];
  for (const row of files) {
    if (row.grants[0]?.decision !== 'SHARED') continue;
    try {
      const link = await attachment(db, requestId, row.purpose);
      if (!link.fileObject || link.fileObjectId !== row.fileId) continue;
      assertRfqFile(link.fileObject, link.kind);
      result.push({ id: row.purpose, kind: link.kind, fileId: row.fileId });
    } catch (e) {
      if (!(e instanceof ForbiddenException || e instanceof NotFoundException)) throw e;
    }
  }
  return result;
}

@UseGuards(ActiveSourcingGuard)
@Controller('staff/sourcing-thread/:taskId')
@Roles(Role.Sales)
export class ThreadController {
  private readonly translator;
  constructor(
    private db: PrismaService,
    private staff: SourcingDataSeparationService,
    private vn: VnIntakeService,
    private notifications: NotificationsService,
    config: ConfigService,
    redis: RedisService,
  ) {
    this.translator = chatProvider(config, redis);
  }

  private async access(db: Db, user: AccessPayload, taskId: string) {
    const ctx = await this.staff.resolveStaffContext(user);
    const task = await db.cnSourcingTask.findFirst({
      where: { id: taskId, request: { deletedAt: null } },
      select: {
        completedAt: true,
        teamCode: true,
        requestId: true,
        acceptedByCnUserId: true,
        intakeSheet: { select: { claimedByVnUserId: true } },
        request: {
          select: {
            assignedToId: true,
            status: true,
            requestNo: true,
            companyName: true,
            contactPhone: true,
            contactFullName: true,
            contactZalo: true,
            contactEmail: true,
          },
        },
      },
    });
    if (!task) throw new NotFoundException();
    const { requestId, request, teamCode, acceptedByCnUserId: cn } = task;
    const owner = task.intakeSheet.claimedByVnUserId;
    const side: 'VN' | 'CN' =
      ctx.isCnSide && (!ctx.isVnSide || ctx.sourcingRole?.startsWith('CN_')) ? 'CN' : 'VN';
    if (
      user.role !== 'sales' ||
      (side === 'VN'
        ? !ctx.isVnSide ||
          (!ctx.isVnLead && (owner !== user.sub || request.assignedToId !== user.sub))
        : !ctx.isCnLead && (cn !== user.sub || !ctx.cnTeamCodes.some((t) => t === teamCode)))
    )
      throw new ForbiddenException();
    const recipient = side === 'VN' ? cn : owner === request.assignedToId ? owner : null;
    const scope = { requestId, threadTask: taskId, internal: true, channel: null };
    return {
      requestId,
      request,
      teamCode,
      side,
      scope,
      recipient,
      canRequest: side === 'CN' && !!cn && !task.completedAt,
      canSend: !!recipient && ['OPEN', 'QUOTED'].includes(request.status),
    };
  }
  @Get()
  async list(@CurrentUser() user: AccessPayload, @Param('taskId') taskId: string) {
    const { scope, requestId, side, canSend, canRequest } = await this.access(
      this.db,
      user,
      taskId,
    );
    const files = await allowedFiles(this.db, requestId, taskId);
    const rows = await this.db.sourcingMessage.findMany({
      where: scope,
      select: {
        id: true,
        speaker: true,
        threadName: true,
        threadTeam: true,
        body: true,
        occurredAt: true,
        seenAt: true,
        replyToId: true,
        question: {
          select: { optionId: true, id: true, field: true, replyId: true, correctedInId: true },
        },
        files: { select: { fileId: true } },
      },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    const revision = await this.db.sourcingRevision.findFirst({
      where: { requestId, taskId, kind: 'VN_DISPATCH', approvedAt: { not: null } },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    return {
      baseRevision: revision?.id,
      side,
      canSend,
      canRequest: canSend && canRequest,
      files: files.map((f) => ({ id: f.id, kind: f.kind })),
      messages: rows.map(({ files: links, question, ...row }) => ({
        issue:
          question && !question.optionId
            ? {
                code: question.id,
                group: question.field,
                replied: !!question.replyId,
                corrected: !!question.correctedInId,
              }
            : null,
        ...row,
        attachments: links.map((l) => files.find((f) => f.fileId === l.fileId)?.id ?? null),
      })),
    };
  }

  @Post()
  async post(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(send)) input: z.infer<typeof send>,
  ) {
    const id = createHash('sha256')
      .update(JSON.stringify([user.sub, taskId, input.clientKey]))
      .digest('hex')
      .slice(0, 40);
    const deliver = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM cn_sourcing_tasks WHERE id=${taskId} FOR UPDATE`;
      const { scope, side, recipient, request, requestId, canSend, canRequest, teamCode } =
        await this.access(tx, user, taskId);
      if (!canSend || !recipient) throw new ForbiddenException();
      this.vn.assertNoExactCustomerPiiLeakedToCnFields([input.body], request);
      assertPiiFreeNotesForCn(input.body);
      const allowed = await allowedFiles(tx, requestId, taskId);
      const files = allowed.filter((f) => input.attachments.includes(f.id));
      if (files.length !== input.attachments.length) throw new ForbiddenException();
      const existing = await tx.sourcingMessage.findFirst({
        where: { ...scope, id },
        include: { files: true, question: { select: { field: true } } },
      });
      if (existing) {
        if (
          existing.replyToId !== (input.replyToId ?? null) ||
          existing.question?.field !== input.group ||
          existing.body !== input.body ||
          files.length !== existing.files.length ||
          files.some((f) => !existing.files.some((l) => l.fileId === f.fileId))
        )
          throw new ConflictException();
        return;
      }
      if (input.replyToId) {
        if (side !== 'VN') throw new ForbiddenException();
        const issue = await tx.sourcingIssue.findFirst({
          where: {
            requestId,
            questionId: input.replyToId,
            optionId: null,
            question: { ...scope, speaker: 'CN' },
          },
        });
        if (!issue) throw new ForbiddenException();
        if (issue.replyId) throw new ConflictException();
      }
      if (input.group && !canRequest) throw new ForbiddenException();
      const sender = await tx.user.findUniqueOrThrow({
        where: { id: user.sub },
        select: { profile: { select: { displayName: true } } },
      });
      await tx.sourcingLifecycle.upsert({
        where: { requestId },
        create: { requestId },
        update: {},
      });
      await tx.sourcingMessage.create({
        data: {
          ...scope,
          id,
          recordedById: user.sub,
          speaker: side,
          replyToId: input.replyToId,
          threadName: sender.profile?.displayName?.slice(0, 120) || user.sub,
          threadTeam: side === 'VN' ? 'VN' : teamCode,
          body: input.body,
          occurredAt: new Date(),
        },
      });
      if (input.replyToId)
        await tx.sourcingIssue.update({
          where: {
            requestId_questionId: { requestId, questionId: input.replyToId },
            replyId: null,
          },
          data: { replyId: id },
        });
      if (input.group) {
        // Per-request numbering under the same lock as batch publication.
        await tx.$queryRaw`SELECT requestId FROM sourcing_lifecycles WHERE requestId=${requestId} FOR UPDATE`;
        const last = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM sourcing_issues WHERE requestId=${requestId} AND id REGEXP '^REQ-[0-9]+$' ORDER BY LENGTH(id) DESC,id DESC LIMIT 1 FOR UPDATE`;
        const number = last.length ? Number(last[0].id.slice(4)) + 1 : 1;
        await tx.sourcingIssue.create({
          data: {
            requestId,
            id: 'REQ-' + String(number).padStart(2, '0'),
            field: input.group,
            questionId: id,
          },
        });
      }
      for (const f of files)
        await tx.sourcingMessageFile.create({
          data: { messageId: id, requestId, fileId: f.fileId },
        });
      return this.notifications.stage(
        tx,
        side === 'VN' ? 'sourcing.thread_cn' : 'sourcing.thread_vn',
        recipient,
        { requestId, requestNo: request.requestNo, taskId, messageId: id, teamCode },
      );
    });
    await deliver?.();
    return { id };
  }

  @Post('handoff')
  @ApiOperation({
    summary:
      'Yêu cầu hoặc xác nhận bản sửa của NCC theo revisionId, kèm các dòng additional nếu có',
  })
  async handoff(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(revisionAction)) input: RevisionAction,
  ) {
    const deliver = await this.db
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM cn_sourcing_tasks WHERE id=${taskId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE id=(SELECT intakeSheetId FROM cn_sourcing_tasks WHERE id=${taskId}) FOR UPDATE`;
        const { requestId, request, teamCode, recipient, canSend, side } = await this.access(
          tx,
          user,
          taskId,
        );
        const rights = await warehouseRights(tx, user);
        if (
          !rights.contacts ||
          !rights.costs ||
          !recipient ||
          !canSend ||
          side !== (input.action === 'request' ? 'VN' : 'CN')
        )
          throw new ForbiddenException();
        const task = await tx.cnSourcingTask.findUniqueOrThrow({
          where: { id: taskId },
          select: {
            acceptedByCnUserId: true,
            intakeSheet: { select: { claimedByVnUserId: true, status: true } },
          },
        });
        if (
          task.intakeSheet.claimedByVnUserId !== request.assignedToId ||
          !['CN_QUOTED', 'PROPOSALS_PUBLISHED'].includes(task.intakeSheet.status) ||
          (side === 'CN' ? task.acceptedByCnUserId : request.assignedToId) !== user.sub
        )
          throw new ForbiddenException();
        this.vn.assertNoExactCustomerPiiLeakedToCnFields([input.reason], request);
        assertPiiFreeNotesForCn(input.reason);
        const target = await updateHandoff(tx, requestId, taskId, user.sub, teamCode, input);
        return this.notifications.stage(
          tx,
          side === 'VN' ? 'sourcing.thread_cn' : 'sourcing.thread_vn',
          recipient,
          { requestId, requestNo: request.requestNo, taskId, ...target, teamCode },
        );
      })
      .catch(mapWriteConflict);
    await deliver?.();
    return { ok: true };
  }
  @Get('history')
  async history(@CurrentUser() user: AccessPayload, @Param('taskId') taskId: string) {
    const { requestId } = await this.access(this.db, user, taskId);
    const revisions = await this.db.sourcingRevision.findMany({
      where: { requestId, taskId, kind: 'VN_DISPATCH', approvedAt: { not: null } },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, approvedAt: true, fields: true },
    });
    const files = await allowedFiles(this.db, requestId, taskId);
    const allowed = new Set(files.map((f) => f.id));
    return {
      revisions: revisions.map(({ fields, ...revision }) => ({
        ...revision,
        ...publicHandoff(fields, allowed),
      })),
    };
  }
  @Post(':id/correction')
  async correct(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(correction)) input: z.infer<typeof correction>,
  ) {
    const deliver = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM cn_sourcing_tasks WHERE id=${taskId} FOR UPDATE`;
      await tx.$queryRaw`SELECT s.id FROM sourcing_intake_sheets s JOIN cn_sourcing_tasks t ON s.id=t.intakeSheetId WHERE t.id=${taskId} FOR UPDATE`;
      const { side, canSend, requestId, request, teamCode, recipient } = await this.access(
        tx,
        user,
        taskId,
      );
      if (side !== 'VN' || !canSend || !recipient) throw new ForbiddenException();
      await this.vn.authorizeTechnicalReview(user, requestId, tx);
      const revisionId = await sendCorrection(tx, requestId, taskId, user.sub, id, input);
      if (revisionId)
        return this.notifications.stage(tx, 'sourcing.thread_cn', recipient, {
          requestId,
          taskId,
          requestNo: request.requestNo,
          messageId: id,
          teamCode,
          revisionId,
        });
    });
    await deliver?.();
    return { id };
  }
  @Post(':id/seen')
  async seen(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Param('id') id: string,
  ) {
    const { scope, side } = await this.access(this.db, user, taskId);
    return this.db.sourcingMessage.updateMany({
      where: { ...scope, id, speaker: side === 'VN' ? 'CN' : 'VN', seenAt: null },
      data: { seenAt: new Date() },
    });
  }
  @Post(':id/translate')
  async translate(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Param('id') id: string,
  ) {
    const { scope, request } = await this.access(this.db, user, taskId);
    const msg = await this.db.sourcingMessage.findFirst({
      where: { ...scope, id },
      select: { speaker: true, body: true },
    });
    if (!msg) throw new NotFoundException();
    const text = msg.body.normalize('NFKC').replace(/[\p{Cf}\u034f]/gu, '');
    this.vn.assertNoExactCustomerPiiLeakedToCnFields([text], request);
    assertPiiFreeNotesForCn(text);
    if (!safeChatText(text)) throw new ForbiddenException();
    const cn = msg.speaker === 'CN';
    try {
      const translation = await this.translator.translate({
        text,
        sourceLang: cn ? 'zh' : 'vi',
        targetLang: cn ? 'vi' : 'zh',
      });
      if (!translation.trim() || !safeChatText(translation)) throw new Error();
      return { translation };
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}
