import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateQcChecklistInput,
  createQcChecklistSchema,
  type ListQcChecklistsQueryInput,
  listQcChecklistsQuerySchema,
  type ListQcReportsQueryInput,
  listQcReportsQuerySchema,
  type QcDecisionInput,
  qcDecisionSchema,
} from './inspection.dto';
import { QcService } from './qc.service';

// P4.47 — admin records the failure-handling decision (remedy / discount /
// reject lot / compensation) and manages category-aware checklist templates.
@ApiTags('admin')
@Roles(Role.Admin)
@Controller('admin')
export class AdminQcController {
  constructor(private readonly qc: QcService) {}

  @Get('qc-reports')
  @ApiOperation({ summary: 'Danh sách báo cáo QC toàn hệ thống' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listQcReportsQuerySchema)) query: ListQcReportsQueryInput,
  ) {
    return this.qc.listReports(actor, query);
  }

  @Get('qc-reports/:id')
  @ApiOperation({ summary: 'Chi tiết báo cáo QC' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.qc.detail(actor, id);
  }

  @HttpCode(HttpStatus.OK)
  @Post('qc-reports/:id/decision')
  @ApiOperation({
    summary: 'Quyết định xử lý lỗi QC: khắc phục, giảm giá, từ chối lô, bồi hoàn',
  })
  decide(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(qcDecisionSchema)) body: QcDecisionInput,
  ) {
    return this.qc.decide(actor, id, body);
  }

  @Get('qc-checklists')
  @ApiOperation({ summary: 'Mẫu checklist QC theo ngành hàng' })
  checklists(
    @Query(new ZodValidationPipe(listQcChecklistsQuerySchema)) query: ListQcChecklistsQueryInput,
  ) {
    return this.qc.listChecklists(query);
  }

  @Post('qc-checklists')
  @ApiOperation({ summary: 'Tạo mẫu checklist QC theo ngành hàng' })
  createChecklist(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createQcChecklistSchema)) body: CreateQcChecklistInput,
  ) {
    return this.qc.createChecklist(actor, body);
  }
}
