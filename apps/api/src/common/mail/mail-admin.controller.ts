import { Role } from '@cvc/shared';
import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../decorators/current-user.decorator';
import { Roles } from '../decorators/roles.decorator';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';
import { type ListAdminEmailsInput, listAdminEmailsSchema } from './mail.dto';
import { MailService } from './mail.service';

// P5.19 — Admin inspection of SMTP daily quota, delivery logs, and failed emails
// (since Gmail SMTP has no bounce webhook, failed sends are tracked and retried here).
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_super', 'admin_ops', 'admin_support', 'admin_finance')
@Controller('admin/emails')
export class MailAdminController {
  constructor(private readonly mail: MailService) {}

  @Get('stats')
  @ApiOperation({
    summary: 'Thống kê số lượng email đã gửi hôm nay, hạn mức SMTP và số email hoãn/lỗi',
  })
  stats() {
    return this.mail.getStats();
  }

  @Get()
  @ApiOperation({ summary: 'Nhật ký gửi email giao dịch (không lưu nội dung OTP)' })
  list(@Query(new ZodValidationPipe(listAdminEmailsSchema)) query: ListAdminEmailsInput) {
    return this.mail.listLogs(query);
  }

  @Get('failed')
  @ApiOperation({ summary: 'Danh sách email gửi thất bại để kiểm tra và phát lại (P5.19)' })
  failed(@Query(new ZodValidationPipe(listAdminEmailsSchema)) query: ListAdminEmailsInput) {
    return this.mail.listLogs({ ...query, status: 'FAILED' });
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đưa một email lỗi/hoãn vào hàng đợi gửi lại' })
  retry(@CurrentUser() admin: AccessPayload, @Param('id') id: string) {
    return this.mail.retryFailed(admin, id);
  }
}
