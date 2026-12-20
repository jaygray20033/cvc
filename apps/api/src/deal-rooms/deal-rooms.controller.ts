import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  AddDealRoomMemberInput,
  addDealRoomMemberSchema,
  type ContractClauseInput,
  contractClauseSchema,
  CreateOfferInput,
  createOfferSchema,
  ListDealRoomMessagesInput,
  listDealRoomMessagesSchema,
  MarkDealRoomReadInput,
  markDealRoomReadSchema,
  SaveDealTermsInput,
  saveDealTermsSchema,
  SendDealRoomMessageInput,
  sendDealRoomMessageSchema,
} from './deal-rooms.dto';
import { DealRoomsService } from './deal-rooms.service';
import {
  assignSupportSchema,
  DealSupportService,
  requestSupportSchema,
} from './deal-support.service';
import { DealRoomMessagesService } from './messages.service';
import { OffersService } from './offers.service';

// P4.12 — Deal Room reads/administration. Routes are open to any authenticated
// role; the service enforces actual room membership (outsiders get 404).
@ApiTags('deal-rooms')
@Roles(
  Role.Buyer,
  Role.Participant,
  Role.Retailer,
  Role.Supplier,
  Role.Sales,
  Role.Inspector,
  Role.Admin,
)
@Controller('deal-rooms')
export class DealRoomsController {
  constructor(
    private readonly rooms: DealRoomsService,
    private readonly messages: DealRoomMessagesService,
    private readonly offers: OffersService,
    private readonly support: DealSupportService,
  ) {}

  @Get(':id/support')
  @Roles(Role.Supplier, Role.Buyer, Role.Sales, Role.Admin)
  @ApiOperation({ summary: 'Trạng thái hỗ trợ của Deal Room' })
  supportState(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.support.state(user, id);
  }

  @Post(':id/support')
  @Roles(Role.Supplier)
  @ApiOperation({ summary: 'NCC gọi Sales phụ trách' })
  requestHelp(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(requestSupportSchema)) body: { requestKey: string },
  ) {
    return this.support.change(user, id, { kind: 'request', requestKey: body.requestKey });
  }

  @Post(':id/support/:callId/join')
  @Roles(Role.Sales)
  @ApiOperation({ summary: 'Nhận hỗ trợ và vào chat' })
  joinSupport(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('callId') callId: string,
  ) {
    return this.support.change(user, id, { kind: 'join', callId });
  }

  @Post(':id/support/:callId/leave')
  @Roles(Role.Sales)
  @ApiOperation({ summary: 'Kết thúc lượt hỗ trợ' })
  leaveSupport(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('callId') callId: string,
  ) {
    return this.support.change(user, id, { kind: 'leave', callId });
  }

  @Post(':id/support/:callId/assign')
  @Roles(Role.Admin)
  @ApiOperation({ summary: 'Bàn giao yêu cầu đang chờ cho Sales khác' })
  assignSupport(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('callId') callId: string,
    @Body(new ZodValidationPipe(assignSupportSchema)) body: { assigneeId: string },
  ) {
    return this.support.change(user, id, { kind: 'assign', callId, assigneeId: body.assigneeId });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết phòng thương lượng (chỉ thành viên)' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.rooms.getRoom(user, id);
  }

  @Get(':id/members')
  @ApiOperation({ summary: 'Danh sách thành viên phòng' })
  members(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.rooms.listMembers(user, id);
  }

  @Post(':id/members')
  @Roles(Role.Sales, Role.Admin)
  @ApiOperation({ summary: 'Sales mời thêm thành viên vào phòng' })
  addMember(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addDealRoomMemberSchema)) body: AddDealRoomMemberInput,
  ) {
    return this.rooms.addMember(user, id, body);
  }

  @Get(':id/messages')
  @ApiOperation({ summary: 'Tin nhắn phòng (phân trang cursor)' })
  listMessages(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(listDealRoomMessagesSchema)) query: ListDealRoomMessagesInput,
  ) {
    return this.messages.list(user, id, query);
  }

  @Post(':id/messages')
  @ApiOperation({ summary: 'Gửi tin nhắn (văn bản + tệp đính kèm)' })
  sendMessage(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sendDealRoomMessageSchema)) body: SendDealRoomMessageInput,
  ) {
    return this.messages.send(user, id, body);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Đánh dấu đúng các tin đã xem (messageIds) hoặc tới một tin (messageId)',
  })
  markRead(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(markDealRoomReadSchema)) body: MarkDealRoomReadInput,
  ) {
    return this.messages.markRead(user, id, body);
  }

  @Get(':id/attachments/:attachmentId/download')
  @ApiOperation({ summary: 'Tải tệp đính kèm (chỉ thành viên phòng)' })
  downloadAttachment(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.messages.downloadAttachment(user, id, attachmentId);
  }

  // ------------------------------------------------------------- P4.15

  @Get(':id/offers')
  @ApiOperation({ summary: 'Lịch sử đề nghị giá của phòng' })
  listOffers(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.offers.list(user, id);
  }

  @Post(':id/offers')
  @ApiOperation({ summary: 'Gửi đề nghị giá (khách hoặc nhà cung cấp)' })
  createOffer(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createOfferSchema)) body: CreateOfferInput,
  ) {
    return this.offers.create(user, id, body);
  }

  @Post(':id/contracts/:contractId/clauses')
  addClause(
    @CurrentUser() actor: AccessPayload,
    @Param('id') roomId: string,
    @Param('contractId') contractId: string,
    @Body(new ZodValidationPipe(contractClauseSchema)) input: ContractClauseInput,
  ) {
    return this.rooms.addContractClause(actor, roomId, contractId, input);
  }

  @Get(':id/terms')
  @ApiOperation({ summary: 'Điều khoản nháp + trạng thái xác nhận' })
  getTerms(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.offers.getTerms(user, id);
  }

  @Put(':id/terms')
  @ApiOperation({ summary: 'Lưu điều khoản nháp (phiên bản mới khi nội dung đổi)' })
  saveTerms(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(saveDealTermsSchema)) body: SaveDealTermsInput,
  ) {
    return this.offers.saveTerms(user, id, body);
  }

  @Post(':id/terms/lock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận điều khoản; đủ hai bên thì khóa snapshot bất biến' })
  lockTerms(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.offers.lockTerms(user, id);
  }
}
