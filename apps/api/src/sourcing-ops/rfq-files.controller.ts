import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

import { AuditService } from '../common/audit/audit.service';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';
import { CnSourcingService } from './cn-sourcing.service';
import { fileApprovalAction, fileApprovalType, reviewedFiles, reviewKey } from './rfq-file-review';
import { VnIntakeService } from './vn-intake.service';

const confirmation = z
  .object({ confirmed: z.literal(true), fileObjectId: z.string().cuid() })
  .strict();

@ApiTags('staff-rfq-files')
@Controller('staff')
@Roles(Role.Admin, Role.Sales)
export class RfqFilesController {
  constructor(
    private readonly db: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly vn: VnIntakeService,
    private readonly cn: CnSourcingService,
  ) {}
  private async attachment(requestId: string, id: string) {
    const item = await this.db.sourcingRequestAttachment.findFirst({
      where: {
        id,
        requestId,
        kind: { in: ['SPEC_DOCUMENT', 'MEDIA'] },
        request: { deletedAt: null },
      },
      select: {
        id: true,
        fileObjectId: true,
        request: { select: { buyerId: true } },
        fileObject: { select: { ownerId: true, purpose: true, status: true, scanStatus: true } },
      },
    });
    if (
      !item?.fileObjectId ||
      !item.fileObject ||
      item.fileObject.ownerId !== item.request.buyerId ||
      (item.fileObject.purpose && item.fileObject.purpose !== 'general')
    )
      throw new NotFoundException();
    if (item.fileObject.status !== 'READY' || item.fileObject.scanStatus !== 'CLEAN')
      throw new ForbiddenException();
    return { id: item.id, fileObjectId: item.fileObjectId };
  }
  @Get('vn-intake/:requestId/attachments/:id/download')
  async forVn(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('id') id: string,
  ) {
    await this.vn.authorizeTechnicalReview(user, requestId);
    const link = await this.attachment(requestId, id);
    return this.files.presignAuthorized(user, link.fileObjectId);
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
    const link = await this.attachment(requestId, id);
    if (link.fileObjectId !== input.fileObjectId) throw new ForbiddenException();
    if (!(await reviewedFiles(this.db, [link])).has(id)) {
      await this.audit.log({
        action: fileApprovalAction,
        actorId: user.sub,
        actorRole: user.role,
        entityType: fileApprovalType,
        entityId: reviewKey(link),
        after: { requestId, attachmentId: id, fileObjectId: link.fileObjectId },
      });
      if (!(await reviewedFiles(this.db, [link])).has(id)) throw new ServiceUnavailableException();
    }
    return { approvedForCn: true };
  }
  @Get('cn-sourcing/:taskId/attachments/:id/download')
  async forCn(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Param('id') id: string,
  ) {
    const requestId = await this.cn.authorizeTechnicalTask(user, taskId);
    const link = await this.attachment(requestId, id);
    if (!(await reviewedFiles(this.db, [link])).has(id)) throw new ForbiddenException();
    return this.files.presignAuthorized(user, link.fileObjectId);
  }
}
