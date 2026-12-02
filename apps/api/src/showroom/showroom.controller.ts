import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CancelShowroomVisitInput,
  cancelShowroomVisitSchema,
  type CreateShowroomVisitInput,
  createShowroomVisitSchema,
  type ListShowroomSlotsQueryInput,
  listShowroomSlotsQuerySchema,
  type ListShowroomVisitsQueryInput,
  listShowroomVisitsQuerySchema,
} from './showroom.dto';
import { ShowroomService } from './showroom.service';

// P4.51 — user-facing showroom booking. Any authenticated account may book;
// a user only ever sees their own visits (bookerId scope).
@ApiTags('showroom')
@Roles()
@Controller('showroom')
export class ShowroomController {
  constructor(private readonly showroom: ShowroomService) {}

  @Get('slots')
  @ApiOperation({
    summary: 'Khung giờ tham quan còn chỗ (?date=YYYY-MM-DD&storeId=)',
  })
  slots(
    @Query(new ZodValidationPipe(listShowroomSlotsQuerySchema)) query: ListShowroomSlotsQueryInput,
  ) {
    return this.showroom.listSlots(query);
  }

  @Post('visits')
  @ApiOperation({ summary: 'Đặt lịch tham quan showroom (chặn khung đã đầy)' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createShowroomVisitSchema)) body: CreateShowroomVisitInput,
  ) {
    return this.showroom.create(actor, body);
  }

  @Get('visits')
  @ApiOperation({ summary: 'Danh sách lịch tham quan của tôi (?status=&page=&limit=)' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listShowroomVisitsQuerySchema))
    query: ListShowroomVisitsQueryInput,
  ) {
    return this.showroom.listMine(actor, query);
  }

  @Get('visits/:id')
  @ApiOperation({ summary: 'Chi tiết lịch tham quan của tôi' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.showroom.detailMine(actor, id);
  }

  @Post('visits/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tự hủy lịch tham quan của tôi' })
  cancel(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelShowroomVisitSchema)) body: CancelShowroomVisitInput,
  ) {
    return this.showroom.cancelMine(actor, id, body);
  }
}
