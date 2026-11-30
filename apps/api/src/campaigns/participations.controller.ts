import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { RequireKyc } from '../common/decorators/require-kyc.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  CancelParticipationInput,
  cancelParticipationSchema,
  ListParticipationsQueryInput,
  listParticipationsQuerySchema,
  ParticipationProofInput,
  participationProofSchema,
  RequestParticipationPaymentInput,
  requestParticipationPaymentSchema,
  SignParticipationInput,
  signParticipationSchema,
} from './participations.dto';
import { ParticipationsService } from './participations.service';

// P4.32 — the buyer side of a lot participation: read the agreement, sign it,
// pay by transfer and upload the proof. Every money step needs a replay key.
@ApiTags('participations')
@Controller('participations')
export class ParticipationsController {
  constructor(private readonly participations: ParticipationsService) {}

  @Roles()
  @Get()
  @ApiOperation({ summary: 'Các lô tôi đã tham gia (trạng thái ký/thanh toán)' })
  listMine(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(listParticipationsQuerySchema))
    query: ListParticipationsQueryInput,
  ) {
    return this.participations.listMine(user, query);
  }

  @Roles()
  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết lượt tham gia + hợp đồng + yêu cầu thanh toán' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.participations.detail(user, id);
  }

  @Roles()
  @Get(':id/contract')
  @ApiOperation({
    summary: 'Xem trước thỏa thuận tham gia lô (điền số lượng, giá trị, 45 ngày/3%)',
  })
  contract(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.participations.contractText(user, id);
  }

  @Roles()
  @RequireKyc('BASIC')
  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/sign')
  @ApiOperation({ summary: 'Ký thỏa thuận; mở hạn thanh toán và giữ hạn mức' })
  sign(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(signParticipationSchema)) body: SignParticipationInput,
  ) {
    return this.participations.sign(user, id, body);
  }

  @Roles()
  @RequireKyc('BASIC')
  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/pay')
  @ApiOperation({ summary: 'Tạo yêu cầu chuyển khoản với nội dung duy nhất' })
  pay(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(requestParticipationPaymentSchema))
    body: RequestParticipationPaymentInput,
  ) {
    return this.participations.requestPayment(user, id, body);
  }

  @Roles()
  @RequireKyc('BASIC')
  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/proof')
  @ApiOperation({ summary: 'Nộp ảnh minh chứng chuyển khoản (chờ admin duyệt)' })
  proof(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(participationProofSchema)) body: ParticipationProofInput,
  ) {
    return this.participations.submitProof(user, id, body);
  }

  @Roles()
  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Hủy lượt tham gia khi chưa thanh toán (nhả hạn mức)' })
  cancel(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelParticipationSchema)) body: CancelParticipationInput,
  ) {
    return this.participations.cancel(user, id, body);
  }
}
