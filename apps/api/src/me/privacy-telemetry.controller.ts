import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { readRequestMeta } from '../auth/auth.constants';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ClientErrorInput,
  clientErrorSchema,
  type CookieConsentInput,
  cookieConsentSchema,
  type DeletionRequestInput,
  deletionRequestSchema,
  PrivacyTelemetryService,
} from './privacy-telemetry.service';

@ApiTags('privacy-telemetry')
@Controller()
export class PrivacyTelemetryController {
  constructor(private readonly service: PrivacyTelemetryService) {}

  @Roles()
  @Get('me/privacy')
  @ApiOperation({
    summary: 'Tổng quan quyền riêng tư, lịch sử đồng ý & điều kiện xóa tài khoản (F61)',
  })
  overview(@CurrentUser() user: AccessPayload) {
    return this.service.getPrivacyOverview(user);
  }

  @Roles()
  @Get('me/privacy/export')
  @ApiOperation({ summary: 'Xuất toàn bộ dữ liệu cá nhân dạng JSON (không lộ khóa bí mật - F61)' })
  exportData(@CurrentUser() user: AccessPayload) {
    return this.service.exportPersonalData(user);
  }

  @Roles()
  @Post('me/privacy/delete-request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Gửi yêu cầu xóa tài khoản & dữ liệu cá nhân (F61)' })
  requestDeletion(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(deletionRequestSchema)) body: DeletionRequestInput,
    @Req() req: Request,
  ) {
    return this.service.requestAccountDeletion(user, body, readRequestMeta(req));
  }

  @Roles()
  @Post('me/privacy/cookies')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lưu tùy chọn đồng ý cookie cho người dùng đã đăng nhập (F61)' })
  saveAuthenticatedCookieConsent(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(cookieConsentSchema)) body: CookieConsentInput,
    @Req() req: Request,
  ) {
    return this.service.recordCookieConsent(body, user, readRequestMeta(req));
  }

  @Public()
  @Post('public/cookie-consent')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ghi nhận tùy chọn đồng ý cookie theo từng nhóm (F61)' })
  savePublicCookieConsent(
    @Body(new ZodValidationPipe(cookieConsentSchema)) body: CookieConsentInput,
    @Req() req: Request,
  ) {
    return this.service.recordCookieConsent(body, undefined, readRequestMeta(req));
  }

  @Public()
  @Post('public/client-errors')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Thu nhận lỗi frontend (tương thích Sentry) kèm requestId, tự ẩn PII (F60)',
  })
  captureClientError(
    @Body(new ZodValidationPipe(clientErrorSchema)) body: ClientErrorInput,
    @Req() req: Request,
  ) {
    const headerReqId =
      typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : undefined;
    return this.service.captureClientError(body, headerReqId);
  }
}
