import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireIdempotency } from '../common/decorators/require-idempotency.decorator';
import { RequireKyc } from '../common/decorators/require-kyc.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CancelRetailRegistrationInput,
  cancelRetailRegistrationSchema,
  type CreateRetailRegistrationInput,
  createRetailRegistrationSchema,
  type ListRetailRegistrationsQueryInput,
  listRetailRegistrationsQuerySchema,
  type RetailDepositInput,
  retailDepositSchema,
  type SignRetailRegistrationInput,
  signRetailRegistrationSchema,
} from './retail.dto';
import { RetailRegistrationsService } from './retail-registrations.service';

// P4.40 — a store registers a quantity of a retail listing, signs the
// cooperation agreement and, when the lot requires it, pays the deposit through
// the P5.11 transfer-proof flow. Quantity is reserved atomically on create.
@ApiTags('retail')
@Roles()
@Controller('retail/registrations')
export class RetailRegistrationsController {
  constructor(private readonly registrations: RetailRegistrationsService) {}

  @RequireKyc('BASIC')
  @RequireIdempotency()
  @Post()
  @ApiOperation({ summary: 'Đăng ký nhận bán một số lượng tại điểm bán (giữ số lượng nguyên tử)' })
  create(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(createRetailRegistrationSchema))
    body: CreateRetailRegistrationInput,
  ) {
    return this.registrations.create(user, body);
  }

  @Get()
  @ApiOperation({ summary: 'Các đăng ký nhận bán của tôi (?status=&listingId=)' })
  listMine(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(listRetailRegistrationsQuerySchema))
    query: ListRetailRegistrationsQueryInput,
  ) {
    return this.registrations.listMine(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết đăng ký nhận bán + thỏa thuận + khoản đặt cọc' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.registrations.detail(user, id);
  }

  @Get(':id/contract')
  @ApiOperation({ summary: 'Xem trước thỏa thuận hợp tác nhận bán (mẫu retail)' })
  contract(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.registrations.contractText(user, id);
  }

  @RequireKyc('BASIC')
  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/sign')
  @ApiOperation({ summary: 'Ký thỏa thuận hợp tác; chuyển sang chờ đặt cọc hoặc kích hoạt' })
  sign(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(signRetailRegistrationSchema)) body: SignRetailRegistrationInput,
  ) {
    return this.registrations.sign(user, id, body);
  }

  @RequireKyc('BASIC')
  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/deposit')
  @ApiOperation({
    summary: 'Tạo yêu cầu đặt cọc hoặc nộp ảnh minh chứng chuyển khoản (P5.11)',
  })
  deposit(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(retailDepositSchema)) body: RetailDepositInput,
  ) {
    return this.registrations.deposit(user, id, body);
  }

  @RequireIdempotency()
  @HttpCode(HttpStatus.OK)
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Hủy đăng ký khi chưa phát sinh đặt cọc (nhả số lượng)' })
  cancel(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelRetailRegistrationSchema))
    body: CancelRetailRegistrationInput,
  ) {
    return this.registrations.cancel(user, id, body);
  }
}
