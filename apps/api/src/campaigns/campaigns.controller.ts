import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ListCampaignsQueryInput, listCampaignsQuerySchema } from './campaigns.dto';
import { CampaignsService } from './campaigns.service';

// P4.29/P4.30 — public campaign reads. Draft campaigns are never exposed.
@ApiTags('campaigns')
@Controller('campaigns')
export class PublicCampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Danh sách lô đang công khai' })
  list(@Query(new ZodValidationPipe(listCampaignsQuerySchema)) query: ListCampaignsQueryInput) {
    return this.campaigns.listPublic(query);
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
}
