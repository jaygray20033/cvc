import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { renderUnsubscribeConfirmationHtml } from '../common/mail/mail.templates';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ActiveSourcingGuard } from '../sourcing-ops/active-sourcing.guard';
import {
  type UnsubscribeQueryInput,
  unsubscribeQuerySchema,
  UpdatePreferencesDto,
} from './notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Roles()
  @UseGuards(ActiveSourcingGuard)
  @Get('notifications')
  @ApiOperation({ summary: 'Danh sách thông báo của tôi + số chưa đọc (?unreadOnly=&category=)' })
  list(@CurrentUser() user: AccessPayload, @Query() query: Record<string, string | undefined>) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20) || 20));
    const unreadOnly = query.unreadOnly === 'true' || query.unreadOnly === '1';
    const category = query.category?.trim() || undefined;
    return this.notifications.list(user.sub, page, limit, { unreadOnly, category });
  }

  @Roles()
  @UseGuards(ActiveSourcingGuard)
  @Post('notifications/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đánh dấu một thông báo đã đọc' })
  markRead(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.notifications.markRead(user.sub, id);
  }

  @Roles()
  @UseGuards(ActiveSourcingGuard)
  @Post('notifications/read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đánh dấu tất cả thông báo đã đọc' })
  markAllRead(@CurrentUser() user: AccessPayload) {
    return this.notifications.markAllRead(user.sub);
  }

  @Roles()
  @UseGuards(ActiveSourcingGuard)
  @Get('me/notification-preferences')
  @ApiOperation({ summary: 'Xem tùy chọn kênh thông báo (chỉ in-app & email — P5.18)' })
  getPreferences(@CurrentUser() user: AccessPayload) {
    return this.notifications.getPreferences(user.sub);
  }

  @Roles()
  @UseGuards(ActiveSourcingGuard)
  @Put('me/notification-preferences')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Bật/tắt kênh thông báo in-app / email (bảo mật & tiền luôn gửi bắt buộc)',
  })
  updatePreferences(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(UpdatePreferencesDto.schema)) dto: UpdatePreferencesDto,
  ) {
    return this.notifications.updatePreferences(user.sub, dto);
  }

  @Public()
  @Get('notifications/unsubscribe')
  @ApiOperation({ summary: 'Tắt thông báo email không bắt buộc bằng liên kết ký token (P5.19)' })
  async unsubscribeViaGet(
    @Query(new ZodValidationPipe(unsubscribeQuerySchema)) query: UnsubscribeQueryInput,
    @Headers('accept') accept: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.notifications.unsubscribeEmailByToken(query.token);
    if (accept && accept.includes('text/html') && !accept.includes('application/json')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return renderUnsubscribeConfirmationHtml();
    }
    return result;
  }

  @Public()
  @Post('notifications/unsubscribe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'One-click hủy nhận email không bắt buộc bằng token (P5.19)' })
  unsubscribeViaPost(
    @Query('token') queryToken: string | undefined,
    @Body() body: { token?: string } | undefined,
  ) {
    const parsed = unsubscribeQuerySchema.safeParse({ token: body?.token ?? queryToken ?? '' });
    if (!parsed.success) {
      return this.notifications.unsubscribeEmailByToken('');
    }
    return this.notifications.unsubscribeEmailByToken(parsed.data.token);
  }
}
