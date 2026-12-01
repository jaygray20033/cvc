import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AdvanceAllocationInput,
  advanceAllocationSchema,
  type CreateAllocationInput,
  createAllocationSchema,
  type ListAllocationsQueryInput,
  listAllocationsQuerySchema,
} from './retail-inventory.dto';
import { RetailInventoryService } from './retail-inventory.service';

// P4.41 — central warehouse allocations to a store. Creation is ops/sales only;
// the store owner can read and acknowledge receipt of its own allocations.
@ApiTags('retail')
@Roles(Role.Retailer, Role.Sales, Role.Admin)
@Controller()
export class AllocationsController {
  constructor(private readonly inventory: RetailInventoryService) {}

  @Roles(Role.Admin, Role.Sales)
  @RequireIdempotency()
  @Post('admin/allocations')
  @ApiOperation({ summary: 'Phân bổ hàng từ kho trung tâm của lô cho điểm bán' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createAllocationSchema)) body: CreateAllocationInput,
  ) {
    return this.inventory.createAllocation(actor, body);
  }

  @Get('allocations')
  @ApiOperation({ summary: 'Danh sách phiếu phân bổ của tôi (theo điểm bán/lô/trạng thái)' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listAllocationsQuerySchema)) query: ListAllocationsQueryInput,
  ) {
    return this.inventory.listAllocations(actor, query);
  }

  @Get('allocations/:id')
  @ApiOperation({ summary: 'Chi tiết phiếu phân bổ' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.inventory.allocationDetail(actor, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('allocations/:id/next')
  @ApiOperation({ summary: 'Chuyển bước phân bổ: ALLOCATED -> IN_TRANSIT -> RECEIVED' })
  next(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(advanceAllocationSchema)) body: AdvanceAllocationInput,
  ) {
    return this.inventory.advanceAllocation(actor, id, body);
  }
}
