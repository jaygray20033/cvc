import { normalizeIntakeChecklist } from '@cvc/shared';
import { Role } from '@cvc/shared';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { ActiveSourcingGuard } from './active-sourcing.guard';
import { buyerMaterial, materialDecision } from './buyer-materials';
import { CnSourcingService } from './cn-sourcing.service';
import { attachment, RfqAccessService, type Variant } from './rfq-access.service';
import { assertRfqFile, contactFile, decide, reviewRevision } from './rfq-file-review';
import { editVersion } from './sourcing-write';
import { VnIntakeService } from './vn-intake.service';
import { warehouseRights } from './warehouse-access';

export const variantPipe = new ZodValidationPipe(
  z.enum(['original', 'thumbnail']).default('original'),
);
const confirmation = z
  .object({
    confirmed: z.literal(true),
    fileObjectId: z.string().cuid(),
    taskId: z.string().cuid().nullable().optional(),
    proof: z.string().uuid().optional(),
    decision: z.enum(['SHARED', 'INTERNAL', 'REVOKED']).default('SHARED'),
  })
  .strict();
const revoke = z
  .object({ confirmed: z.literal(true), target: z.enum(['CN', 'VN', 'BUYER']) })
  .strict();

@ApiTags('staff-rfq-files')
@UseGuards(ActiveSourcingGuard)
@Controller('staff')
@Roles(Role.Admin, Role.Sales)
export class RfqFilesController {
  constructor(
    private db: PrismaService,
    private access: RfqAccessService,
    private vn: VnIntakeService,
    private cn: CnSourcingService,
  ) {}
  @Get('vn-intake/:requestId/quotes/:quoteId/materials/:fileId/download')
  material(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('quoteId') quoteId: string,
    @Param('fileId') fileId: string,
    @Query('variant', variantPipe) variant: Variant,
    @Query('inspect', new ZodValidationPipe(z.literal('original').optional())) inspect?: string,
  ) {
    return this.access.issue(user, {
      side: 'MATERIAL',
      requestId,
      quoteId,
      fileId,
      variant,
      inspect,
    });
  }
  @Post('vn-intake/:requestId/quotes/:quoteId/materials/:fileId/review')
  @HttpCode(200)
  reviewMaterial(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('quoteId') quoteId: string,
    @Param('fileId') fileId: string,
    @Body(new ZodValidationPipe(materialDecision)) input: z.infer<typeof materialDecision>,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${requestId} FOR UPDATE`;
      await this.vn.authorizeTechnicalReview(user, requestId, tx);
      if (!(await warehouseRights(tx, user)).costs) throw new ForbiddenException();
      const material = await buyerMaterial(
        tx,
        requestId,
        quoteId,
        fileId,
        input.decision === 'PENDING' ? user.sub : undefined,
      );
      if (material.sequence !== input.sequence) throw new ConflictException();
      if (input.decision === 'SHARED')
        await this.access.requireMaterialInspection(
          user,
          input.proof,
          requestId,
          quoteId,
          fileId,
          material,
        );
      return decide(
        tx,
        { requestId, revisionId: material.revisionId, fileId, target: 'BUYER' },
        'MATERIAL',
        input.decision,
        user.sub,
      );
    });
  }
  @Get('rfq-content/:ticket')
  @Roles(Role.Admin, Role.Sales, Role.Buyer)
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  async content(
    @CurrentUser() user: AccessPayload,
    @Param('ticket', new ZodValidationPipe(z.string().uuid())) ticket: string,
  ) {
    const { stream, mime } = await this.access.open(user, ticket);
    return new StreamableFile(stream, {
      type: mime,
      disposition: /^(image\/|video\/|application\/pdf$)/.test(mime) ? 'inline' : 'attachment',
    });
  }
  @Get('vn-intake/:requestId/contact-logs/:logId/files/:id/download')
  async forJournal(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('logId') logId: string,
    @Param('id') id: string,
    @Query('variant', variantPipe) variant: Variant,
  ) {
    await this.vn.authorizeTechnicalReview(user, requestId);
    const row = await contactFile(this.db, requestId, id);
    return this.access.issue(user, {
      side: 'CONTACT',
      requestId,
      logId,
      attachmentId: id,
      fileId: row.fileObjectId,
      variant,
    });
  }
  @Get('vn-intake/:requestId/attachments/:id/download')
  async forVn(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('id') id: string,
    @Query('variant', variantPipe) variant: Variant,
    @Query(
      'inspect',
      new ZodValidationPipe(z.union([z.literal('original'), z.string().cuid()]).optional()),
    )
    inspect?: string,
  ) {
    await this.vn.authorizeTechnicalReview(user, requestId);
    const link = await attachment(this.db, requestId, id);
    return this.access.issue(user, {
      side: 'VN',
      inspect,
      requestId,
      attachmentId: id,
      fileId: link.fileObjectId!,
      variant,
    });
  }
  @Get('vn-intake/:requestId/quotes/:quoteId/files/:fileId')
  quote(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('quoteId') quoteId: string,
    @Param('fileId') fileId: string,
    @Query('variant', variantPipe) variant: Variant,
  ) {
    return this.access.issue(user, { side: 'QUOTE', requestId, quoteId, fileId, variant });
  }
  private async resetReview(
    tx: import('@prisma/client').Prisma.TransactionClient,
    requestId: string,
  ) {
    const sheet = await tx.sourcingIntakeSheet.findUniqueOrThrow({ where: { requestId } });
    if (sheet.dispatchedToCnAt) return;
    const checklist = normalizeIntakeChecklist(sheet.checklistState);
    const updatedAt = editVersion(sheet.updatedAt);
    await tx.sourcingIntakeSheet.update({
      where: { requestId },
      data: {
        updatedAt,
        checklistState: { ...checklist, hasReviewedFiles: false, hasProtectedCustomerData: false },
      },
    });
    return { previous: sheet.updatedAt, current: updatedAt };
  }
  @Post('vn-intake/:requestId/attachments/:id/approve-cn')
  @HttpCode(200)
  async approve(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(confirmation)) input: z.infer<typeof confirmation>,
  ) {
    await this.vn.authorizeTechnicalReview(user, requestId);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${requestId} FOR UPDATE`;
      await this.vn.authorizeTechnicalReview(user, requestId, tx);
      const link = await attachment(tx, requestId, id);
      if (link.fileObjectId !== input.fileObjectId) throw new ForbiddenException();
      if (input.decision === 'SHARED') assertRfqFile(link.fileObject!, link.kind);
      const tasks = await tx.cnSourcingTask.findMany({
        where: { requestId },
        select: { id: true },
      });
      if (
        (input.taskId === undefined && tasks.length > 1) ||
        (input.taskId === null && tasks.length)
      )
        throw new ConflictException('Tải lại để chọn đúng lần gửi.');
      const taskId = input.taskId ?? tasks[0]?.id;
      if (taskId && !tasks.some((t) => t.id === taskId)) throw new NotFoundException();
      if (input.decision === 'SHARED')
        await this.access.requireInspection(
          tx,
          user,
          input.proof,
          requestId,
          id,
          input.fileObjectId,
          taskId,
          link.fileObject!.updatedAt,
        );
      const revisionId = await reviewRevision(tx, requestId, taskId, user.sub);
      const review = await decide(
        tx,
        { requestId, revisionId, fileId: input.fileObjectId, target: 'CN' },
        id,
        input.decision,
        user.sub,
      );
      const version = !taskId ? await this.resetReview(tx, requestId) : undefined;
      return {
        version,
        approvedForCn: review.decision === 'SHARED',
        revisionId,
        sequence: review.sequence,
      };
    });
  }
  @Get('vn-intake/:requestId/file-reviews')
  async history(@CurrentUser() user: AccessPayload, @Param('requestId') requestId: string) {
    await this.vn.authorizeTechnicalReview(user, requestId);
    return this.db.sourcingFileReview.findMany({
      where: { requestId },
      orderBy: [{ decidedAt: 'desc' }, { sequence: 'desc' }],
      include: {
        attachment: {
          select: {
            purpose: true,
            revision: {
              select: {
                version: true,
                taskId: true,
                proposalId: true,
                kind: true,
                proposal: { select: { optionLabel: true, mediaFileIds: true } },
              },
            },
          },
        },
      },
    });
  }
  @Post('vn-intake/:requestId/revisions/:revisionId/files/:fileId/revoke')
  @HttpCode(200)
  async revoke(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('revisionId') revisionId: string,
    @Param('fileId') fileId: string,
    @Body(new ZodValidationPipe(revoke)) input: z.infer<typeof revoke>,
  ) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sourcing_intake_sheets WHERE requestId=${requestId} FOR UPDATE`;
      await this.vn.authorizeTechnicalReview(user, requestId, tx);
      const key = { requestId, revisionId, fileId, target: input.target };
      const row = await tx.sourcingFileReview.findFirst({
        where: key,
        include: { attachment: true },
      });
      if (!row) throw new NotFoundException();
      if (input.target === 'CN') await this.resetReview(tx, requestId);
      return decide(tx, key, row.attachment.purpose, 'REVOKED', user.sub);
    });
  }
  @Get('cn-sourcing/:taskId/attachments/:id/download')
  async forCn(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Param('id') id: string,
    @Query('variant', variantPipe) variant: Variant,
  ) {
    const requestId = await this.cn.authorizeTechnicalTask(user, taskId);
    const link = await attachment(this.db, requestId, id);
    return this.access.issue(user, {
      side: 'CN',
      requestId,
      taskId,
      attachmentId: id,
      fileId: link.fileObjectId!,
      variant,
    });
  }
}
