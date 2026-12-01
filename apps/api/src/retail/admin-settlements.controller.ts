import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ApproveSettlementInput,
  approveSettlementSchema,
  type GenerateSettlementInput,
  generateSettlementSchema,
  type ListSettlementsQueryInput,
  listSettlementsQuerySchema,
  type PaySettlementInput,
  paySettlementSchema,
} from './retail-settlements.dto';
import { RetailSettlementsService } from './retail-settlements.service';

// P4.44 — ops/finance side of the retail settlement: generate a period, approve
// (posts the ledger) and record the retailer's remittance.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_finance', 'admin_super', 'admin_ops')
@Controller('admin/settlements')
export class AdminSettlementsController {
  constructor(private readonly settlements: RetailSettlementsService) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách kỳ đối soát (?storeId=&status=&from=&to=)' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listSettlementsQuerySchema))
    query: ListSettlementsQueryInput,
  ) {
    return this.settlements.list(actor, query);
  }

  @RequireIdempotency()
  @Post('generate')
  @ApiOperation({ summary: 'Tạo kỳ đối soát tuần/tháng từ doanh thu bán thực tế' })
  generate(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(generateSettlementSchema)) body: GenerateSettlementInput,
  ) {
    return this.settlements.generate(actor, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/approve')
  @ApiOperation({ summary: 'Duyệt đối soát: ghi sổ cái doanh thu/phải thu/được hưởng' })
  approve(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveSettlementSchema)) body: ApproveSettlementInput,
  ) {
    return this.settlements.approve(actor, id, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/pay')
  @ApiOperation({ summary: 'Ghi nhận điểm bán đã nộp tiền đối soát (luồng tiền 4B)' })
  pay(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(paySettlementSchema)) body: PaySettlementInput,
  ) {
    return this.settlements.pay(actor, id, body);
  }
}
