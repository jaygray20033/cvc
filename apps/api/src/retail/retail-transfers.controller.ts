import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateTransferInput,
  createTransferSchema,
  type ListTransfersQueryInput,
  listTransfersQuerySchema,
  type ReceiveTransferInput,
  receiveTransferSchema,
} from './retail-inventory.dto';
import { RetailInventoryService } from './retail-inventory.service';

// P4.41 — store-to-store transfers. The sender creates/dispatches, the receiver
// confirms the actual quantity (short receipt = DISCREPANCY + warning).
@ApiTags('retail')
@Roles(Role.Retailer, Role.Sales, Role.Admin)
@Controller('transfers')
export class RetailTransfersController {
  constructor(private readonly inventory: RetailInventoryService) {}

  @RequireIdempotency()
  @Post()
  @ApiOperation({ summary: 'Tạo phiếu chuyển hàng giữa hai điểm bán (xuất kho gửi ngay)' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createTransferSchema)) body: CreateTransferInput,
  ) {
    return this.inventory.createTransfer(actor, body);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách phiếu chuyển hàng liên quan tới tôi' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listTransfersQuerySchema)) query: ListTransfersQueryInput,
  ) {
    return this.inventory.listTransfers(actor, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết phiếu chuyển hàng + ảnh xác nhận nhận' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.inventory.transferDetail(actor, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/receive')
  @ApiOperation({ summary: 'Xác nhận nhận hàng với số lượng thực nhận (thiếu -> DISCREPANCY)' })
  receive(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(receiveTransferSchema)) body: ReceiveTransferInput,
  ) {
    return this.inventory.receiveTransfer(actor, id, body);
  }
}
