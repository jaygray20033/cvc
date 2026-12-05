import { Role } from '@cvc/shared';
import { Body, Controller, Get, Param, Patch, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AdminDashboardQueryInput,
  adminDashboardQuerySchema,
  type AdminUsersQueryInput,
  adminUsersQuerySchema,
  type UpdateUserRolesInput,
  updateUserRolesSchema,
  type UpdateUserStatusInput,
  updateUserStatusSchema,
} from './admin-portal.dto';
import { AdminPortalService } from './admin-portal.service';

@ApiTags('admin')
@Roles(Role.Admin)
@Controller('admin')
export class AdminPortalController {
  constructor(private readonly portal: AdminPortalService) {}

  @Get('dashboard')
  @ApiOperation({
    summary: 'Bảng điều khiển Admin tổng hợp KPI, dòng tiền, cảnh báo & biểu đồ (F49)',
  })
  dashboard(
    @Query(new ZodValidationPipe(adminDashboardQuerySchema)) query: AdminDashboardQueryInput,
  ) {
    return this.portal.getDashboard(query);
  }

  @Get('users')
  @ApiOperation({ summary: 'Danh sách người dùng hệ thống (lọc vai trò, trạng thái - F50)' })
  listUsers(@Query(new ZodValidationPipe(adminUsersQuerySchema)) query: AdminUsersQueryInput) {
    return this.portal.listUsers(query);
  }

  @Get('users/:id')
  @ApiOperation({ summary: 'Chi tiết hồ sơ, vai trò & tài khoản ngân hàng của người dùng (F50)' })
  userDetail(@Param('id') id: string) {
    return this.portal.getUserDetail(id);
  }

  @AdminGroups('admin_ops', 'admin_super')
  @Patch('users/:id/status')
  @ApiOperation({ summary: 'Khóa hoặc mở khóa tài khoản người dùng (ghi AuditLog - F50)' })
  updateStatus(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUserStatusSchema)) body: UpdateUserStatusInput,
  ) {
    return this.portal.updateUserStatus(actor, id, body);
  }

  @AdminGroups('admin_super')
  @Put('users/:id/roles')
  @ApiOperation({ summary: 'Cấp / đổi vai trò và nhóm quyền admin (chỉ admin_super - F50)' })
  updateRoles(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUserRolesSchema)) body: UpdateUserRolesInput,
  ) {
    return this.portal.updateUserRoles(actor, id, body);
  }

  @Get('users/:id/login-history')
  @ApiOperation({ summary: 'Lịch sử phiên đăng nhập & sự kiện bảo mật của người dùng (F50)' })
  loginHistory(@Param('id') id: string) {
    return this.portal.getUserLoginHistory(id);
  }

  @Get('notification-templates')
  @ApiOperation({ summary: 'Danh mục mẫu thông báo in-app & email của hệ thống (F55)' })
  notificationTemplates() {
    return this.portal.listNotificationTemplates();
  }

  @Get('client-errors')
  @ApiOperation({ summary: 'Nhật ký lỗi frontend đã lọc dữ liệu nhạy cảm kèm requestId (F60)' })
  clientErrors() {
    return this.portal.listClientErrors();
  }
}
