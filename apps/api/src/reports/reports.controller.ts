import { Role } from '@cvc/shared';
import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type PeriodReportInput,
  periodReportSchema,
  type UserStatementReportInput,
  userStatementReportSchema,
} from './reports.dto';
import { type ReportFile, ReportsService } from './reports.service';

// P4.28 - finance period reports. Every figure comes from ledger entries; the
// export is CSV (Excel-compatible), XLSX or PDF.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_finance', 'admin_super')
@Controller('admin/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('cashflow')
  @ApiOperation({
    summary: 'Báo cáo dòng tiền, phí, công nợ NCC, tiền đang giữ (?format=json|csv|xlsx|pdf)',
  })
  async cashflow(
    @Query(new ZodValidationPipe(periodReportSchema)) query: PeriodReportInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const report = await this.reports.cashflow(query);
    if (query.format === 'json') return report;
    return this.send(res, this.reports.exportCashflow(report, query.format));
  }

  @Get('payables')
  @ApiOperation({ summary: 'Báo cáo công nợ nhà cung cấp, tiền đang giữ, doanh thu phí' })
  async payables(
    @Query(new ZodValidationPipe(periodReportSchema)) query: PeriodReportInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const report = await this.reports.payables(query);
    if (query.format === 'json') return report;
    return this.send(res, this.reports.exportPayables(report, query.format));
  }

  @Get('user-statement/:userId')
  @ApiOperation({
    summary: 'Sao kê sổ cái của một người dùng (?from=&to=&format=json|csv|xlsx|pdf)',
  })
  async userStatement(
    @Param('userId') userId: string,
    @Query(new ZodValidationPipe(userStatementReportSchema)) query: UserStatementReportInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const report = await this.reports.userStatement(userId, query);
    if (query.format === 'json') return report;
    return this.send(res, this.reports.exportUserStatement(report, query.format));
  }

  private send(res: Response, file: ReportFile): void {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }
}
