import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CreateSupplierStoreMediaInput,
  createSupplierStoreMediaSchema,
  type ReorderSupplierStoreMediaInput,
  reorderSupplierStoreMediaSchema,
  type SubmitSupplierStoreInput,
  submitSupplierStoreSchema,
  type SupplierProductImagesInput,
  supplierProductImagesSchema,
  type SupplierProductInput,
  type SupplierProductQueryInput,
  supplierProductQuerySchema,
  supplierProductSchema,
  type SupplierProductSpecsInput,
  supplierProductSpecsSchema,
  type SupplierProductVisibilityInput,
  supplierProductVisibilitySchema,
  type UpdateSupplierBankAccountInput,
  updateSupplierBankAccountSchema,
  type UpdateSupplierProductInput,
  updateSupplierProductSchema,
  type UpdateSupplierProfileInput,
  updateSupplierProfileSchema,
  type UpdateSupplierStoreInput,
  type UpdateSupplierStoreMediaCaptionInput,
  updateSupplierStoreMediaCaptionSchema,
  updateSupplierStoreSchema,
} from './suppliers.dto';
import { SuppliersService } from './suppliers.service';

// Supplier portal (P4.4 / F43 / F46 / G10): a supplier only ever sees/edits
// its own listings, storefront, and legal/bank profile.
@ApiTags('supplier-products')
@Roles(Role.Supplier, Role.Admin)
@Controller('supplier')
export class SupplierPortalController {
  constructor(private readonly suppliers: SuppliersService) {}

  // ---- F43: Own products ----

