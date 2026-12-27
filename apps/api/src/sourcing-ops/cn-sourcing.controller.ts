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
import {
  type CnAskClarificationInput,
  cnAskClarificationSchema,
  type CnSaveProgressInput,
  cnSaveProgressSchema,
  type CnSourcingQueueQueryInput,
  cnSourcingQueueQuerySchema,
  type CnSubmitResultsInput,
  cnSubmitResultsSchema,
  type CnWarehouseSupplierSearchInput,
  cnWarehouseSupplierSearchSchema,
} from './cn-sourcing.dto';
import { CnSourcingService } from './cn-sourcing.service';
import { RfqTranslationService } from './rfq-translation.service';
import { WarehouseAccessInterceptor } from './warehouse-access';

// H5.3 — China 9-Industry Sourcing Team Portal API (`/api/v1/staff/cn-sourcing`).
// Strictly scoped to `CN_SOURCING` (own assigned CN01..CN09 teams), `CN_SOURCING_LEAD`
// and `Admin`; returns zero customer PII (`CN_SOURCING_TASK_SELECT`).
@UseInterceptors(WarehouseAccessInterceptor)
@ApiTags('staff-cn-sourcing')
@Roles(Role.Admin, Role.Sales)
@UseGuards(ActiveSourcingGuard)
@Controller('staff/cn-sourcing')
export class CnSourcingController {
  constructor(
    private readonly cnSourcing: CnSourcingService,
    private readonly translation: RfqTranslationService,
  ) {}

  @Post(':taskId/translate')
  @HttpCode(200)
  async translate(@CurrentUser() user: AccessPayload, @Param('taskId') taskId: string) {
    const id = await this.cnSourcing.authorizeTechnicalTask(user, taskId);
    const {
      task: { requirement: r },
    } = await this.cnSourcing.getTaskDetail(user, taskId);
    return this.translation.suggest(id, {
      normalizedProductNameVi: r.productNameVi,
      normalizedProductNameZh: r.productNameZh,
      normalizedSpecs: r.specifications,
      internalNotesForCn: r.technicalNotesForCn,
    });
  }

  @Get()
  @ApiOperation({
    summary: '中国寻源工作台队列与统计 (CN01–CN09) / Hàng đợi Đội Tìm nguồn Trung Quốc theo ngành',
  })
  getDashboardAndQueue(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(cnSourcingQueueQuerySchema)) query: CnSourcingQueueQueryInput,
  ) {
    return this.cnSourcing.getDashboardAndQueue(user, query);
  }

  @Get('suppliers')
  @ApiOperation({
    summary:
      '检索已入驻及外部供应商 / Tra cứu NCC theo id, q, province, account hoặc đối chiếu chính xác identityName, identityCode',
  })
  searchWarehouseSuppliers(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(cnWarehouseSupplierSearchSchema))
    query: CnWarehouseSupplierSearchInput,
  ) {
    return this.cnSourcing.searchWarehouseSuppliers(user, query);
  }

  @Get(':taskId')
  @ApiOperation({
    summary:
      '寻源任务详情、31省产业带推荐与工厂询盘模板 / Chi tiết nhiệm vụ tìm nguồn & bộ công cụ cụm công nghiệp TQ',
  })
  getTaskDetail(@CurrentUser() user: AccessPayload, @Param('taskId') taskId: string) {
    return this.cnSourcing.getTaskDetail(user, taskId);
  }

  @Post(':taskId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      '接单处理（独立记录接单时间）/ Nhận xử lý yêu cầu tìm nguồn (ghi acceptedAt độc lập dispatchedAt)',
  })
  acceptTask(@CurrentUser() user: AccessPayload, @Param('taskId') taskId: string) {
    return this.cnSourcing.acceptTask(user, taskId);
  }

  @Post(':taskId/clarifications')
  @ApiOperation({
    summary: '向越南团队提问澄清参数 / Gửi câu hỏi làm rõ thông số về bộ phận Việt Nam',
  })
  askClarificationToVn(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(cnAskClarificationSchema)) body: CnAskClarificationInput,
  ) {
    return this.cnSourcing.askClarificationToVn(user, taskId, body);
  }

  @Patch(':taskId/progress')
  @ApiOperation({
    summary: '保存草稿并核算各方案进度 / Lưu nháp và kiểm tra tiến độ A–D từng phương án',
  })
  saveProgress(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(cnSaveProgressSchema.required({ expectedVersion: true })))
    body: CnSaveProgressInput,
  ) {
    return this.cnSourcing.saveProgress(user, taskId, body);
  }

  @Post(':taskId/submit-results')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      '提交企业资料、实际参数、产品图片、询价渠道、阶梯报价及交货和付款条件 / Gửi hồ sơ, sản phẩm đã xác nhận, ảnh, nguồn và báo giá CNY còn hạn, đủ MOQ, khớp bậc số lượng, kèm điều kiện giao, thanh toán sơ bộ, mẫu, đóng gói, chứng từ và sáu xác nhận nội bộ từng phương án. Chỉ gửi options đã chọn. remainingDraft giữ các thẻ chưa gửi để tiếp tục nhập. Nguồn và ghi chú chỉ dùng nội bộ.',
  })
  submitResultsToVn(
    @CurrentUser() user: AccessPayload,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(cnSubmitResultsSchema.refine((x) => !!x.expectedVersion)))
    body: CnSubmitResultsInput,
  ) {
    return this.cnSourcing.submitResultsToVn(user, taskId, body);
  }
}
