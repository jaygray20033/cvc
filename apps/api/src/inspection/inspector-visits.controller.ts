import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AttachInspectionPhotoInput,
  attachInspectionPhotoSchema,
  type CreateVisitInput,
  createVisitSchema,
  type ListVisitsQueryInput,
  listVisitsQuerySchema,
  type SubmitInspectionCountsInput,
  submitInspectionCountsSchema,
} from './inspection.dto';
import { InspectionVisitsService } from './inspection-visits.service';

// P4.46 — mobile-friendly inspector flow: open a visit, submit counted stock,
// attach compressed photos and read the discrepancy report. Photos are served
// through an authorised presign route, never a public file URL.
@ApiTags('inspection')
@Roles(Role.Inspector, Role.Admin, Role.Sales)
@Controller('inspector/visits')
export class InspectorVisitsController {
  constructor(private readonly visits: InspectionVisitsService) {}

  @Post()
  @ApiOperation({ summary: 'Mở phiên kiểm tra thực địa tại điểm bán' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createVisitSchema)) body: CreateVisitInput,
  ) {
    return this.visits.createVisit(actor, body);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách phiên kiểm tra thực địa' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listVisitsQuerySchema)) query: ListVisitsQueryInput,
  ) {
    return this.visits.listVisits(actor, query);
  }

  @Get('lots')
  @ApiOperation({ summary: 'Danh sách lô hàng (InventoryLot) tại điểm bán hoặc chiến dịch (F48)' })
  listLots(@Query('storeId') storeId?: string, @Query('campaignId') campaignId?: string) {
    return this.visits.listInspectableLots({ storeId, campaignId });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết phiên kiểm tra + báo cáo chênh lệch' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.visits.detail(actor, id);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/counts')
  @ApiOperation({ summary: 'Gửi tồn kiểm đếm thực tế, so với tồn hệ thống' })
  counts(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitInspectionCountsSchema))
    body: SubmitInspectionCountsInput,
  ) {
    return this.visits.submitCounts(actor, id, body);
  }

  @Post(':id/photos')
  @ApiOperation({ summary: 'Gắn ảnh (đã nén ở máy khách) vào phiên kiểm tra' })
  photo(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(attachInspectionPhotoSchema))
    body: AttachInspectionPhotoInput,
  ) {
    return this.visits.attachPhoto(actor, id, body);
  }

  @Get(':id/photos/:photoId/download')
  @ApiOperation({ summary: 'Tải ảnh kiểm tra có kiểm soát truy cập' })
  downloadPhoto(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Param('photoId') photoId: string,
  ) {
    return this.visits.downloadPhoto(actor, id, photoId);
  }
}
