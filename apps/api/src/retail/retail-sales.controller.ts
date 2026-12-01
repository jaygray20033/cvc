import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateSaleInput,
  createSaleSchema,
  type ImportSalesInput,
  importSalesSchema,
  type ListSalesQueryInput,
  listSalesQuerySchema,
  type PosSyncInput,
  posSyncSchema,
  type ReverseSaleInput,
  reverseSaleSchema,
  type ScanSaleInput,
  scanSaleSchema,
} from './retail-sales.dto';
import { RetailSalesService } from './retail-sales.service';

// P4.42 — POS sale recording: manual entry, CSV import (preview + per-row
// errors), QR scan and a POS sync batch. Every write is idempotent; cancelling
// creates a reversal row instead of deleting.
@ApiTags('retail')
@Roles(Role.Retailer, Role.Sales, Role.Admin)
@Controller('retail/sales')
export class RetailSalesController {
  constructor(private readonly sales: RetailSalesService) {}

  @RequireIdempotency()
  @Post()
  @ApiOperation({ summary: 'Ghi nhận một giao dịch bán tại điểm bán (nhập tay)' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createSaleSchema)) body: CreateSaleInput,
  ) {
    return this.sales.create(actor, body);
  }

  @RequireIdempotency()
  @Post('import')
  @ApiOperation({ summary: 'Nhập bán từ CSV: chạy thử (dryRun) hoặc ghi nhận, báo dòng lỗi' })
  import(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(importSalesSchema)) body: ImportSalesInput,
  ) {
    return this.sales.importSales(actor, body);
  }

  @Get('import/template')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({ summary: 'Tải mẫu CSV nhập bán (sku,quantity,unitPrice,soldAt)' })
  template() {
    return this.sales.template();
  }

  @Get('import/:id')
  @ApiOperation({ summary: 'Xem kết quả một lần nhập bán + danh sách dòng lỗi' })
  importResult(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.sales.importResult(actor, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('scan')
  @ApiOperation({ summary: 'Quét mã QR/SKU để ghi nhận bán nhanh' })
  scan(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(scanSaleSchema)) body: ScanSaleInput,
  ) {
    return this.sales.scan(actor, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post('pos-sync')
  @ApiOperation({ summary: 'Đồng bộ lô giao dịch từ máy POS (chống trùng theo externalId)' })
  posSync(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(posSyncSchema)) body: PosSyncInput,
  ) {
    return this.sales.posSync(actor, body);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách giao dịch bán của điểm bán' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listSalesQuerySchema)) query: ListSalesQueryInput,
  ) {
    return this.sales.list(actor, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết giao dịch bán (giá thực tế từng dòng)' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.sales.detail(actor, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/reverse')
  @ApiOperation({ summary: 'Đảo một giao dịch bán (không xóa) và hoàn tồn' })
  reverse(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reverseSaleSchema)) body: ReverseSaleInput,
  ) {
    return this.sales.reverse(actor, id, body);
  }
}
