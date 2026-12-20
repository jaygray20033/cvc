import { Role } from '@cvc/shared';
import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ConversationQuery,
  conversationQuerySchema,
  type CreateSupportMessageInput,
  createSupportMessageSchema,
  type CreateSupportTicketInput,
  createSupportTicketSchema,
  type ListSupportTicketsQueryInput,
  listSupportTicketsQuerySchema,
  readSupportMessagesSchema,
} from './support.dto';
import { SupportService } from './support.service';

// P4.52 — user side of the support channel. Every read is scoped to the
// caller; another user's ticket id returns 404.
@ApiTags('support')
@Roles()
@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get('unread-summary')
  @Roles(Role.Buyer, Role.Participant, Role.Retailer)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Số tin chưa đọc trên trang chủ và đích đến mới nhất theo từng kênh' })
  unreadSummary(@CurrentUser() actor: AccessPayload) {
    return this.support.unreadSummary(actor);
  }

  @Get('conversations')
  @Roles(Role.Buyer, Role.Participant, Role.Retailer)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Hội thoại Deal Room và hỗ trợ riêng của tôi, mới nhất trước' })
  conversations(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(conversationQuerySchema)) query: ConversationQuery,
  ) {
    return this.support.conversations(actor, query);
  }

  @Post('tickets/:id/read')
  @HttpCode(200)
  @Roles(Role.Buyer, Role.Participant, Role.Retailer)
  @ApiOperation({ summary: 'Đánh dấu các phản hồi của CVC đã xem trong ticket của tôi' })
  readMessages(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(readSupportMessagesSchema)) input: { messageIds: string[] },
  ) {
    return this.support.markRepliesRead(actor, id, input.messageIds);
  }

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
