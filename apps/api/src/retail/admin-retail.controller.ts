import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ApproveRetailDepositInput,
  approveRetailDepositSchema,
  type ApproveRetailRegistrationInput,
  approveRetailRegistrationSchema,
  type ListRetailRegistrationsQueryInput,
  listRetailRegistrationsQuerySchema,
  type RejectRetailDepositInput,
  rejectRetailDepositSchema,
  type RejectRetailRegistrationInput,
  rejectRetailRegistrationSchema,
} from './retail.dto';
import { RetailRegistrationsService } from './retail-registrations.service';

// P4.40 — ops approves the registration (REGISTERED -> PENDING_SIGN); finance
// approves the deposit proof, which activates the registration. The admin
// group metadata on the deposit routes overrides the ops group on the class.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_ops', 'admin_super')
@Controller('admin/retail/registrations')
export class AdminRetailController {
  constructor(private readonly registrations: RetailRegistrationsService) {}

  @Get()
  @ApiOperation({ summary: 'Hàng đợi đăng ký nhận bán (?status=&listingId=&userId=)' })
  list(
    @Query(new ZodValidationPipe(listRetailRegistrationsQuerySchema))
    query: ListRetailRegistrationsQueryInput,
  ) {
    return this.registrations.listForAdmin(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết đăng ký nhận bán cho admin' })
  detail(@CurrentUser() admin: AccessPayload, @Param('id') id: string) {
    return this.registrations.detail(admin, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/approve')
  @ApiOperation({ summary: 'Duyệt đăng ký: REGISTERED -> PENDING_SIGN' })
  approve(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveRetailRegistrationSchema))
    body: ApproveRetailRegistrationInput,
  ) {
    return this.registrations.approve(admin, id, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/reject')
  @ApiOperation({ summary: 'Từ chối đăng ký chưa phát sinh đặt cọc (nhả số lượng)' })
  reject(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectRetailRegistrationSchema))
    body: RejectRetailRegistrationInput,
  ) {
    return this.registrations.reject(admin, id, body);
  }

  @AdminGroups('admin_finance', 'admin_super')
  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/deposit/approve')
  @ApiOperation({ summary: 'Duyệt minh chứng đặt cọc: ghi sổ cái và kích hoạt đăng ký' })
  approveDeposit(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveRetailDepositSchema))
    body: ApproveRetailDepositInput,
  ) {
    return this.registrations.approveDeposit(admin, id, body);
  }

  @AdminGroups('admin_finance', 'admin_super')
  @HttpCode(HttpStatus.OK)
  @Post(':id/deposit/reject')
  @ApiOperation({ summary: 'Từ chối minh chứng đặt cọc (điểm bán nộp lại được)' })
  rejectDeposit(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectRetailDepositSchema))
    body: RejectRetailDepositInput,
  ) {
    return this.registrations.rejectDeposit(admin, id, body);
  }
}
