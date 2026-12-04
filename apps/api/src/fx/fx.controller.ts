import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ActiveFxRateQueryInput,
  activeFxRateQuerySchema,
  type ApproveFxRateInput,
  approveFxRateSchema,
  type CreateFxSettlementInput,
  createFxSettlementSchema,
  type ListFxRatesInput,
  listFxRatesSchema,
  type ListFxSettlementsInput,
  listFxSettlementsSchema,
  type ProposeFxRateInput,
  proposeFxRateSchema,
  type ReconcileFxSettlementInput,
  reconcileFxSettlementSchema,
  type RejectFxRateInput,
  rejectFxRateSchema,
  type RejectFxSettlementInput,
  rejectFxSettlementSchema,
} from './fx.dto';
import { FxService } from './fx.service';

@ApiTags('fx')
@Roles()
@Controller('fx-rates')
export class FxRatesController {
  constructor(private readonly fx: FxService) {}

  @Get('active')
  @ApiOperation({ summary: 'Tỷ giá chốt đã duyệt đang có hiệu lực (?baseCode=CNY&quoteCode=VND)' })
  active(@Query(new ZodValidationPipe(activeFxRateQuerySchema)) query: ActiveFxRateQueryInput) {
    return this.fx.getActiveRate(query);
  }
}

@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_finance', 'admin_super')
@Controller('admin')
export class AdminFxController {
  constructor(private readonly fx: FxService) {}

  @Post('fx-rates')
  @ApiOperation({ summary: 'Nhập tay tỷ giá chốt (chờ người thứ hai duyệt — P5.14)' })
  proposeRate(
    @CurrentUser() admin: AccessPayload,
    @Body(new ZodValidationPipe(proposeFxRateSchema)) body: ProposeFxRateInput,
  ) {
    return this.fx.proposeRate(admin, body);
  }

  @Get('fx-rates')
  @ApiOperation({ summary: 'Danh sách tỷ giá chốt và lịch sử nhập/duyệt' })
  listRates(@Query(new ZodValidationPipe(listFxRatesSchema)) query: ListFxRatesInput) {
    return this.fx.listRates(query);
  }

  @Post('fx-rates/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Duyệt tỷ giá chốt (người duyệt phải khác người nhập)' })
  approveRate(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveFxRateSchema)) body: ApproveFxRateInput,
  ) {
    return this.fx.approveRate(admin, id, body);
  }

  @Post('fx-rates/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Từ chối bản ghi tỷ giá nhập tay' })
  rejectRate(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectFxRateSchema)) body: RejectFxRateInput,
  ) {
    return this.fx.rejectRate(admin, id, body);
  }

  @Post('fx-settlements')
  @ApiOperation({
    summary:
      'Ghi nhận chứng từ thanh toán quốc tế/CNY thủ công (ảnh/PDF, hai đồng tiền, tỷ giá chốt, phí)',
  })
  createSettlement(
    @CurrentUser() admin: AccessPayload,
    @Body(new ZodValidationPipe(createFxSettlementSchema)) body: CreateFxSettlementInput,
  ) {
    return this.fx.createSettlement(admin, body);
  }

  @Get('fx-settlements')
  @ApiOperation({ summary: 'Danh sách giao dịch thanh toán quốc tế/CNY thủ công' })
  listSettlements(
    @Query(new ZodValidationPipe(listFxSettlementsSchema)) query: ListFxSettlementsInput,
  ) {
    return this.fx.listSettlements(query);
  }

  @Get('fx-settlements/:id')
  @ApiOperation({ summary: 'Chi tiết chứng từ thanh toán quốc tế/CNY + link xem chứng từ' })
  detailSettlement(@CurrentUser() admin: AccessPayload, @Param('id') id: string) {
    return this.fx.detailSettlement(admin, id);
  }

  @Get('fx-settlements/:id/files/:fileObjectId/download')
  @ApiOperation({ summary: 'Tải tệp chứng từ thanh toán quốc tế/CNY (presigned URL)' })
  downloadVoucher(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Param('fileObjectId') fileObjectId: string,
  ) {
    return this.fx.downloadVoucher(admin, id, fileObjectId);
  }

  @Post('fx-settlements/:id/reconcile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Đối chiếu thủ công và hạch toán cân bằng sổ cái theo từng đồng tiền (CNY & VND)',
  })
  reconcileSettlement(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reconcileFxSettlementSchema)) body: ReconcileFxSettlementInput,
  ) {
    return this.fx.reconcileSettlement(admin, id, body);
  }

  @Post('fx-settlements/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Từ chối chứng từ thanh toán quốc tế trước khi ghi sổ' })
  rejectSettlement(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectFxSettlementSchema)) body: RejectFxSettlementInput,
  ) {
    return this.fx.rejectSettlement(admin, id, body);
  }
}
