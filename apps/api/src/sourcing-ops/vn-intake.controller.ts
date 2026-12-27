import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ActiveSourcingGuard } from './active-sourcing.guard';
import { RfqTranslationService } from './rfq-translation.service';
import {
  type AddCustomerContactLogInput,
  addCustomerContactLogSchema,
  type ApprovalInput,
  approvalSchema,
  type ApproveUpdateInput,
  approveUpdateSchema,
  type DispatchToCnInput,
  dispatchToCnSchema,
  promoteContactFileSchema,
  type PublishOptionsInput,
  publishOptionsSchema,
  type ReassignVnIntakeInput,
  reassignVnIntakeSchema,
  type SendUpdateInput,
  sendUpdateSchema,
  type UpdateDraftInput,
  updateDraftSchema,
  type UpdateVnIntakeSheetInput,
  updateVnIntakeSheetSchema,
  type VnIntakeQueueQueryInput,
  vnIntakeQueueQuerySchema,
  type VnReplyClarificationInput,
  vnReplyClarificationSchema,
} from './vn-intake.dto';
import { VnIntakeService } from './vn-intake.service';
import { RequireWarehouse, WarehouseAccessInterceptor } from './warehouse-access';

// H5.2 — Vietnam Intake Portal API (`/api/v1/staff/vn-intake`).
// Restricted to Sales/VN Intake & Admin; CN-only staff are blocked by
// `SourcingDataSeparationService.assertVnIntakeOrAdmin`.
@UseInterceptors(WarehouseAccessInterceptor)
@ApiTags('staff-vn-intake')
@Roles(Role.Admin, Role.Sales)
@UseGuards(ActiveSourcingGuard)
@Controller('staff/vn-intake')
export class VnIntakeController {
  constructor(
    private readonly vnIntake: VnIntakeService,
    private readonly translation?: RfqTranslationService,
  ) {}

  @Post(':requestId/translate')
  @HttpCode(200)
  async translate(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(
      new ZodValidationPipe(
        updateVnIntakeSheetSchema
          .pick({
            normalizedProductNameVi: true,
            normalizedProductNameZh: true,
            normalizedSpecs: true,
            internalNotesForCn: true,
          })
          .strict(),
      ),
    )
    body: UpdateVnIntakeSheetInput,
  ) {
    await this.vnIntake.authorizeTechnicalReview(user, requestId);
    return this.translation!.suggest(requestId, body, body.internalNotesForCn === undefined);
  }

