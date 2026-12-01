import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateAdjustmentInput,
  createAdjustmentSchema,
  type CreateRestockRequestInput,
  createRestockRequestSchema,
  type CreateStockCountInput,
  createStockCountSchema,
  type ListAdjustmentsQueryInput,
  listAdjustmentsQuerySchema,
  type ListInventoryQueryInput,
  listInventoryQuerySchema,
  type ListRestockRequestsQueryInput,
  listRestockRequestsQuerySchema,
} from './retail-inventory-ops.dto';
import { RetailInventoryOpsService } from './retail-inventory-ops.service';

// P4.43 — store/central inventory read, reasoned adjustments/stock counts and
// restock requests. Approval endpoints live under /admin/inventory.
@ApiTags('retail')
@Roles(Role.Retailer, Role.Sales, Role.Admin)
@Controller('inventory')
export class RetailInventoryOpsController {
  constructor(private readonly inventory: RetailInventoryOpsService) {}

  @Get()
  @ApiOperation({ summary: 'Tồn kho theo điểm bán/SKU, cảnh báo tồn thấp' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listInventoryQuerySchema)) query: ListInventoryQueryInput,
  ) {
    return this.inventory.list(actor, query);
  }

  @RequireIdempotency()
  @Post('adjustments')
  @ApiOperation({ summary: 'Tạo yêu cầu điều chỉnh tồn có lý do (chờ duyệt)' })
  createAdjustment(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createAdjustmentSchema)) body: CreateAdjustmentInput,
  ) {
    return this.inventory.createAdjustment(actor, body);
  }

  @Get('adjustments')
  @ApiOperation({ summary: 'Danh sách yêu cầu điều chỉnh tồn' })
  listAdjustments(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listAdjustmentsQuerySchema)) query: ListAdjustmentsQueryInput,
  ) {
    return this.inventory.listAdjustments(actor, query);
  }

  @RequireIdempotency()
  @Post('stock-counts')
  @ApiOperation({ summary: 'Kiểm kê thực tế, tạo điều chỉnh chênh lệch có lý do' })
  createStockCount(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createStockCountSchema)) body: CreateStockCountInput,
  ) {
    return this.inventory.createStockCount(actor, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.CREATED)
  @Post('restock-requests')
  @ApiOperation({ summary: 'Đề nghị bổ sung hàng từ chương trình/lô khác' })
  createRestockRequest(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createRestockRequestSchema)) body: CreateRestockRequestInput,
  ) {
    return this.inventory.createRestockRequest(actor, body);
  }

  @Get('restock-requests')
  @ApiOperation({ summary: 'Danh sách yêu cầu tái nhập hàng' })
  listRestockRequests(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listRestockRequestsQuerySchema))
    query: ListRestockRequestsQueryInput,
  ) {
    return this.inventory.listRestockRequests(actor, query);
  }
}
