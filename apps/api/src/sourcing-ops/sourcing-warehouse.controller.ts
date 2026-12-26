import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { FilesService } from '../files/files.service';
import {
  documentParams,
  historyPage,
  type LinkSupplierInput,
  linkSupplierSchema,
  mediaParams,
  type SourcingWarehouseRequoteInput,
  sourcingWarehouseRequoteSchema,
  type SourcingWarehouseSearchInput,
  sourcingWarehouseSearchSchema,
  type SupplierContactInput,
  supplierContactSchema,
  type SupplierDirectoryInput,
  supplierDirectorySchema,
  supplierParams,
} from './sourcing-warehouse.dto';
import { SourcingWarehouseService } from './sourcing-warehouse.service';
import { RequireWarehouse, WarehouseAccessInterceptor, WarehouseView } from './warehouse-access';
import { type ReportQuery, reportSchema } from './warehouse-report';

// H5.4 — "Kho dữ liệu Nguồn hàng & Báo giá" for VN, CN and Admin staff.
// Suppliers & CNY history are internal-only (never exposed to buyers).
@UseInterceptors(WarehouseAccessInterceptor)
@ApiTags('staff-sourcing-warehouse')
@Roles(Role.Admin, Role.Sales)
@Controller('staff/sourcing-warehouse')
export class SourcingWarehouseController {
  constructor(
    private readonly warehouse: SourcingWarehouseService,
    private readonly files: FilesService,
  ) {}

  @RequireWarehouse('exportExcel')
  @Get('reports/export')
  @ApiOperation({ summary: 'Xuất Excel báo cáo tổng hợp kho NCC theo quyền' })
  async exportReport(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(reportSchema)) query: ReportQuery,
    @Res() res: Response,
  ) {
    const bytes = await this.warehouse.exportReport(user, query);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="cvc-${query.group}-${query.from}-${query.to}.xlsx"`,
    );
    res.send(bytes);
  }

  @WarehouseView()
  @Get('reports/summary')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Kho NCC, nhu cầu theo ngành và tiến độ đội TQ. Nhóm báo giá theo tháng, nguồn, ngành, nhân viên hoặc đội.',
  })
  report(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(reportSchema)) query: ReportQuery,
  ) {
    return this.warehouse.report(user, query);
  }

  @WarehouseView()
  @Get()
  @ApiOperation({
    summary: 'Tìm sản phẩm đã từng tìm nguồn trong kho dữ liệu / 数据仓历史产品检索',
  })
  searchProducts(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(sourcingWarehouseSearchSchema))
    query: SourcingWarehouseSearchInput,
  ) {
    return this.warehouse.searchProducts(user, query);
  }

  @WarehouseView()
  @Get('suppliers')
  @ApiOperation({ summary: 'Danh bạ nội bộ nhà cung cấp và nhà máy theo báo giá' })
  suppliers(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(supplierDirectorySchema)) query: SupplierDirectoryInput,
  ) {
    return this.warehouse.searchSuppliers(user, query);
  }

  @Post('suppliers/:supplierId/link-account')
  @Roles(Role.Admin)
  @AdminGroups('admin_super')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận liên kết hồ sơ với công ty có tài khoản đã xác thực' })
  linkAccount(
    @CurrentUser() user: AccessPayload,
    @Param(new ZodValidationPipe(supplierParams)) params: { supplierId: string },
    @Body(new ZodValidationPipe(linkSupplierSchema)) body: LinkSupplierInput,
  ) {
    return this.warehouse.linkAccount(user, params.supplierId, body);
  }

  @Get('suppliers/:supplierId/cooperation')
  @ApiOperation({ summary: 'Lịch sử hợp tác theo phương án khách đã chọn' })
  cooperation(
    @CurrentUser() user: AccessPayload,
    @Param(new ZodValidationPipe(supplierParams)) params: { supplierId: string },
    @Query(new ZodValidationPipe(historyPage)) query: { page: number; limit: number },
  ) {
    return this.warehouse.cooperation(user, params.supplierId, query);
  }

  @RequireWarehouse('contacts')
  @Get('suppliers/:supplierId/contacts')
  @ApiOperation({ summary: 'Nhật ký liên hệ nhà cung cấp' })
  contacts(
    @CurrentUser() user: AccessPayload,
    @Param(new ZodValidationPipe(supplierParams)) params: { supplierId: string },
    @Query(new ZodValidationPipe(historyPage)) query: { page: number; limit: number },
  ) {
    return this.warehouse.contacts(user, params.supplierId, query);
  }

  @RequireWarehouse('contacts')
  @Post('suppliers/:supplierId/contacts')
  @ApiOperation({ summary: 'Ghi nhận một lần liên hệ với nhà cung cấp' })
  recordContact(
    @CurrentUser() user: AccessPayload,
    @Param(new ZodValidationPipe(supplierParams)) params: { supplierId: string },
    @Body(new ZodValidationPipe(supplierContactSchema)) input: SupplierContactInput,
  ) {
    return this.warehouse.recordContact(user, params.supplierId, input);
  }

  @WarehouseView()
  @Get('suppliers/:supplierId')
  @ApiOperation({ summary: 'Hồ sơ nội bộ và lịch sử báo giá của một nhà cung cấp' })
  profile(
    @CurrentUser() user: AccessPayload,
    @Param(new ZodValidationPipe(supplierParams)) params: { supplierId: string },
    @Query(new ZodValidationPipe(historyPage)) query: { page: number; limit: number },
  ) {
    return this.warehouse.supplierProfile(user, params.supplierId, query);
  }

  @RequireWarehouse('contacts', 'costs')
  @Get('suppliers/:supplierId/media/:fileId')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Xem tệp gốc thuộc gian hàng, sản phẩm đã duyệt hoặc báo giá của NCC' })
  async media(
    @CurrentUser() user: AccessPayload,
    @Param(new ZodValidationPipe(mediaParams)) params: { supplierId: string; fileId: string },
  ) {
    const id = await this.warehouse.media(user, params.supplierId, params.fileId);
    return this.files.presignAuthorized(user, id);
  }

  @RequireWarehouse('contacts')
  @Get('suppliers/:supplierId/documents/:kind')
  @ApiOperation({ summary: 'Tải giấy phép hoặc danh thiếp đã kiểm tra của nhà cung cấp' })
  async document(
    @CurrentUser() user: AccessPayload,
    @Param(new ZodValidationPipe(documentParams))
    params: { supplierId: string; kind: 'license' | 'card' },
  ) {
    const id = await this.warehouse.supplierDocument(user, params.supplierId, params.kind);
    return this.files.presignAuthorized(user, id);
  }

  @WarehouseView()
  @Get(':productId')
  @ApiOperation({
    summary: 'Chi tiết sản phẩm: toàn bộ NCC đã báo giá + biến động giá theo thời điểm & số lượng',
  })
  getProductDetail(@CurrentUser() user: AccessPayload, @Param('productId') productId: string) {
    return this.warehouse.getProductDetail(user, productId);
  }

  @RequireWarehouse('contacts', 'costs')
  @Post('re-quote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Hỏi lại giá nhanh theo thời điểm (快速重新询价) — tái sử dụng 100% thông số TQ & ảnh mẫu',
  })
  reQuote(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(sourcingWarehouseRequoteSchema))
    body: SourcingWarehouseRequoteInput,
  ) {
    return this.warehouse.buildAndDispatchReQuote(user, body);
  }
}
