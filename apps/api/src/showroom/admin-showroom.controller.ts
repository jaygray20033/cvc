import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AdminListShowroomVisitsQueryInput,
  adminListShowroomVisitsQuerySchema,
  type CancelShowroomVisitInput,
  cancelShowroomVisitSchema,
  type RescheduleShowroomVisitInput,
  rescheduleShowroomVisitSchema,
} from './showroom.dto';
import { ShowroomService } from './showroom.service';

// P4.51 — staff queue for showroom visits. Ops/super confirm, move or cancel a
// booking; every change is audited and notifies the booker.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_ops', 'admin_super')
@Controller('admin/showroom')
export class AdminShowroomController {
  constructor(private readonly showroom: ShowroomService) {}

  @Get('visits')
  @ApiOperation({ summary: 'Hàng đợi lịch tham quan (?status=&date=&storeId=&bookerId=)' })
  list(
    @Query(new ZodValidationPipe(adminListShowroomVisitsQuerySchema))
    query: AdminListShowroomVisitsQueryInput,
  ) {
    return this.showroom.listAdmin(query);
  }

  @Get('visits/:id')
  @ApiOperation({ summary: 'Chi tiết lịch tham quan cho admin' })
  detail(@Param('id') id: string) {
    return this.showroom.detailAdmin(id);
  }

  @Post('visits/:id/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Duyệt lịch tham quan' })
  confirm(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.showroom.confirm(actor, id);
  }

  @Post('visits/:id/reschedule')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đổi khung giờ tham quan (kiểm tra lại sức chứa)' })
  reschedule(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rescheduleShowroomVisitSchema))
    body: RescheduleShowroomVisitInput,
  ) {
    return this.showroom.reschedule(actor, id, body);
  }

  @Post('visits/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hủy lịch tham quan' })
  cancel(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelShowroomVisitSchema)) body: CancelShowroomVisitInput,
  ) {
    return this.showroom.cancel(actor, id, body);
  }
}
