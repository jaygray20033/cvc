import { Role } from '@cvc/shared';
import { Header, UseGuards } from '@nestjs/common';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { VnCustomerDataGuard } from '../sourcing-ops/vn-customer-data.guard';
import {
  type CreateActivityInput,
  createActivitySchema,
  type CreateContactInput,
  createContactSchema,
  type ListContactsQueryInput,
  listContactsQuerySchema,
  type PipelineQueryInput,
  pipelineQuerySchema,
  sourcingBuyerId,
  type SourcingBuyersQuery,
  sourcingBuyersQuery,
  type SourcingHistoryQuery,
  sourcingHistoryQuery,
  type UpdateContactInput,
  updateContactSchema,
} from './crm.dto';
import { CrmService } from './crm.service';
import { SourcingBuyersService } from './sourcing-buyers.service';

// P4.49 — network/CRM for admin and sales. Sales only sees contacts assigned
// to them (enforced in the service); admin sees the whole network.
@ApiTags('crm')
@Roles(Role.Admin, Role.Sales)
@UseGuards(VnCustomerDataGuard)
@Controller('admin/crm')
export class CrmController {
  constructor(
    private readonly crm: CrmService,
    private readonly buyers: SourcingBuyersService,
  ) {}

  @Get('sourcing-buyers')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Khách có phiếu cập nhật trong 12 tháng, chỉ phục vụ giao dịch' })
  sourcingBuyers(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(sourcingBuyersQuery)) query: SourcingBuyersQuery,
  ) {
    return this.buyers.list(actor, query);
  }

  @Get('sourcing-buyers/:buyerId')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Nhu cầu, phương án, đơn và lịch sử chăm sóc theo tài khoản khách' })
  sourcingHistory(
    @CurrentUser() actor: AccessPayload,
    @Param('buyerId', new ZodValidationPipe(sourcingBuyerId)) buyerId: string,
    @Query(new ZodValidationPipe(sourcingHistoryQuery)) query: SourcingHistoryQuery,
  ) {
    return this.buyers.history(actor, buyerId, query);
  }

  @Get('contacts')
  @ApiOperation({
    summary: 'Danh sách liên hệ (khách, NCC, cửa hàng tiềm năng) theo loại/giai đoạn/nhắc việc',
  })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listContactsQuerySchema)) query: ListContactsQueryInput,
  ) {
    return this.crm.listContacts(actor, query);
  }

  @Get('pipeline')
  @ApiOperation({
    summary: 'Pipeline theo giai đoạn + KPI cơ bản và nhắc việc cho sales',
  })
  pipeline(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(pipelineQuerySchema)) query: PipelineQueryInput,
  ) {
    return this.crm.pipeline(actor, query);
  }

  @Get('contacts/:id')
  @ApiOperation({ summary: 'Chi tiết liên hệ + lịch sử tương tác + yêu cầu tìm nguồn liên kết' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.crm.detail(actor, id);
  }

  @Post('contacts')
  @ApiOperation({
    summary: 'Tạo liên hệ mới (sales tự giao cho mình; admin có thể giao người khác)',
  })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createContactSchema)) body: CreateContactInput,
  ) {
    return this.crm.createContact(actor, body);
  }

  @Patch('contacts/:id')
  @ApiOperation({ summary: 'Cập nhật liên hệ, giai đoạn pipeline, nhắc việc' })
  update(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateContactSchema)) body: UpdateContactInput,
  ) {
    return this.crm.updateContact(actor, id, body);
  }

  @Delete('contacts/:id')
  @ApiOperation({ summary: 'Xóa mềm liên hệ (giữ lịch sử tương tác)' })
  remove(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.crm.deleteContact(actor, id);
  }

  @Post('contacts/:id/activities')
  @ApiOperation({ summary: 'Ghi lịch sử tương tác; có thể cập nhật giai đoạn/nhắc việc cùng lúc' })
  activity(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createActivitySchema)) body: CreateActivityInput,
  ) {
    return this.crm.addActivity(actor, id, body);
  }
}
