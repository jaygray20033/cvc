import { Role } from '@cvc/shared';
import { Body, Controller, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CampaignClosingService } from './campaign-closing.service';
import {
  AddCampaignLinesInput,
  addCampaignLinesSchema,
  CloseCampaignInput,
  closeCampaignSchema,
  CreateCampaignInput,
  createCampaignSchema,
  PreviewEconomicsInput,
  previewEconomicsSchema,
  UpdateCampaignInput,
  updateCampaignSchema,
} from './campaigns.dto';
import { CampaignsService } from './campaigns.service';

// P4.29 — admin/sales campaign management: create, edit, lines, publish and
// the P4.30 economics preview. Sales and admins run the lot; money approvals
// (payment proof, lot cancel/refund) stay with admin_finance.
@ApiTags('admin')
@Roles(Role.Admin, Role.Sales)
@Controller('admin/campaigns')
export class AdminCampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly closing: CampaignClosingService,
  ) {}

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
}
