import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ApproveReceivingAccountChangeInput,
  approveReceivingAccountChangeSchema,
  type CreateReceivingAccountInput,
  createReceivingAccountSchema,
  type ListAdminReceivingAccountsInput,
  listAdminReceivingAccountsSchema,
  type ListPublicReceivingAccountsInput,
  listPublicReceivingAccountsSchema,
  type ListReceivingAccountChangesInput,
  listReceivingAccountChangesSchema,
  type RejectReceivingAccountChangeInput,
  rejectReceivingAccountChangeSchema,
  type UpdateReceivingAccountInput,
  updateReceivingAccountSchema,
} from './receiving-accounts.dto';
import { ReceivingAccountsService } from './receiving-accounts.service';

// P5.9 — Official system receiving accounts visible to signed-in users.
// Always accompanied by the anti-scam warning ("never transfer to chat accounts").
@ApiTags('payments')
@Roles(
  Role.Buyer,
  Role.Participant,
  Role.Retailer,
  Role.Supplier,
  Role.Sales,
  Role.Inspector,
  Role.Admin,
)
@Controller('receiving-accounts')
export class ReceivingAccountsController {
  constructor(private readonly receivingAccounts: ReceivingAccountsService) {}

  @Get()
  @ApiOperation({
    summary: 'Danh sách tài khoản nhận tiền chính thức do hệ thống CVC hiển thị (kèm cảnh báo)',
  })
  list(
    @Query(new ZodValidationPipe(listPublicReceivingAccountsSchema))
    query: ListPublicReceivingAccountsInput,
  ) {
    return this.receivingAccounts.listActiveForUsers(query.purpose);
  }
}

// P5.9 — Admin management of CVC receiving bank accounts.
// Reads: admin_super / admin_finance.
// All mutations (propose create/update + 2nd-layer approve/reject/cancel): ONLY admin_super.
@ApiTags('admin')
@Roles(Role.Admin)
@Controller('admin/receiving-accounts')
export class AdminReceivingAccountsController {
  constructor(private readonly receivingAccounts: ReceivingAccountsService) {}

  @Get()
  @AdminGroups('admin_super', 'admin_finance')
  @ApiOperation({ summary: 'Danh sách tài khoản nhận tiền CVC (cả đang tắt/hết hiệu lực)' })
  list(
    @Query(new ZodValidationPipe(listAdminReceivingAccountsSchema))
    query: ListAdminReceivingAccountsInput,
  ) {
    return this.receivingAccounts.listForAdmin(query);
  }

  @Get('changes')
  @AdminGroups('admin_super', 'admin_finance')
  @ApiOperation({ summary: 'Hàng đợi yêu cầu thêm/sửa tài khoản nhận tiền chờ duyệt hai lớp' })
  listChanges(
    @Query(new ZodValidationPipe(listReceivingAccountChangesSchema))
    query: ListReceivingAccountChangesInput,
  ) {
    return this.receivingAccounts.listChangesForAdmin(query);
  }

  @Get(':id')
  @AdminGroups('admin_super', 'admin_finance')
  @ApiOperation({ summary: 'Chi tiết một tài khoản nhận tiền và yêu cầu thay đổi gần nhất' })
  detail(@Param('id') id: string) {
    return this.receivingAccounts.detailForAdmin(id);
  }

  @Get(':id/history')
  @AdminGroups('admin_super', 'admin_finance')
  @ApiOperation({ summary: 'Lịch sử mọi thay đổi đã duyệt của tài khoản nhận tiền' })
  history(@Param('id') id: string) {
    return this.receivingAccounts.historyForAdmin(id);
  }

  @Post()
  @AdminGroups('admin_super')
  @ApiOperation({
    summary: 'Đề xuất thêm tài khoản nhận tiền mới (lớp 1 — chờ admin_super thứ hai duyệt)',
  })
  requestCreate(
    @CurrentUser() admin: AccessPayload,
    @Body(new ZodValidationPipe(createReceivingAccountSchema)) body: CreateReceivingAccountInput,
  ) {
    return this.receivingAccounts.requestCreate(admin, body);
  }

  @Patch(':id')
  @AdminGroups('admin_super')
  @ApiOperation({
    summary: 'Đề xuất sửa/bật-tắt tài khoản nhận tiền (lớp 1 — chờ admin_super thứ hai duyệt)',
  })
  requestUpdate(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateReceivingAccountSchema)) body: UpdateReceivingAccountInput,
  ) {
    return this.receivingAccounts.requestUpdate(admin, id, body);
  }

  @Post('changes/:changeId/approve')
  @HttpCode(HttpStatus.OK)
  @AdminGroups('admin_super')
  @ApiOperation({
    summary: 'Duyệt lớp 2 và áp dụng thay đổi tài khoản nhận tiền (phải khác admin_super đề xuất)',
  })
  approveChange(
    @CurrentUser() admin: AccessPayload,
    @Param('changeId') changeId: string,
    @Body(new ZodValidationPipe(approveReceivingAccountChangeSchema))
    body: ApproveReceivingAccountChangeInput,
  ) {
    return this.receivingAccounts.approveChange(admin, changeId, body);
  }

  @Post('changes/:changeId/reject')
  @HttpCode(HttpStatus.OK)
  @AdminGroups('admin_super')
  @ApiOperation({ summary: 'Từ chối yêu cầu thay đổi tài khoản nhận tiền' })
  rejectChange(
    @CurrentUser() admin: AccessPayload,
    @Param('changeId') changeId: string,
    @Body(new ZodValidationPipe(rejectReceivingAccountChangeSchema))
    body: RejectReceivingAccountChangeInput,
  ) {
    return this.receivingAccounts.rejectChange(admin, changeId, body);
  }

  @Post('changes/:changeId/cancel')
  @HttpCode(HttpStatus.OK)
  @AdminGroups('admin_super')
  @ApiOperation({
    summary: 'Người đề xuất hủy yêu cầu thay đổi tài khoản nhận tiền đang chờ duyệt',
  })
  cancelChange(@CurrentUser() admin: AccessPayload, @Param('changeId') changeId: string) {
    return this.receivingAccounts.cancelChange(admin, changeId);
  }
}
