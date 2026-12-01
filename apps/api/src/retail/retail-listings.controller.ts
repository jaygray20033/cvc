import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { type ListRetailListingsQueryInput, listRetailListingsSchema } from './retail.dto';
import { RetailListingsService } from './retail-listings.service';

// P4.39 — retail (bán giùm) catalog. Authenticated on purpose: the listing and
// shelf price are visible to any signed-in user, while the retailer earning and
// the deposit terms are only returned to KYC-verified users.
@ApiTags('retail')
@Roles()
@Controller('retail/listings')
export class RetailListingsController {
  constructor(private readonly listings: RetailListingsService) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách mặt hàng nhận bán (tìm theo tên/SKU, lọc danh mục)' })
  list(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(listRetailListingsSchema)) query: ListRetailListingsQueryInput,
  ) {
    return this.listings.list(user, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Chi tiết mặt hàng nhận bán + khoản được hưởng/điều kiện hợp tác (KYC)',
  })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.listings.detail(user, id);
  }
}