  @Get('products')
  @ApiOperation({ summary: 'Sản phẩm của nhà cung cấp đang đăng nhập (ownProducts)' })
  list(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(supplierProductQuerySchema)) query: SupplierProductQueryInput,
  ) {
    return this.suppliers.listOwn(user.sub, query.page ?? 1, query.limit ?? 20);
  }

  @Post('products')
  @ApiOperation({ summary: 'Đăng sản phẩm mới (saveProduct, chờ admin duyệt)' })
  create(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(supplierProductSchema)) body: SupplierProductInput,
  ) {
    return this.suppliers.createOwn(user.sub, body);
  }

  @Get('products/:id')
  @ApiOperation({ summary: 'Chi tiết sản phẩm của chính mình' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.suppliers.getOwn(user.sub, id);
  }

  @Put('products/:id')
  @ApiOperation({ summary: 'Sửa sản phẩm của chính mình' })
  update(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateSupplierProductSchema)) body: UpdateSupplierProductInput,
  ) {
    return this.suppliers.updateOwn(user.sub, id, body);
  }

  @Patch('products/:id/visibility')
  @ApiOperation({ summary: 'Ẩn/hiện sản phẩm trên danh mục công khai hoặc gian hàng' })
  setVisibility(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(supplierProductVisibilitySchema))
    body: SupplierProductVisibilityInput,
  ) {
    return this.suppliers.setVisibility(user.sub, id, body);
  }

  @Post('products/:id/images')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Thêm ảnh cho sản phẩm của chính mình (F43)' })
  addImages(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(supplierProductImagesSchema)) body: SupplierProductImagesInput,
  ) {
    return this.suppliers.addOwnImages(user.sub, id, body);
  }

  @Delete('products/:id/images/:imageId')
  @ApiOperation({ summary: 'Xóa ảnh sản phẩm của chính mình (F43)' })
  removeImage(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('imageId') imageId: string,
  ) {
    return this.suppliers.removeOwnImage(user.sub, id, imageId);
  }

  @Put('products/:id/specs')
  @ApiOperation({ summary: 'Cập nhật bộ thông số kỹ thuật sản phẩm của chính mình (F43)' })
  replaceSpecs(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(supplierProductSpecsSchema)) body: SupplierProductSpecsInput,
  ) {
    return this.suppliers.replaceOwnSpecs(user.sub, id, body);
  }

  // ---- G10: Supplier storefront ("Gian hàng của tôi") ----

  @Get('store')
  @ApiOperation({ summary: 'Xem gian hàng của nhà cung cấp đang đăng nhập (G10)' })
  getStore(@CurrentUser() user: AccessPayload) {
    return this.suppliers.getOwnStore(user.sub);
  }

  @Put('store')
  @ApiOperation({ summary: 'Lưu bản nháp gian hàng (chặn thông tin liên hệ trực tiếp — G10)' })
  updateStore(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(updateSupplierStoreSchema)) body: UpdateSupplierStoreInput,
  ) {
    return this.suppliers.updateOwnStore(user, body);
  }

  @Post('store/media')
  @ApiOperation({ summary: 'Thêm ảnh nhà máy / chứng chỉ PDF / link video vào gian hàng (G10)' })
  addStoreMedia(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(createSupplierStoreMediaSchema))
    body: CreateSupplierStoreMediaInput,
  ) {
    return this.suppliers.addStoreMedia(user, body);
  }

  @Put('store/media/order')
  @ApiOperation({ summary: 'Sắp xếp thứ tự và cập nhật chú thích tư liệu gian hàng (G3/G10)' })
  reorderStoreMedia(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(reorderSupplierStoreMediaSchema))
    body: ReorderSupplierStoreMediaInput,
  ) {
    return this.suppliers.reorderStoreMedia(user, body);
  }

  @Put('store/media/:mediaId')
  @ApiOperation({ summary: 'Cập nhật chú thích tư liệu gian hàng (G3)' })
  updateStoreMediaCaption(
    @CurrentUser() user: AccessPayload,
    @Param('mediaId') mediaId: string,
    @Body(new ZodValidationPipe(updateSupplierStoreMediaCaptionSchema))
    body: UpdateSupplierStoreMediaCaptionInput,
  ) {
    return this.suppliers.updateStoreMediaCaption(user, mediaId, body);
  }

  @Delete('store/media/:mediaId')
  @ApiOperation({ summary: 'Xóa tư liệu khỏi gian hàng (G3/G10)' })
  removeStoreMedia(@CurrentUser() user: AccessPayload, @Param('mediaId') mediaId: string) {
    return this.suppliers.removeStoreMedia(user, mediaId);
  }

  @Post('store/accept-terms')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chấp nhận điều khoản mở gian hàng nhà cung cấp (G7/G10)' })
  acceptStoreTerms(@CurrentUser() user: AccessPayload, @Req() req: Request) {
    return this.suppliers.acceptStoreTerms(user, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('store/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Gửi gian hàng để CVC kiểm duyệt (G3/G10)' })
  submitStore(@CurrentUser() user: AccessPayload, @Body() rawBody?: unknown) {
    const parsed = submitSupplierStoreSchema.safeParse(rawBody ?? {});
    const body: SubmitSupplierStoreInput = parsed.success ? parsed.data : {};
    return this.suppliers.submitStoreForReview(user, body);
  }

  @Get('store/status')
  @ApiOperation({ summary: 'Xem trạng thái duyệt và lịch sử kiểm duyệt gian hàng (G3)' })
  getStoreStatus(@CurrentUser() user: AccessPayload) {
    return this.suppliers.getOwnStoreStatus(user.sub);
  }

  @Get('store/stats')
  @ApiOperation({ summary: 'Số liệu cơ bản của gian hàng: lượt xem, số yêu cầu báo giá (G3)' })
  getStoreStats(@CurrentUser() user: AccessPayload) {
    return this.suppliers.getOwnStoreStats(user.sub);
  }

  // ---- F46: Supplier legal profile & receiving bank account ----

  @Get('profile')
  @ApiOperation({ summary: 'Xem thông tin pháp lý doanh nghiệp và tài khoản nhận tiền NCC (F46)' })
  getProfile(@CurrentUser() user: AccessPayload) {
    return this.suppliers.getOwnProfile(user.sub);
  }

  @Put('profile')
  @ApiOperation({ summary: 'Cập nhật thông tin doanh nghiệp nhà cung cấp (F46)' })
  updateProfile(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(updateSupplierProfileSchema)) body: UpdateSupplierProfileInput,
  ) {
    return this.suppliers.updateOwnProfile(user, body);
  }

  @Put('bank-account')
  @ApiOperation({
    summary: 'Cập nhật tài khoản nhận tiền NCC — đổi số TK tự động chuyển chờ xác minh lại (F46)',
  })
  updateBankAccount(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(updateSupplierBankAccountSchema))
    body: UpdateSupplierBankAccountInput,
  ) {
    return this.suppliers.updateOwnBankAccount(user, body);
  }
}
