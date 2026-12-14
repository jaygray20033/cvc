import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type SourcingWarehouseRequoteInput,
  sourcingWarehouseRequoteSchema,
  type SourcingWarehouseSearchInput,
  sourcingWarehouseSearchSchema,
  type SupplierDirectoryInput,
  supplierDirectorySchema,
} from './sourcing-warehouse.dto';
import { SourcingWarehouseService } from './sourcing-warehouse.service';

// H5.4 — "Kho dữ liệu Nguồn hàng & Báo giá" for VN, CN and Admin staff.
// Suppliers & CNY history are internal-only (never exposed to buyers).
@ApiTags('staff-sourcing-warehouse')
@Roles(Role.Admin, Role.Sales)
@Controller('staff/sourcing-warehouse')
export class SourcingWarehouseController {
  constructor(private readonly warehouse: SourcingWarehouseService) {}

  @Get()
  @ApiOperation({
    summary: 'Tìm sản phẩm đã từng tìm nguồn trong kho dữ liệu / 数据仓历史产品检索',
  })
  searchProducts(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(sourcingWarehouseSearchSchema))
    query: SourcingWarehouseSearchInput,
  ) {
    return this.warehouse.searchProducts(user, query);
  }

  @Get('suppliers')
  @ApiOperation({ summary: 'Danh bạ nội bộ nhà cung cấp và nhà máy theo báo giá' })
  suppliers(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(supplierDirectorySchema)) query: SupplierDirectoryInput,
  ) {
    return this.warehouse.searchSuppliers(user, query);
  }

  @Get(':productId')
  @ApiOperation({
    summary: 'Chi tiết sản phẩm: toàn bộ NCC đã báo giá + biến động giá theo thời điểm & số lượng',
  })
  getProductDetail(@CurrentUser() user: AccessPayload, @Param('productId') productId: string) {
    return this.warehouse.getProductDetail(user, productId);
  }

  @Post('re-quote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Hỏi lại giá nhanh theo thời điểm (快速重新询价) — tái sử dụng 100% thông số TQ & ảnh mẫu',
  })
  reQuote(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(sourcingWarehouseRequoteSchema))
    body: SourcingWarehouseRequoteInput,
  ) {
    return this.warehouse.buildAndDispatchReQuote(user, body);
  }
}
