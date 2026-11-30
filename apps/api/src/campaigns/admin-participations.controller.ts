import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ApproveParticipationPaymentInput,
  approveParticipationPaymentSchema,
  ListParticipationsQueryInput,
  listParticipationsQuerySchema,
  RejectParticipationPaymentInput,
  rejectParticipationPaymentSchema,
} from './participations.dto';
import { ParticipationsService } from './participations.service';

// P4.32 — finance approves the transfer proof; only then does the slot become
// ACTIVE (money is posted to the ledger on this call).
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_finance', 'admin_super')
@Controller('admin/participations')
export class AdminParticipationsController {
  constructor(private readonly participations: ParticipationsService) {}

  @Get()
  @ApiOperation({ summary: 'Hàng đợi thỏa thuận lô (?status=PENDING_PAYMENT&campaignId=)' })
  list(
    @Query(new ZodValidationPipe(listParticipationsQuerySchema))
    query: ListParticipationsQueryInput,
  ) {
    return this.participations.listForAdmin(query);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/approve')
  @ApiOperation({
    summary: 'Duyệt minh chứng: ghi sổ cái, tất toán phần thiếu, kích hoạt lượt tham gia',
  })
  approve(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approveParticipationPaymentSchema))
    body: ApproveParticipationPaymentInput,
  ) {
    return this.participations.approvePayment(admin, id, body);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/reject')
  @ApiOperation({ summary: 'Từ chối minh chứng (khách còn hạn thì nộp lại được)' })
  reject(
    @CurrentUser() admin: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectParticipationPaymentSchema))
    body: RejectParticipationPaymentInput,
  ) {
    return this.participations.rejectPayment(admin, id, body);
  }
}
