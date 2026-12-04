import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ApproveReturnInput,
  approveReturnSchema,
  CancelReturnInput,
  cancelReturnSchema,
  CompleteReturnInput,
  completeReturnSchema,
  CreateReturnInput,
  createReturnSchema,
  InspectReturnInput,
  inspectReturnSchema,
  ListReturnsQueryInput,
  listReturnsQuerySchema,
  RejectReturnInput,
  rejectReturnSchema,
} from './campaign-returns.dto';
import { CampaignReturnsService } from './campaign-returns.service';

// P4.36 — the participant side of the 45-day + 3% return program: what may be
// handed back, the request itself and dropping it before it is paid.
@ApiTags('participations')
@Roles()
@Controller('me')
export class MyReturnsController {
  constructor(private readonly returns: CampaignReturnsService) {}

  @Get('participations/:id/return-eligibility')
  @ApiOperation({ summary: 'Hàng còn đủ điều kiện hoàn + mốc 45 ngày theo lô' })
  eligibility(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.returns.eligibility(user, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('participations/:id/returns')
  @ApiOperation({ summary: 'Gửi yêu cầu hoàn hàng (toàn bộ hoặc một phần)' })
  create(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createReturnSchema)) body: CreateReturnInput,
  ) {
    return this.returns.request(user, id, body);
  }

  @Get('returns')
  @ApiOperation({ summary: 'Danh sách yêu cầu hoàn của tôi' })
  mine(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(listReturnsQuerySchema)) query: ListReturnsQueryInput,
  ) {
    return this.returns.list(user, query);
  }

  @Get('returns/:id')
  @ApiOperation({ summary: 'Chi tiết một yêu cầu hoàn + các bước tiếp theo' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.returns.detail(user, id);
  }

  @Get('returns/:id/proof')
  @ApiOperation({ summary: 'Link tải ảnh minh chứng chi tiền hoàn trả hàng (P5.13)' })
  proof(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.returns.proofUrl(user, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('returns/:id/cancel')
  @ApiOperation({ summary: 'Rút yêu cầu hoàn khi chưa chi tiền' })
  cancel(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelReturnSchema)) body: CancelReturnInput,
  ) {
    return this.returns.cancel(user, id, body);
  }
}

// P4.36 — staff side: inspect, approve/reject and pay out by hand. The payout
// step stays with admin_finance because it writes the ledger.
@ApiTags('admin')
@Roles(Role.Admin, Role.Sales)
@Controller('admin/returns')
export class AdminReturnsController {
  constructor(private readonly returns: CampaignReturnsService) {}

  @Get()
  @ApiOperation({ summary: 'Hàng đợi yêu cầu hoàn hàng (?status=&campaignId=)' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listReturnsQuerySchema)) query: ListReturnsQueryInput,
  ) {
    return this.returns.list(actor, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết yêu cầu hoàn hàng' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.returns.detail(actor, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/inspect')
  @ApiOperation({ summary: 'Ghi kết quả kiểm hàng và chuyển sang bước duyệt' })
  inspect(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(inspectReturnSchema)) body: InspectReturnInput,
  ) {
    return this.returns.inspect(actor, id, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/approve')
  @ApiOperation({ summary: 'Duyệt hoàn (rút gọn số lượng được, tính lại tiền)' })
  approve(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveReturnSchema)) body: ApproveReturnInput,
  ) {
    return this.returns.approve(actor, id, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/reject')
  @ApiOperation({ summary: 'Từ chối yêu cầu hoàn kèm lý do kiểm hàng' })
  reject(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectReturnSchema)) body: RejectReturnInput,
  ) {
    return this.returns.reject(actor, id, body);
  }

  @Roles(Role.Admin)
  @AdminGroups('admin_finance', 'admin_super')
  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/complete')
  @ApiOperation({ summary: 'Chi hoàn thủ công: ảnh minh chứng + mã GT + ghi sổ cái + về kho' })
  complete(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(completeReturnSchema)) body: CompleteReturnInput,
  ) {
    return this.returns.complete(actor, id, body);
  }
}
