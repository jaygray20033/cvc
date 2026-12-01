import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type DisputeSettlementInput,
  disputeSettlementSchema,
  type ListSettlementsQueryInput,
  listSettlementsQuerySchema,
} from './retail-settlements.dto';
import { RetailSettlementsService } from './retail-settlements.service';

// P4.44 — retailer side of the settlement: read the period, confirm the figures
// or open a dispute. Approval/payment stay with finance admins.
@ApiTags('retail')
@Roles(Role.Retailer, Role.Sales, Role.Admin)
@Controller('retail/settlements')
export class RetailSettlementsController {
  constructor(private readonly settlements: RetailSettlementsService) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách kỳ đối soát của điểm bán' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listSettlementsQuerySchema))
    query: ListSettlementsQueryInput,
  ) {
    return this.settlements.list(actor, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết kỳ đối soát (doanh thu, cần nộp, được hưởng, công nợ)' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.settlements.detail(actor, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/confirm')
  @ApiOperation({ summary: 'Điểm bán xác nhận số liệu kỳ đối soát' })
  confirm(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.settlements.confirm(actor, id);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/dispute')
  @ApiOperation({ summary: 'Điểm bán mở tranh chấp số liệu kỳ đối soát' })
  dispute(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(disputeSettlementSchema)) body: DisputeSettlementInput,
  ) {
    return this.settlements.dispute(actor, id, body);
  }
}
