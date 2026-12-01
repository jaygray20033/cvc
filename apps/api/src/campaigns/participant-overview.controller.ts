import { Role } from '@cvc/shared';
import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ListOverviewQueryInput,
  listOverviewQuerySchema,
  SettlementQueryInput,
  settlementQuerySchema,
} from './participant-overview.dto';
import { ParticipantOverviewService } from './participant-overview.service';

// P4.37 — the participant's own bookkeeping page, plus the staff queue that
// shows which lots still need reconciling.
@ApiTags('participations')
@Roles()
@Controller('me/participations')
export class MyParticipantOverviewController {
  constructor(private readonly overview: ParticipantOverviewService) {}

  @Get()
  @ApiOperation({ summary: 'Mọi lượt tham gia của tôi kèm số liệu hàng + tiền' })
  mine(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(listOverviewQuerySchema)) query: ListOverviewQueryInput,
  ) {
    return this.overview.myParticipations(user, query);
  }

  @Get(':id/overview')
  @ApiOperation({ summary: 'Tổng hợp hàng + tiền + đối soát của một lượt tham gia' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.overview.overview(user, id);
  }

  @Get(':id/settlement')
  @ApiOperation({ summary: 'Bản sao kê + đối soát (format=json|csv)' })
  settlement(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(settlementQuerySchema)) query: SettlementQueryInput,
  ) {
    return this.overview.settlement(user, id, query);
  }
}

@ApiTags('admin')
@Roles(Role.Admin, Role.Sales)
@Controller('admin/campaigns')
export class AdminParticipantOverviewController {
  constructor(private readonly overview: ParticipantOverviewService) {}

  @Get(':id/participants')
  @ApiOperation({ summary: 'Bảng theo dõi từng người tham gia của lô (?campaignId=)' })
  list(
    @CurrentUser() actor: AccessPayload,
    @Param('id') campaignId: string,
    @Query(new ZodValidationPipe(listOverviewQuerySchema)) query: ListOverviewQueryInput,
  ) {
    return this.overview.campaignOverview(actor, campaignId, query);
  }

  @Post(':id/reconcile')
  @ApiOperation({ summary: 'Đối soát toàn bộ người tham gia của một lô với sổ cái' })
  reconcile(@CurrentUser() actor: AccessPayload, @Param('id') campaignId: string) {
    return this.overview.reconcileCampaign(actor, campaignId);
  }
}
