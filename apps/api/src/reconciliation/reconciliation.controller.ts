import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AssignReconciliationItemInput,
  assignReconciliationItemSchema,
  type IgnoreReconciliationItemInput,
  ignoreReconciliationItemSchema,
  type ListReconciliationRunsInput,
  listReconciliationRunsSchema,
  type ReconciliationReportInput,
  reconciliationReportSchema,
  type RefundExcessInput,
  refundExcessSchema,
  type ResolveDuplicateItemInput,
  resolveDuplicateItemSchema,
  type ReverseReconciliationItemInput,
  reverseReconciliationItemSchema,
  type RunReconciliationInput,
  runReconciliationSchema,
} from './reconciliation.dto';
import { ReconciliationService } from './reconciliation.service';

// P4.27 - reconciliation runs and per-item resolution (finance only).
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_finance', 'admin_super')
@Controller('admin/reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  @Get('alerts')
  @ApiOperation({
    summary:
      'Cảnh báo đối soát: nhắc tải sao kê, nghi ngờ ảnh giả quá N ngày không tiền về, tổng hợp dòng lệch',
  })
  alerts() {
    return this.reconciliation.getAlerts();
  }

  @Post('runs')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Chạy đối soát một sao kê đã nhập' })
  run(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(runReconciliationSchema)) dto: RunReconciliationInput,
  ) {
    return this.reconciliation.run(user, dto);
  }

  @Get('runs')
  @ApiOperation({ summary: 'Danh sách lần đối soát' })
  runs(
    @Query(new ZodValidationPipe(listReconciliationRunsSchema))
    query: ListReconciliationRunsInput,
  ) {
    return this.reconciliation.listRuns(query);
  }

  @Get('runs/:id')
  @ApiOperation({ summary: 'Chi tiết lần đối soát + các dòng lệch' })
  runDetail(@Param('id') id: string) {
    return this.reconciliation.getRun(id);
  }

  @Get('runs/:id/report')
  @ApiOperation({ summary: 'Xuất báo cáo đối soát (?format=csv|json)' })
  async report(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(reconciliationReportSchema)) query: ReconciliationReportInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.reconciliation.report(id, query.format);
    if (query.format === 'json') return result;
    const file = result as { filename: string; contentType: string; body: string };
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return file.body;
  }

  @Post('items/:id/assign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Gán thủ công một dòng sao kê cho chứng từ' })
  assign(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignReconciliationItemSchema)) dto: AssignReconciliationItemInput,
  ) {
    return this.reconciliation.assign(user, id, dto);
  }

  @Post('items/:id/ignore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bỏ qua một dòng lệch (kèm lý do)' })
  ignore(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ignoreReconciliationItemSchema)) dto: IgnoreReconciliationItemInput,
  ) {
    return this.reconciliation.ignore(user, id, dto.reason);
  }

  @Post('items/:id/reverse')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đảo bút toán duyệt nhầm (không sửa sổ cái)' })
  reverse(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reverseReconciliationItemSchema))
    dto: ReverseReconciliationItemInput,
  ) {
    return this.reconciliation.reverse(user, id, dto.reason);
  }

  @Post('items/:id/refund-excess')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hoàn phần thừa khi tiền về nhiều hơn chứng từ' })
  refundExcess(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(refundExcessSchema)) dto: RefundExcessInput,
  ) {
    return this.reconciliation.refundExcess(user, id, dto);
  }

  @Post('items/:id/resolve-duplicate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xử lý dòng chuyển khoản trùng: ghi có phần chuyển trùng vào ví khách' })
  resolveDuplicate(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(resolveDuplicateItemSchema)) dto: ResolveDuplicateItemInput,
  ) {
    return this.reconciliation.resolveDuplicate(user, id, dto);
  }
}
