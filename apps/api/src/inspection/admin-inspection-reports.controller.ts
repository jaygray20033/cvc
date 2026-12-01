import { Role } from '@cvc/shared';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ListInspectionReportsQueryInput,
  listInspectionReportsQuerySchema,
} from './inspection.dto';
import { InspectionVisitsService } from './inspection-visits.service';

// P4.46 — operations queue of every field-inspection discrepancy report.
@ApiTags('admin')
@Roles(Role.Admin, Role.Sales)
@Controller('admin/inspection-reports')
export class AdminInspectionReportsController {
  constructor(private readonly visits: InspectionVisitsService) {}

  @Get()
  @ApiOperation({ summary: 'Báo cáo chênh lệch kiểm tra thực địa toàn hệ thống' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listInspectionReportsQuerySchema))
    query: ListInspectionReportsQueryInput,
  ) {
    return this.visits.listReports(actor, query);
  }
}
