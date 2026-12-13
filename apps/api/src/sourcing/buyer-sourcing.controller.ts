import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { FilesService } from '../files/files.service';
import { SourcingDataSeparationService } from '../sourcing-ops/sourcing-data-separation.service';
import { ConciergeService } from './concierge.service';
import { QuoteSelectionService } from './quote-selection.service';
import {
  CreateSourcingRequestInput,
  createSourcingRequestSchema,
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
@Controller('sourcing-requests')
export class BuyerSourcingController {
  constructor(
    private readonly requests: SourcingRequestsService,
    private readonly quotes: QuoteSelectionService,
    private readonly concierge: ConciergeService,
    private readonly files: FilesService,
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
  async proposalFile(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Param('optionId') optionId: string,
    @Param('fileId') fileId: string,
  ) {
    const options = await this.sourcingData.listProposalsForBuyer(actor.sub, id);
    const media = options.find((o) => o.id === optionId)?.mediaFileIds;
    if (!Array.isArray(media) || !media.includes(fileId)) throw new NotFoundException();
    const download = await this.files.presignAuthorized(actor, fileId);
    return download;
  }

  @Post(':id/proposals/:proposalId/select')
  @HttpCode(HttpStatus.OK)
  selectProposal(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('proposalId') proposalId: string,
  ) {
    return this.quotes.selectPublishedOption(user, id, proposalId);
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
