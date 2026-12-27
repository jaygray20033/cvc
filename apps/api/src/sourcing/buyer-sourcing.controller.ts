import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ActiveSourcingGuard } from '../sourcing-ops/active-sourcing.guard';
import { RfqAccessService, type Variant } from '../sourcing-ops/rfq-access.service';
import { variantPipe } from '../sourcing-ops/rfq-files.controller';
import { SourcingDataSeparationService } from '../sourcing-ops/sourcing-data-separation.service';
import { ConciergeService } from './concierge.service';
import { QuoteSelectionService } from './quote-selection.service';
import {
  CreateSourcingRequestInput,
  createSourcingRequestSchema,
  SelectProposalInput,
  selectProposalSchema,
  SelectQuoteInput,
  selectQuoteSchema,
  SourcingRequestQueryInput,
  sourcingRequestQuerySchema,
} from './sourcing-requests.dto';
import { SourcingRequestsService } from './sourcing-requests.service';

// Buyer RFQs (P4.7) + quote comparison/selection (P4.10). A buyer only ever
// touches its own requests.
@ApiTags('sourcing-requests')
@Roles(Role.Buyer)
@UseGuards(ActiveSourcingGuard)
@Controller('sourcing-requests')
export class BuyerSourcingController {
  constructor(
    private readonly requests: SourcingRequestsService,
    private readonly quotes: QuoteSelectionService,
    private readonly concierge: ConciergeService,
    private readonly files: RfqAccessService,
    private readonly sourcingData: SourcingDataSeparationService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Gửi yêu cầu tìm nguồn (createRFQ)' })
  async create(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(createSourcingRequestSchema)) body: CreateSourcingRequestInput,
  ) {
    const created = await this.requests.create(user, body);
    // P4.11 startSourcingExperience: open the Deal Room immediately.
    if (body.startExperience) {
      const room = await this.concierge.startExperienceForBuyer(user, created.id);
      return { ...created, order: room.order, dealRoomId: room.dealRoomId };
    }
    return created;
  }

  @Get()
  @ApiOperation({ summary: 'Yêu cầu của tôi' })
  list(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(sourcingRequestQuerySchema)) query: SourcingRequestQueryInput,
  ) {
    return this.requests.listMine(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết yêu cầu của tôi' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.requests.getMine(user, id);
  }

  @Get(':id/quotes')
  @ApiOperation({ summary: 'So sánh báo giá (đơn giá, MOQ, lead time, hiệu lực)' })
  compare(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.quotes.listQuotes(user, id);
  }

  @Get(':id/proposals')
  @ApiOperation({ summary: 'List published sourcing options for the buyer' })
  proposals(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.sourcingData.listProposalsForBuyer(user.sub, id);
  }

  @Get(':id/proposals/:optionId/files/:fileId')
  proposalFile(
    @CurrentUser() actor: AccessPayload,
    @Param('id') requestId: string,
    @Param('optionId') proposalId: string,
    @Param('fileId') fileId: string,
    @Query('variant', variantPipe) variant: Variant,
  ) {
    return this.files.issue(actor, { side: 'BUYER', requestId, proposalId, fileId, variant });
  }
  @Get(':id/attachments/:attachmentId/files/:fileId')
  originalFile(
    @CurrentUser() actor: AccessPayload,
    @Param('id') requestId: string,
    @Param('attachmentId') attachmentId: string,
    @Param('fileId') fileId: string,
    @Query('variant', variantPipe) variant: Variant,
  ) {
    return this.files.issue(actor, { side: 'OWNER', requestId, attachmentId, fileId, variant });
  }
  @Post(':id/proposals/:proposalId/select')
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        boardVersion: {
          type: 'integer',
          minimum: 1,
          maximum: 4294967295,
          description: 'Bắt buộc với bảng có phiên bản. Dùng giá trị đã xem trong GET proposals.',
        },
      },
    },
  })
  selectProposal(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('proposalId') proposalId: string,
    @Body(new ZodValidationPipe(selectProposalSchema)) body: SelectProposalInput,
  ) {
    return this.quotes.selectPublishedOption(user, id, proposalId, body.boardVersion);
  }

  @Post(':id/select-quote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chọn báo giá, tạo đơn + phòng thương lượng (selectQuote)' })
  select(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(selectQuoteSchema)) body: SelectQuoteInput,
  ) {
    return this.quotes.selectQuote(user, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hủy yêu cầu (trước khi chọn báo giá)' })
  cancel(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.requests.cancel(user, id);
  }
}
