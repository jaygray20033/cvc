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

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateReportExportInput,
  createReportExportSchema,
  type HubReportQueryInput,
  hubReportQuerySchema,
  type ReportType,
  reportTypeSchema,
} from './report-hub.dto';
import { ReportHubService } from './report-hub.service';

// P4.53 — role-based reports and background exports.
//
// Declared as @Roles() (any authenticated) because the report type decides the
// role: the service checks the active role and, for admin reports, the
// admin_* group rows in the DB. A buyer token calling an admin report gets 403.
@ApiTags('reports')
@Roles()
@Controller('reports')
export class ReportHubController {
  constructor(private readonly hub: ReportHubService) {}

  // Static `exports` routes are declared before `:type` so they are not
  // swallowed by the report type parameter.
  @Get('exports')
  @ApiOperation({ summary: 'Danh sách bản xuất báo cáo của tôi' })
  listExports(@CurrentUser() actor: AccessPayload) {
    return this.hub.listExports(actor);
  }

  @Get('exports/:id/download')
  @ApiOperation({ summary: 'Tải bản xuất báo cáo (chỉ người tạo)' })
  async download(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.hub.downloadExport(actor, id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Content-Length', String(file.body.length));
    res.send(file.body);
  }

  @Get('exports/:id')
  @ApiOperation({ summary: 'Trạng thái một bản xuất báo cáo của tôi' })
  exportStatus(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.hub.exportStatus(actor, id);
  }

  @Get(':type')
  @ApiOperation({
    summary:
      'Báo cáo theo vai trò: customer|buyer|retailer|supplier|admin-overview|admin-finance|admin-operations (?from=&to=&refresh=true)',
  })
  report(
    @CurrentUser() actor: AccessPayload,
    @Param('type', new ZodValidationPipe(reportTypeSchema)) type: ReportType,
    @Query(new ZodValidationPipe(hubReportQuerySchema)) query: HubReportQueryInput,
  ) {
    return this.hub.report(actor, type, query);
  }

  @Post(':type/export')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Tạo bản xuất Excel/PDF chạy nền cho báo cáo (?from=&to=, body { format })',
  })
  createExport(
    @CurrentUser() actor: AccessPayload,
    @Param('type', new ZodValidationPipe(reportTypeSchema)) type: ReportType,
    @Body(new ZodValidationPipe(createReportExportSchema)) body: CreateReportExportInput,
  ) {
    return this.hub.createExport(actor, type, body);
  }
}
