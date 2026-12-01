import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ApproveRetailReturnInput,
  approveRetailReturnSchema,
  type ListRetailReturnsQueryInput,
  listRetailReturnsQuerySchema,
  type RejectRetailReturnInput,
  rejectRetailReturnSchema,
} from './retail-returns.dto';
import { RetailReturnsService } from './retail-returns.service';

// P4.45 — admin approves a return (restock/scrap/exchange) or rejects it.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_ops', 'admin_super')
@Controller('admin/retail-returns')
export class AdminRetailReturnsController {
  constructor(private readonly returns: RetailReturnsService) {}

  @Get()
  @ApiOperation({ summary: 'Hàng đợi yêu cầu trả/đổi hàng của điểm bán' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listRetailReturnsQuerySchema))
    query: ListRetailReturnsQueryInput,
  ) {
    return this.returns.list(actor, query);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/approve')
  @ApiOperation({ summary: 'Duyệt trả hàng: nhập lại kho hoặc hủy, cập nhật đối soát' })
  approve(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveRetailReturnSchema)) body: ApproveRetailReturnInput,
  ) {
    return this.returns.approve(actor, id, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/reject')
  @ApiOperation({ summary: 'Từ chối yêu cầu trả/đổi hàng' })
  reject(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectRetailReturnSchema)) body: RejectRetailReturnInput,
  ) {
    return this.returns.reject(actor, id, body);
  }
}
