import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { RequireKyc } from '../common/decorators/require-kyc.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { FilesService } from '../files/files.service';
import { CampaignStageService } from './campaign-stage.service';
import {
  type JoinCampaignInput,
  joinCampaignSchema,
  type ListCampaignsQueryInput,
  listCampaignsQuerySchema,
  type QuoteCampaignInput,
  quoteCampaignSchema,
} from './campaigns.dto';
import { CampaignsService } from './campaigns.service';

// P4.29/P4.30 — public campaign reads. Draft campaigns are never exposed.
// P4.31 — quote + join: joining needs a verified identity and a replay key.
// P4.34 — the lot timeline is public progress information.
@ApiTags('campaigns')
@Controller('campaigns')
export class PublicCampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly stages: CampaignStageService,
    private readonly files: FilesService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Danh sách lô đang công khai' })
  list(@Query(new ZodValidationPipe(listCampaignsQuerySchema)) query: ListCampaignsQueryInput) {
    return this.campaigns.listPublic(query);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post(':id/quote')
  @ApiOperation({ summary: 'Nhập số tiền -> số đơn vị nguyên mua được, phần dư, tổng thanh toán' })
  quote(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(quoteCampaignSchema)) body: QuoteCampaignInput,
  ) {
    return this.campaigns.quote(id, body);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết lô công khai + phân tích kinh tế + cảnh báo rủi ro' })
  detail(@Param('id') id: string) {
    return this.campaigns.detailPublic(id);
  }

  @Public()
  @Get(':id/economics')
  @ApiOperation({ summary: 'Breakdown kinh tế của lô (dự kiến, VND) + cảnh báo rủi ro' })
  economics(@Param('id') id: string) {
    return this.campaigns.economicsPublic(id);
  }

  @Public()
  @Get(':id/timeline')
  @ApiOperation({ summary: 'Tiến độ 7 giai đoạn của lô + báo cáo từng bước' })
  timeline(@Param('id') id: string) {
    return this.stages.timeline(id);
  }

  @Roles()
  @Get(':id/reports/:fileId/download')
  @ApiOperation({ summary: 'Tải ảnh/video báo cáo tiến độ của lô (người tham gia)' })
  downloadReport(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
  ) {
    return this.files.downloadCampaignReport(user, id, fileId);
  }

  @Roles()
  @RequireKyc('BASIC')
  @RequireIdempotency()
  @Post(':id/participations')
  @ApiOperation({ summary: 'Đăng ký mua lô theo số tiền (giữ hạn mức, chờ ký + thanh toán)' })
  join(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(joinCampaignSchema)) body: JoinCampaignInput,
  ) {
    return this.campaigns.join(user, id, body);
  }
}
