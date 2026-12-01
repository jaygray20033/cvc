import { Role } from '@cvc/shared';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateRetailReturnInput,
  createRetailReturnSchema,
  type ListRetailReturnsQueryInput,
  listRetailReturnsQuerySchema,
} from './retail-returns.dto';
import { RetailReturnsService } from './retail-returns.service';

// P4.45 — a store reports faulty/returned goods with photos. Approval is an
// admin action under /admin/retail-returns.
@ApiTags('retail')
@Roles(Role.Retailer, Role.Sales, Role.Admin)
@Controller('retail/returns')
export class RetailReturnsController {
  constructor(private readonly returns: RetailReturnsService) {}

  @RequireIdempotency()
  @Post()
  @ApiOperation({ summary: 'Tạo yêu cầu trả/đổi hàng kèm ảnh tại điểm bán' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createRetailReturnSchema)) body: CreateRetailReturnInput,
  ) {
    return this.returns.create(actor, body);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách yêu cầu trả/đổi hàng của điểm bán' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listRetailReturnsQuerySchema))
    query: ListRetailReturnsQueryInput,
  ) {
    return this.returns.list(actor, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết yêu cầu trả/đổi hàng' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.returns.detail(actor, id);
  }
}
