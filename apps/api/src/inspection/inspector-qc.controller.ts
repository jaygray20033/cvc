import { Role } from '@cvc/shared';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateQcReportInput,
  createQcReportSchema,
  type ListQcChecklistsQueryInput,
  listQcChecklistsQuerySchema,
  type ListQcReportsQueryInput,
  listQcReportsQuerySchema,
} from './inspection.dto';
import { QcService } from './qc.service';

// P4.47 — inspector submits a per-item QC report (photos/videos + defects).
// A failed report blocks campaign QC -> SHIPPING until a passing retest.
@ApiTags('inspection')
@Roles(Role.Inspector, Role.Admin)
@Controller('inspector/qc-reports')
export class InspectorQcController {
  constructor(private readonly qc: QcService) {}

  @Get('checklists')
  @ApiOperation({ summary: 'Mẫu checklist QC theo ngành hàng' })
  checklists(
    @Query(new ZodValidationPipe(listQcChecklistsQuerySchema)) query: ListQcChecklistsQueryInput,
  ) {
    return this.qc.listChecklists(query);
  }

  @Post()
  @ApiOperation({ summary: 'Gửi báo cáo QC lô/đơn: kết quả từng mục, ảnh/video, lỗi' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createQcReportSchema)) body: CreateQcReportInput,
  ) {
    return this.qc.createReport(actor, body);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách báo cáo QC' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listQcReportsQuerySchema)) query: ListQcReportsQueryInput,
  ) {
    return this.qc.listReports(actor, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết báo cáo QC + quyết định xử lý lỗi' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.qc.detail(actor, id);
  }

  @Get(':id/media/:mediaId/download')
  @ApiOperation({ summary: 'Tải ảnh/video QC có kiểm soát truy cập' })
  downloadMedia(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Param('mediaId') mediaId: string,
  ) {
    return this.qc.downloadMedia(actor, id, mediaId);
  }
}
