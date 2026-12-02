import { Role } from '@cvc/shared';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AddFundingDocumentsInput,
  addFundingDocumentsSchema,
  type CreateFundingApplicationInput,
  createFundingApplicationSchema,
  type ListFundingApplicationsQueryInput,
  listFundingApplicationsQuerySchema,
} from './funding.dto';
import { FundingService } from './funding.service';

// P4.50 — applicant side. Businesses (buyers/suppliers) submit a funding
// referral request and can only read their own applications. CVC is not a
// credit institution; the stored disclaimer is returned with every record.
@ApiTags('funding')
@Roles(Role.Buyer, Role.Supplier)
@Controller('funding')
export class FundingController {
  constructor(private readonly funding: FundingService) {}

  @Post('applications')
  @ApiOperation({
    summary: 'Gửi hồ sơ hỗ trợ tiếp cận vốn (kèm tài liệu; CVC không phải tổ chức cấp tín dụng)',
  })
  create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createFundingApplicationSchema))
    body: CreateFundingApplicationInput,
  ) {
    return this.funding.create(actor, body);
  }

  @Get('applications')
  @ApiOperation({ summary: 'Danh sách hồ sơ hỗ trợ vốn của tôi (?status=&page=&limit=)' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Query(new ZodValidationPipe(listFundingApplicationsQuerySchema))
    query: ListFundingApplicationsQueryInput,
  ) {
    return this.funding.listMine(actor, query);
  }

  @Get('applications/:id')
  @ApiOperation({ summary: 'Chi tiết hồ sơ + văn bản miễn trừ + tài liệu + lịch sử trạng thái' })
  detail(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.funding.detail(actor, id);
  }

  @Post('applications/:id/documents')
  @ApiOperation({ summary: 'Bổ sung tài liệu khi hồ sơ cần bổ sung (tự chuyển lại REVIEWING)' })
  addDocuments(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addFundingDocumentsSchema)) body: AddFundingDocumentsInput,
  ) {
    return this.funding.addDocuments(actor, id, body);
  }
}
