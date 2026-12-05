import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CampaignClosingService } from './campaign-closing.service';
import { CampaignGoodsService } from './campaign-goods.service';
import { CampaignStageService } from './campaign-stage.service';
import {
  type AddCampaignLinesInput,
  addCampaignLinesSchema,
  type AdminCampaignQueryInput,
  adminCampaignQuerySchema,
  type AdvanceCampaignInput,
  advanceCampaignSchema,
  type CancelCampaignInput,
  cancelCampaignSchema,
  type CloseCampaignInput,
  closeCampaignSchema,
  type CreateCampaignInput,
  createCampaignSchema,
  type PreviewEconomicsInput,
  previewEconomicsSchema,
  type ReceiveGoodsInput,
  receiveGoodsSchema,
  type UpdateCampaignInput,
  updateCampaignSchema,
} from './campaigns.dto';
import { CampaignsService } from './campaigns.service';

// P4.29 — admin/sales campaign management: create, edit, lines, publish and
// the P4.30 economics preview. Sales and admins run the lot; money approvals
// (payment proof, lot cancel/refund) stay with admin_finance.
// P4.34 — stage advance + cancel; P4.35 — goods intake and stock reads.
@ApiTags('admin')
@Roles(Role.Admin, Role.Sales)
@Controller('admin/campaigns')
export class AdminCampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly closing: CampaignClosingService,
    private readonly stages: CampaignStageService,
    private readonly goods: CampaignGoodsService,
  ) {}

  @Roles(Role.Admin, Role.Sales, Role.Inspector)
  @Get()
  @ApiOperation({ summary: 'Danh sách lô mua hộ (gồm nháp/đã hủy; sales chỉ thấy lô của mình)' })
  listAdmin(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(adminCampaignQuerySchema)) query: AdminCampaignQueryInput,
  ) {
    return this.campaigns.listAdmin(actor, query);
  }

  @Roles(Role.Admin, Role.Sales, Role.Inspector)
  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết lô mua hộ cho admin/sales/inspector (F47, F48, F52)' })
  detailAdmin(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.campaigns.getAdminDetail(actor, id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Tạo lô mua hộ ở trạng thái nháp (kèm hàng, rủi ro, khảo sát)' })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createCampaignSchema)) body: CreateCampaignInput,
  ) {
    return this.campaigns.create(actor, body);
  }

  @Post('preview-economics')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xem trước công thức kinh tế theo tham số nhập tay (không lưu)' })
  previewEconomics(
    @Body(new ZodValidationPipe(previewEconomicsSchema)) body: PreviewEconomicsInput,
  ) {
    return this.campaigns.preview(body);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Sửa lô; chặn sửa giá sau khi có người tham gia' })
  update(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCampaignSchema)) body: UpdateCampaignInput,
  ) {
    return this.campaigns.update(actor, id, body);
  }

  @Post(':id/lines')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Thêm/cập nhật danh sách hàng của lô (trước khi có người tham gia)' })
  addLines(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addCampaignLinesSchema)) body: AddCampaignLinesInput,
  ) {
    return this.campaigns.addLines(actor, id, body);
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Công bố lô (nháp -> công khai)' })
  publish(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.campaigns.publish(actor, id);
  }

  // P4.33 — closing money is involved, so finance/admin_super only.
  @Roles(Role.Admin)
  @AdminGroups('admin_finance', 'admin_super')
  @RequireIdempotency()
  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chốt đợt: đủ ngưỡng -> sản xuất, thiếu ngưỡng -> hủy lô + hoàn tiền' })
  close(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(closeCampaignSchema)) body: CloseCampaignInput,
  ) {
    return this.closing.close(actor, id, body);
  }

  // P4.34 — one step of the 7-stage machine. The step table decides the role,
  // so sales / inspector / supplier can call it; the service refuses a step
  // their role does not own.
  @Roles(Role.Admin, Role.Sales, Role.Inspector, Role.Supplier)
  @Post(':id/advance')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đưa lô sang giai đoạn kế tiếp (kèm báo cáo tiến độ)' })
  advance(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(advanceCampaignSchema)) body: AdvanceCampaignInput,
  ) {
    return this.stages.advance(actor, id, body);
  }

  // P4.34 — cancel from any stage before distribution; refunds are posted here.
  @Roles(Role.Admin)
  @AdminGroups('admin_finance', 'admin_super')
  @RequireIdempotency()
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hủy lô ở bất kỳ giai đoạn nào còn hiệu lực + hoàn tiền' })
  cancel(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelCampaignSchema)) body: CancelCampaignInput,
  ) {
    return this.stages.cancel(actor, id, body);
  }

  // P4.35 — inbound stock. A replayed submit must not double the warehouse.
  @RequireIdempotency()
  @Post(':id/receive-goods')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ghi nhận hàng nhập kho cho lô (theo từng mã hàng)' })
  receiveGoods(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(receiveGoodsSchema)) body: ReceiveGoodsInput,
  ) {
    return this.goods.receive(actor, id, body);
  }

  @Get(':id/inventory')
  @ApiOperation({ summary: 'Tồn kho của lô: kế hoạch / nhập / đã chia / đã giao / CVC giữ' })
  inventory(@Param('id') id: string) {
    return this.goods.inventoryView(id);
  }
}
