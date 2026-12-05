import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateStoreReportInput,
  createStoreReportSchema,
  type PublicStoreProductsQueryInput,
  publicStoreProductsQuerySchema,
  type PublicStoresQueryInput,
  publicStoresQuerySchema,
} from './suppliers.dto';
import { SuppliersService } from './suppliers.service';

// G5 / G7 / G8 — Public supplier storefronts.
// Strictly whitelisted: only APPROVED & published stores, zero supplierId / price / contact leaks.
@ApiTags('public-stores')
@Public()
@Throttle({ default: { limit: 120, ttl: 60_000 } })
@Controller('public/stores')
export class PublicStoresController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @ApiOperation({
    summary:
      'Danh sách gian hàng nhà cung cấp đã được CVC phê duyệt (?q=&category=&province=&page=)',
  })
  list(@Query(new ZodValidationPipe(publicStoresQuerySchema)) query: PublicStoresQueryInput) {
    return this.suppliers.listPublicStores(query);
  }

  @Get(':slug')
  @ApiOperation({ summary: 'Chi tiết gian hàng nhà cung cấp công khai theo slug' })
  detail(@Param('slug') slug: string, @Req() req: Request) {
    return this.suppliers.getPublicStoreBySlug(slug, req.ip);
  }

  @Get(':slug/products')
  @ApiOperation({ summary: 'Danh sách sản phẩm trưng bày trên gian hàng nhà cung cấp công khai' })
  products(
    @Param('slug') slug: string,
    @Query(new ZodValidationPipe(publicStoreProductsQuerySchema))
    query: PublicStoreProductsQueryInput,
  ) {
    return this.suppliers.listPublicStoreProducts(slug, query);
  }

  @Post(':slug/report')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 300_000 } })
  @ApiOperation({ summary: 'Báo cáo vi phạm gian hàng nhà cung cấp từ trang công khai (G7)' })
  report(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(createStoreReportSchema)) body: CreateStoreReportInput,
    @Req() req: Request,
  ) {
    return this.suppliers.reportPublicStore(slug, body, req.ip);
  }
}
