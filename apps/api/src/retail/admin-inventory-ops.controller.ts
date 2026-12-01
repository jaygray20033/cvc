import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ApproveRestockRequestInput,
  approveRestockRequestSchema,
  type DecideAdjustmentInput,
  decideAdjustmentSchema,
  type ListAdjustmentsQueryInput,
  listAdjustmentsQuerySchema,
  type ListRestockRequestsQueryInput,
  listRestockRequestsQuerySchema,
  type RejectAdjustmentInput,
  rejectAdjustmentSchema,
  type RejectRestockRequestInput,
  rejectRestockRequestSchema,
} from './retail-inventory-ops.dto';
import { RetailInventoryOpsService } from './retail-inventory-ops.service';

// P4.43 — ops approval of stock adjustments/stock counts and restock requests.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_ops', 'admin_super')
@Controller('admin/inventory')
export class AdminInventoryOpsController {
  constructor(private readonly inventory: RetailInventoryOpsService) {}

  @Get('adjustments')
  @ApiOperation({ summary: 'Hàng đợi điều chỉnh tồn (?status=&storeId=)' })
  listAdjustments(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listAdjustmentsQuerySchema)) query: ListAdjustmentsQueryInput,
  ) {
    return this.inventory.listAdjustments(actor, query);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('adjustments/:id/approve')
  @ApiOperation({ summary: 'Duyệt điều chỉnh: ghi movement ADJUST + cập nhật balance' })
  approveAdjustment(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(decideAdjustmentSchema)) body: DecideAdjustmentInput,
  ) {
    return this.inventory.approveAdjustment(actor, id, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('adjustments/:id/reject')
  @ApiOperation({ summary: 'Từ chối điều chỉnh tồn (không đổi tồn)' })
  rejectAdjustment(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectAdjustmentSchema)) body: RejectAdjustmentInput,
  ) {
    return this.inventory.rejectAdjustment(actor, id, body);
  }

  @Get('restock-requests')
  @ApiOperation({ summary: 'Hàng đợi yêu cầu tái nhập hàng' })
  listRestockRequests(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listRestockRequestsQuerySchema))
    query: ListRestockRequestsQueryInput,
  ) {
    return this.inventory.listRestockRequests(actor, query);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('restock-requests/:id/approve')
  @ApiOperation({ summary: 'Duyệt tái nhập: tạo phiếu phân bổ từ chương trình nguồn' })
  approveRestockRequest(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveRestockRequestSchema)) body: ApproveRestockRequestInput,
  ) {
    return this.inventory.approveRestockRequest(actor, id, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('restock-requests/:id/reject')
  @ApiOperation({ summary: 'Từ chối yêu cầu tái nhập hàng' })
  rejectRestockRequest(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectRestockRequestSchema)) body: RejectRestockRequestInput,
  ) {
    return this.inventory.rejectRestockRequest(actor, id, body);
  }
}
