import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ConfirmPayoutReceivedInput,
  confirmPayoutReceivedSchema,
  type ListMyPayoutsInput,
  listMyPayoutsSchema,
} from './payouts.dto';
import { PayoutsService } from './payouts.service';

// P4.20 — the supplier/staff view: read one payout, download disbursement proof,
// and confirm the money arrived.
@ApiTags('payouts')
@Roles(Role.Supplier, Role.Sales, Role.Inspector, Role.Admin)
@Controller('payouts')
export class PayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết lệnh chi + ảnh minh chứng' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.payouts.detail(user, id);
  }

  @Get(':id/proof')
  @ApiOperation({ summary: 'Link tải ảnh minh chứng chi tiền cho nhà cung cấp / nhân sự' })
  proof(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.payouts.proofUrlForStaffOrSupplier(user, id);
  }

  @Post(':id/confirm-received')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'NCC xác nhận đã nhận tiền' })
  confirmReceived(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(confirmPayoutReceivedSchema)) body: ConfirmPayoutReceivedInput,
  ) {
    return this.payouts.confirmReceived(user, id, body);
  }
}

// P5.13 — unified payee endpoints for any recipient (supplier, buyer, participant, retailer)
// to view their disbursements, inspect/download the disbursement proof image, and confirm receipt.
@ApiTags('payouts')
@Roles()
@Controller('me/payouts')
export class MyPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách các khoản chi / hoàn tiền của tôi' })
  list(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(listMyPayoutsSchema)) query: ListMyPayoutsInput,
  ) {
    return this.payouts.listForPayee(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết khoản chi / hoàn tiền của tôi' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.payouts.detailForPayee(user, id);
  }

  @Get(':id/proof')
  @ApiOperation({ summary: 'Link tải ảnh minh chứng chi tiền (chỉ bên nhận hợp lệ)' })
  proof(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.payouts.proofUrlForPayee(user, id);
  }

  @Post(':id/confirm-received')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bên nhận xác nhận đã nhận tiền chuyển khoản' })
  confirmReceived(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(confirmPayoutReceivedSchema)) body: ConfirmPayoutReceivedInput,
  ) {
    return this.payouts.confirmReceivedByPayee(user, id, body);
  }
}
