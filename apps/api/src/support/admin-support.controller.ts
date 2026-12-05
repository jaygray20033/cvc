import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AdminCreateSupportMessageInput,
  adminCreateSupportMessageSchema,
  type AdminListSupportTicketsQueryInput,
  adminListSupportTicketsQuerySchema,
  type AssignSupportTicketInput,
  assignSupportTicketSchema,
  type ResolveSupportTicketInput,
  resolveSupportTicketSchema,
} from './support.dto';
import { SupportService } from './support.service';

// P4.52 — CVC support staff queue: list/detail, public or internal replies,
// assignment and resolution. State changes are audited and notify the owner.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_support', 'admin_super', 'admin_ops')
@Controller('admin/support')
export class AdminSupportController {
  constructor(private readonly support: SupportService) {}

  @Get('tickets')
  @ApiOperation({
    summary: 'Hàng đợi ticket hỗ trợ (?status=&priority=&assignedToId=&userId=&q=)',
  })
  list(
    @Query(new ZodValidationPipe(adminListSupportTicketsQuerySchema))
    query: AdminListSupportTicketsQueryInput,
  ) {
    return this.support.listAdmin(query);
  }

  @Get('tickets/:id')
  @ApiOperation({ summary: 'Chi tiết ticket (gồm cả ghi chú nội bộ)' })
  detail(@Param('id') id: string) {
    return this.support.detailAdmin(id);
  }

  @Post('tickets/:id/messages')
  @ApiOperation({ summary: 'Nhân viên trả lời ticket (hoặc ghi chú nội bộ)' })
  addMessage(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminCreateSupportMessageSchema))
    body: AdminCreateSupportMessageInput,
  ) {
    return this.support.adminAddMessage(actor, id, body);
  }

  @Post('tickets/:id/assign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Phân công ticket cho nhân viên hỗ trợ' })
  assign(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignSupportTicketSchema)) body: AssignSupportTicketInput,
  ) {
    return this.support.assign(actor, id, body);
  }

  @Post('tickets/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Kết luận ticket và thông báo cho người dùng' })
  resolve(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(resolveSupportTicketSchema)) body: ResolveSupportTicketInput,
  ) {
    return this.support.resolve(actor, id, body);
  }

  @Get('tickets/:id/attachments/:attachmentId/download')
  @ApiOperation({ summary: 'Lấy liên kết tải tệp đính kèm của ticket hỗ trợ (admin)' })
  downloadAttachment(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.support.downloadAttachmentAdmin(actor, id, attachmentId);
  }
}