  @Get()
  @ApiOperation({
    summary: 'Bảng điều khiển đầu ca 6 KPI & hàng đợi tiếp nhận Việt Nam theo SLA 48h',
  })
  getDashboardAndQueue(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(vnIntakeQueueQuerySchema)) query: VnIntakeQueueQueryInput,
  ) {
    return this.vnIntake.getDashboardAndQueue(user, query);
  }

  @Get('categories')
  @ApiOperation({
    summary: 'Danh mục 40 ngành hàng chuẩn & ánh xạ 9 đội tìm nguồn Trung Quốc (CN01–CN09)',
  })
  listCategoriesAndTeams(@CurrentUser() user: AccessPayload) {
    return this.vnIntake.listCategoriesAndTeams(user);
  }

  @Get('staff')
  @ApiOperation({
    summary: 'Danh sách nhân viên tiếp nhận Việt Nam kèm số phiếu đang phụ trách',
  })
  listVnIntakeStaff(@CurrentUser() user: AccessPayload) {
    return this.vnIntake.listVnIntakeStaff(user);
  }

  @Get(':requestId')
  @ApiOperation({
    summary:
      'Chi tiết xử lý phiếu 2 cột (Phiếu gốc khách gửi chỉ đọc + Phiếu chuẩn hóa nội bộ, gợi ý kho NDT & checklist 4 mục)',
  })
  getSheetDetail(@CurrentUser() user: AccessPayload, @Param('requestId') requestId: string) {
    return this.vnIntake.getSheetDetail(user, requestId);
  }

  @RequireWarehouse('costs')
  @Get(':requestId/proposal-history')
  @ApiOperation({ summary: 'Tra cứu các bảng và phiên bản NCC đã gửi khách' })
  history(@CurrentUser() user: AccessPayload, @Param('requestId') requestId: string) {
    return this.vnIntake.proposalHistory(user, requestId);
  }

  @RequireWarehouse('costs')
  @Get(':requestId/proposal-candidates')
  candidates(@CurrentUser() user: AccessPayload, @Param('requestId') requestId: string) {
    return this.vnIntake.proposalCandidates(user, requestId);
  }

  @RequireWarehouse('costs')
  @Post(':requestId/proposal-update-approvals')
  @ApiOperation({ summary: 'Duyệt riêng bản cập nhật của một NCC và giữ ở trạng thái chờ gửi' })
  approveUpdate(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(approveUpdateSchema)) input: ApproveUpdateInput,
  ) {
    return this.vnIntake.saveOfferReview(user, requestId, input);
  }
  @RequireWarehouse('costs')
  @Post(':requestId/proposal-updates')
  @ApiOperation({ summary: 'Xác nhận gửi đúng bản cập nhật đã duyệt của một NCC' })
  sendUpdate(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(sendUpdateSchema)) input: SendUpdateInput,
  ) {
    return this.vnIntake.publishOptions(user, requestId, input);
  }
  @RequireWarehouse('costs')
  @Post(':requestId/proposal-update-drafts')
  @ApiOperation({ summary: 'Lưu nháp đối chiếu bản TQ mới với phương án đã gửi khách' })
  saveUpdateDraft(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(updateDraftSchema)) input: UpdateDraftInput,
  ) {
    return this.vnIntake.saveOfferReview(user, requestId, input);
  }
  @RequireWarehouse('costs')
  @Post(':requestId/proposal-approvals')
  @ApiOperation({ summary: 'Duyệt bốn mục của một phương án nội bộ, chưa gửi khách' })
  approve(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(approvalSchema)) input: ApprovalInput,
  ) {
    return this.vnIntake.approveOption(user, requestId, input);
  }
  @RequireWarehouse('costs')
  @Post(':requestId/proposal-preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Xem trước bảng phương án và lấy previewVersion để xác nhận gửi' })
  preview(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(publishOptionsSchema)) input: PublishOptionsInput,
  ) {
    return this.vnIntake.previewOptions(user, requestId, input);
  }
  @RequireWarehouse('costs')
  @Get(':requestId/proposals')
  @ApiOperation({ summary: 'Xem lại bảng khách đang được phép xem' })
  sent(@CurrentUser() user: AccessPayload, @Param('requestId') requestId: string) {
    return this.vnIntake.sentOptions(user, requestId);
  }
  @RequireWarehouse('costs')
  @Post(':requestId/proposals')
  @ApiOperation({
    summary: 'Gửi thêm phương án đã duyệt cho chủ phiếu theo previewVersion',
  })
  publish(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(publishOptionsSchema)) input: PublishOptionsInput,
  ) {
    return this.vnIntake.publishOptions(user, requestId, input);
  }

  @Post(':requestId/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Nhận xử lý phiếu khóa nguyên tử (409 Conflict nếu đã có nhân viên khác nhận trước)',
  })
  claimSheet(@CurrentUser() user: AccessPayload, @Param('requestId') requestId: string) {
    return this.vnIntake.claimSheet(user, requestId);
  }

  @Post(':requestId/assign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Trưởng nhóm tiếp nhận VN / Admin phân công hoặc chuyển người phụ trách phiếu',
  })
  reassignSheet(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(reassignVnIntakeSchema)) body: ReassignVnIntakeInput,
  ) {
    return this.vnIntake.reassignSheet(user, requestId, body);
  }

  @Patch(':requestId')
  @ApiOperation({
    summary: 'Cập nhật phiếu chuẩn hóa nội bộ, ngành hàng -> CN01..CN09 và checklist 4 mục',
  })
  updateSheet(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(updateVnIntakeSheetSchema.required({ expectedVersion: true })))
    body: UpdateVnIntakeSheetInput,
  ) {
    return this.vnIntake.updateSheet(user, requestId, body);
  }

  @Post(':requestId/contact-logs/:logId/files/:id/add')
  @ApiOperation({ summary: 'Đưa tệp từ phản hồi khách vào phiếu nội bộ để chờ duyệt' })
  addContactFile(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Param('logId') logId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(promoteContactFileSchema)) body: { expectedVersion: string },
  ) {
    return this.vnIntake.addContactFile(user, requestId, logId, id, body.expectedVersion);
  }
  @Post(':requestId/contact-logs')
  @ApiOperation({
    summary:
      'Ghi nhật ký liên hệ hỗ trợ khách hàng bổ sung thông tin (Điện thoại / Zalo / Email / Chat web) & tạm dừng/mở lại SLA 48h',
  })
  addContactLog(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(addCustomerContactLogSchema.required({ expectedVersion: true })))
    body: AddCustomerContactLogInput,
  ) {
    return this.vnIntake.addContactLog(user, requestId, body);
  }

  @Post(':requestId/dispatch-cn')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Kiểm tra bắt buộc 5/5 checklist, xuất phiếu song ngữ Việt–Trung ẩn toàn bộ PII khách hàng và chuyển sang Đội Trung Quốc (CN01–CN09)',
  })
  dispatchToCn(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(dispatchToCnSchema.required({ expectedVersion: true })))
    body: DispatchToCnInput,
  ) {
    return this.vnIntake.dispatchToCn(user, requestId, body);
  }

  @Post(':requestId/clarifications')
  @ApiOperation({
    summary:
      'Phản hồi câu hỏi làm rõ thông số từ Đội Trung Quốc (kiểm tra tự động chống rò rỉ PII khách hàng)',
  })
  replyClarificationToCn(
    @CurrentUser() user: AccessPayload,
    @Param('requestId') requestId: string,
    @Body(new ZodValidationPipe(vnReplyClarificationSchema)) body: VnReplyClarificationInput,
  ) {
    return this.vnIntake.replyClarificationToCn(user, requestId, body);
  }
}
