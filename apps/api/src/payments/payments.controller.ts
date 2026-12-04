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
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  CreateOrderPaymentInput,
  createOrderPaymentSchema,
  type ListMyPaymentsInput,
  listMyPaymentsSchema,
  type PaymentQrQueryInput,
  paymentQrQuerySchema,
  type ProofFileDownloadQueryInput,
  proofFileDownloadQuerySchema,
  SubmitPaymentProofInput,
  submitPaymentProofSchema,
} from './payments.dto';
import { PaymentsService } from './payments.service';

// P4.19 / P5.10 — order payment requests are visible to the buyer and CVC staff;
// supplier accounts get 403 (money privacy), outsiders 404.
@ApiTags('payments')
@Roles(Role.Buyer, Role.Supplier, Role.Sales, Role.Inspector, Role.Admin)
@Controller('orders')
export class OrderPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':id/payments')
  @ApiOperation({
    summary: 'Khách tạo yêu cầu thanh toán cọc/còn lại (mã tham chiếu duy nhất + VietQR)',
  })
  create(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createOrderPaymentSchema)) body: CreateOrderPaymentInput,
  ) {
    return this.payments.create(user, id, body);
  }

  @Get(':id/payments')
  @ApiOperation({ summary: 'Danh sách yêu cầu thanh toán của đơn' })
  list(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.payments.listForOrder(user, id);
  }
}

// P5.11 — authenticated payer's own payment list across all services.
@ApiTags('payments')
@Roles(
  Role.Buyer,
  Role.Participant,
  Role.Retailer,
  Role.Supplier,
  Role.Sales,
  Role.Inspector,
  Role.Admin,
)
@Controller('me/payments')
export class MyPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách yêu cầu thanh toán và trạng thái minh chứng của tôi' })
  list(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(listMyPaymentsSchema)) query: ListMyPaymentsInput,
  ) {
    return this.payments.listMine(user, query);
  }
}

// P4.19 / P5.10 / P5.11 — payment detail, server-side VietQR, 1..N proof submission,
// and scoped proof image downloads. No edit/delete proof endpoints exist (immutable).
@ApiTags('payments')
@Roles(
  Role.Buyer,
  Role.Participant,
  Role.Retailer,
  Role.Supplier,
  Role.Sales,
  Role.Inspector,
  Role.Admin,
)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get(':id')
  @ApiOperation({
    summary: 'Chi tiết yêu cầu thanh toán, hướng dẫn chuyển khoản, VietQR và ảnh minh chứng đã nộp',
  })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.payments.detail(user, id);
  }

  @Get(':id/qr')
  @ApiOperation({
    summary: 'Sinh mã VietQR phía server cho yêu cầu thanh toán (?format=json|svg|png&size=512)',
  })
  async qr(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(paymentQrQuerySchema)) query: PaymentQrQueryInput,
    @Res() res: Response,
  ) {
    const result = await this.payments.getQr(user, id, query);
    res.setHeader('Content-Type', result.contentType);
    if (query.format === 'json') {
      res.status(HttpStatus.OK).json(result.body);
      return;
    }
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.status(HttpStatus.OK).send(result.body);
  }

  @Post(':id/proofs')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Nộp 1–N ảnh/PDF minh chứng thanh toán (bắt buộc có tệp; nộp thêm tạo bản ghi mới, không sửa/xóa ảnh cũ)',
  })
  submitProof(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitPaymentProofSchema)) body: SubmitPaymentProofInput,
  ) {
    return this.payments.submitProof(user, id, body);
  }

  @Get(':id/proof-files/:fileId/download')
  @ApiOperation({
    summary:
      'Lấy link tải có hạn (5 phút) để xem lại ảnh/PDF minh chứng đã nộp (đã quét virus CLEAN)',
  })
  downloadProofFile(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Query(new ZodValidationPipe(proofFileDownloadQuerySchema)) query: ProofFileDownloadQueryInput,
  ) {
    return this.payments.downloadProofFile(user, id, fileId, query.variant);
  }
}
