import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AdminListFundingApplicationsQueryInput,
  adminListFundingApplicationsQuerySchema,
  type DecideFundingApplicationInput,
  decideFundingApplicationSchema,
  type ForwardFundingApplicationInput,
  forwardFundingApplicationSchema,
  type ReviewFundingApplicationInput,
  reviewFundingApplicationSchema,
} from './funding.dto';
import { FundingService } from './funding.service';

// P4.50 — admin queue. Ops/super review the file and forward it to an
// appraisal partner; the decision route records the partner's outcome. CVC
// never commits funding itself.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_ops', 'admin_super')
@Controller('admin/funding')
export class AdminFundingController {
  constructor(private readonly funding: FundingService) {}

  @Get('applications')
  @ApiOperation({
    summary: 'Hàng đợi hồ sơ hỗ trợ vốn (?status=&userId=&q=&page=&limit=)',
  })
  list(
    @Query(new ZodValidationPipe(adminListFundingApplicationsQuerySchema))
    query: AdminListFundingApplicationsQueryInput,
  ) {
    return this.funding.listAdmin(query);
  }

  @Get('applications/:id')
  @ApiOperation({ summary: 'Chi tiết hồ sơ hỗ trợ vốn cho admin' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.funding.detail(actor, id);
  }

  @Post('applications/:id/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đánh dấu đang thẩm định hoặc yêu cầu bổ sung tài liệu' })
  review(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewFundingApplicationSchema))
    body: ReviewFundingApplicationInput,
  ) {
    return this.funding.review(actor, id, body);
  }

  @Post('applications/:id/forward')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chuyển hồ sơ cho bên thẩm định (CVC không cam kết cấp vốn)' })
  forward(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(forwardFundingApplicationSchema))
    body: ForwardFundingApplicationInput,
  ) {
    return this.funding.forward(actor, id, body);
  }

  @Post('applications/:id/decision')
  @HttpCode(HttpStatus.OK)
  @AdminGroups('admin_ops', 'admin_finance', 'admin_super')
  @ApiOperation({ summary: 'Ghi nhận quyết định của bên thẩm định (approved/declined)' })
  decision(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(decideFundingApplicationSchema))
    body: DecideFundingApplicationInput,
  ) {
    return this.funding.decide(actor, id, body);
  }
}
