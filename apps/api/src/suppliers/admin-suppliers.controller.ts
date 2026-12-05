import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AdminStoreActionBodyInput,
  adminStoreActionBodySchema,
  type AdminStoreReportQueryInput,
  adminStoreReportQuerySchema,
  type AdminSupplierQueryInput,
  adminSupplierQuerySchema,
  type AdminSupplierStoreQueryInput,
  adminSupplierStoreQuerySchema,
  type CreateSupplierAccountInput,
  createSupplierAccountSchema,
  type CreateSupplierInput,
  createSupplierSchema,
  type ResolveStoreReportInput,
  resolveStoreReportSchema,
  type ReviewSupplierStoreInput,
  reviewSupplierStoreSchema,
  type SupplierAccountStatusInput,
  supplierAccountStatusSchema,
  type UpdateStoreSponsorInput,
  updateStoreSponsorSchema,
  type UpdateSupplierAdminInput,
  updateSupplierAdminSchema,
  type VerifySupplierBankInput,
  verifySupplierBankSchema,
} from './suppliers.dto';
import { SuppliersService } from './suppliers.service';

// Admin supplier management (P4.5 / F51 / G11 / F46): list/create/edit suppliers,
// invite/lock login accounts, moderate storefronts, verify supplier bank accounts.
@ApiTags('admin-suppliers')
@Roles(Role.Admin)
@Controller('admin')
export class AdminSuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Roles(Role.Admin, Role.Sales)
  @Get('suppliers')
  @ApiOperation({ summary: 'Danh sách nhà cung cấp cho Admin & Sales (F47, F51)' })
  listSuppliers(
    @Query(new ZodValidationPipe(adminSupplierQuerySchema)) query: AdminSupplierQueryInput,
  ) {
    return this.suppliers.listSuppliersForAdmin(query);
  }

  @Post('suppliers')
  @ApiOperation({ summary: 'Tạo nhà cung cấp' })
  createSupplier(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(createSupplierSchema)) body: CreateSupplierInput,
  ) {
    return this.suppliers.createSupplier(user, body);
  }

  @Put('suppliers/:id')
  @ApiOperation({ summary: 'Cập nhật thông tin nhà cung cấp (F51)' })
  updateSupplier(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateSupplierAdminSchema)) body: UpdateSupplierAdminInput,
  ) {
    return this.suppliers.updateSupplierForAdmin(user, id, body);
  }

  @Get('supplier-accounts')
  @ApiOperation({ summary: 'Danh sách tài khoản đăng nhập của các nhà cung cấp (F51)' })
  listAccounts() {
    return this.suppliers.listAccountsForAdmin();
  }

  @Post('supplier-accounts')
  @ApiOperation({ summary: 'Tạo tài khoản đăng nhập NCC + gửi email mời (createAccount)' })
  createAccount(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(createSupplierAccountSchema)) body: CreateSupplierAccountInput,
  ) {
    return this.suppliers.createAccount(user, body);
  }

  @Patch('supplier-accounts/:id/status')
  @ApiOperation({ summary: 'Khóa/mở tài khoản NCC (toggleAccount)' })
  setAccountStatus(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(supplierAccountStatusSchema)) body: SupplierAccountStatusInput,
  ) {
    return this.suppliers.setAccountStatus(user, id, body);
  }

  @Get('supplier-stores')
  @ApiOperation({ summary: 'Hàng đợi duyệt & quản lý gian hàng nhà cung cấp (G11)' })
  listStores(
    @Query(new ZodValidationPipe(adminSupplierStoreQuerySchema))
    query: AdminSupplierStoreQueryInput,
  ) {
    return this.suppliers.listStoresForAdmin(query);
  }

  @Get('supplier-stores/:id')
  @ApiOperation({ summary: 'Chi tiết gian hàng NCC để duyệt / đối chiếu nháp — live (G11)' })
  getStore(@Param('id') id: string) {
    return this.suppliers.getStoreForAdmin(id);
  }

  @Post('supplier-stores/:id/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Duyệt, từ chối, yêu cầu sửa hoặc khóa/mở gian hàng NCC (G11)' })
  reviewStore(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewSupplierStoreSchema)) body: ReviewSupplierStoreInput,
  ) {
    return this.suppliers.reviewStore(user, id, body);
  }

  // ---- G4 / G7 / G8: Standardized /admin/stores* & /admin/store-reports* endpoints ----

  @Get('stores')
  @ApiOperation({ summary: 'Hàng đợi duyệt & quản lý gian hàng nhà cung cấp (G4)' })
  listStoresAlias(
    @Query(new ZodValidationPipe(adminSupplierStoreQuerySchema))
    query: AdminSupplierStoreQueryInput,
  ) {
    return this.suppliers.listStoresForAdmin(query);
  }

  @Get('stores/:id')
  @ApiOperation({ summary: 'Chi tiết gian hàng nhà cung cấp kèm bản nháp & báo cáo (G4)' })
  getStoreAlias(@Param('id') id: string) {
    return this.suppliers.getStoreForAdmin(id);
  }

  @Get('stores/:id/diff')
  @ApiOperation({ summary: 'So sánh bản nháp chờ duyệt với bản đang xuất bản công khai (G4)' })
  getStoreDiff(@Param('id') id: string) {
    return this.suppliers.getStoreDiffForAdmin(id);
  }

  @Post('stores/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Phê duyệt xuất bản gian hàng / bản nháp mới (G4)' })
  approveStore(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminStoreActionBodySchema)) body: AdminStoreActionBodyInput,
  ) {
    return this.suppliers.reviewStore(user, id, {
      decision: 'APPROVE',
      reason: body.note ?? body.reason,
      verifiedBadge: body.verifiedBadge,
      checklist: body.checklist,
    });
  }

  @Post('stores/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Từ chối duyệt gian hàng kèm lý do bắt buộc (G4)' })
  rejectStore(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminStoreActionBodySchema)) body: AdminStoreActionBodyInput,
  ) {
    const parsed = reviewSupplierStoreSchema.parse({
      decision: 'REJECT',
      reason: body.reason,
      checklist: body.checklist,
    });
    return this.suppliers.reviewStore(user, id, parsed);
  }

  @Post('stores/:id/request-changes')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Yêu cầu nhà cung cấp chỉnh sửa gian hàng (G4)' })
  requestStoreChanges(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminStoreActionBodySchema)) body: AdminStoreActionBodyInput,
  ) {
    const parsed = reviewSupplierStoreSchema.parse({
      decision: 'REQUEST_CHANGES',
      reason: body.reason,
      checklist: body.checklist,
    });
    return this.suppliers.reviewStore(user, id, parsed);
  }

  @Post('stores/:id/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tạm ngưng / gỡ khẩn cấp gian hàng công khai kèm xóa cache (G4)' })
  suspendStore(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminStoreActionBodySchema)) body: AdminStoreActionBodyInput,
  ) {
    const parsed = reviewSupplierStoreSchema.parse({
      decision: 'SUSPEND',
      reason: body.reason,
    });
    return this.suppliers.reviewStore(user, id, parsed);
  }

  @Post('stores/:id/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mở lại gian hàng đã tạm ngưng (G4)' })
  restoreStore(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminStoreActionBodySchema)) body: AdminStoreActionBodyInput,
  ) {
    return this.suppliers.reviewStore(user, id, {
      decision: 'RESTORE',
      reason: body.note ?? body.reason,
    });
  }

  @Patch('stores/:id/sponsor')
  @ApiOperation({ summary: 'Cấu hình ưu tiên tài trợ cho gian hàng trên trang danh sách (G8)' })
  updateStoreSponsor(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateStoreSponsorSchema)) body: UpdateStoreSponsorInput,
  ) {
    return this.suppliers.updateStoreSponsor(user, id, body);
  }

  @Get('store-reports')
  @ApiOperation({ summary: 'Hàng đợi báo cáo vi phạm gian hàng từ trang công khai (G7/G11)' })
  listStoreReports(
    @Query(new ZodValidationPipe(adminStoreReportQuerySchema)) query: AdminStoreReportQueryInput,
  ) {
    return this.suppliers.listStoreReportsForAdmin(query);
  }

  @Post('store-reports/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xử lý báo cáo vi phạm gian hàng (G7/G11)' })
  resolveStoreReport(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(resolveStoreReportSchema)) body: ResolveStoreReportInput,
  ) {
    return this.suppliers.resolveStoreReport(user, id, body);
  }

  @Post('suppliers/:id/verify-bank')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác minh lại tài khoản ngân hàng nhận tiền của NCC (F46)' })
  verifyBank(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(verifySupplierBankSchema)) body: VerifySupplierBankInput,
  ) {
    return this.suppliers.verifySupplierBank(user, id, body);
  }
}
