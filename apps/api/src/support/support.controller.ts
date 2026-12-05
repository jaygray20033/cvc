import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateSupportMessageInput,
  createSupportMessageSchema,
  type CreateSupportTicketInput,
  createSupportTicketSchema,
  type ListSupportTicketsQueryInput,
  listSupportTicketsQuerySchema,
} from './support.dto';
import { SupportService } from './support.service';

// P4.52 — user side of the support channel. Every read is scoped to the
// caller; another user's ticket id returns 404.
@ApiTags('support')
@Roles()
@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post('tickets')
  @ApiOperation({ summary: 'Mở ticket hỗ trợ mới (kèm tin nhắn đầu tiên)' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createSupportTicketSchema)) body: CreateSupportTicketInput,
  ) {
    return this.support.create(actor, body);
  }

  @Get('tickets')
  @ApiOperation({ summary: 'Danh sách ticket của tôi (?status=&page=&limit=)' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listSupportTicketsQuerySchema))
    query: ListSupportTicketsQueryInput,
  ) {
    return this.support.listMine(actor, query);
  }

  @Get('tickets/:id')
  @ApiOperation({ summary: 'Chi tiết ticket của tôi (không gồm ghi chú nội bộ)' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.support.detailMine(actor, id);
  }

  @Post('tickets/:id/messages')
  @ApiOperation({ summary: 'Gửi tin nhắn cho ticket (ticket đã kết luận sẽ mở lại)' })
  addMessage(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createSupportMessageSchema)) body: CreateSupportMessageInput,
  ) {
    return this.support.addMessage(actor, id, body);
  }

  @Get('tickets/:id/attachments/:attachmentId/download')
  @ApiOperation({ summary: 'Lấy liên kết tải tệp đính kèm của ticket hỗ trợ thuộc tôi' })
  downloadAttachment(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.support.downloadAttachmentMine(actor, id, attachmentId);
  }
}
