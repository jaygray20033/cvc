import { Role } from '@cvc/shared';
import {
  BadRequestException,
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

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type AdjustInvoiceInput,
  adjustInvoiceSchema,
  type CreateManualInvoiceInput,
  createManualInvoiceSchema,
  type ExportInvoicesQueryInput,
  exportInvoicesQuerySchema,
  type ListInvoicesQueryInput,
  listInvoicesQuerySchema,
  type MarkInvoiceExemptionInput,
  markInvoiceExemptionSchema,
} from './invoices.dto';
import { InvoicesService } from './invoices.service';

// P5.20 — Admin finance / accountant endpoints for manual e-invoices.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_finance', 'admin_super')
@Controller('admin/invoices')
export class AdminInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Post()
  @ApiOperation({
    summary: 'Ghi nhận hóa đơn điện tử xuất thủ công gắn với khoản thu và gửi email cho khách',
  })
  create(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(createManualInvoiceSchema)) body: CreateManualInvoiceInput,
  ) {
    return this.invoices.createManualInvoice(user, body);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách hóa đơn điện tử đã ghi nhận' })
  list(@Query(new ZodValidationPipe(listInvoicesQuerySchema)) query: ListInvoicesQueryInput) {
    return this.invoices.listAdmin(query);
  }

  @Get('unbilled')
  @ApiOperation({
    summary: 'Hàng đợi khoản đã thu chưa có hóa đơn (hoặc đã đánh dấu không xuất)',
  })
  unbilled() {
    return this.invoices.listUnbilled();
  }

  @Post('exemptions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đánh dấu khoản thu "không xuất hóa đơn" kèm lý do' })
  markExemption(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(markInvoiceExemptionSchema)) body: MarkInvoiceExemptionInput,
  ) {
    return this.invoices.markExemption(user, body);
  }

  @Get('export')
  @ApiOperation({ summary: 'Xuất sổ hóa đơn điện tử & khoản chưa xuất (xlsx/csv/json)' })
  async exportRegister(
    @Query(new ZodValidationPipe(exportInvoicesQuerySchema)) query: ExportInvoicesQueryInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.invoices.exportRegister(query);
    if ('body' in out) {
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.send(out.body);
      return;
    }
    return out;
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết hóa đơn + chuỗi lịch sử điều chỉnh/thay thế/hủy' })
  detail(@Param('id') id: string) {
    return this.invoices.getAdminDetail(id);
  }

  @Post(':id/adjust')
  @ApiOperation({
    summary: 'Hủy / điều chỉnh / thay thế hóa đơn bằng bản ghi mới kèm lý do (không sửa bản cũ)',
  })
  adjust(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adjustInvoiceSchema)) body: AdjustInvoiceInput,
  ) {
    return this.invoices.adjustInvoice(user, id, body);
  }
}

// P5.20 — Customer-facing invoice list & PDF/XML download.
@ApiTags('invoices')
@Roles()
@Controller('me/invoices')
export class MyInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách hóa đơn điện tử của tôi' })
  listMine(@CurrentUser() user: AccessPayload) {
    return this.invoices.listMine(user);
  }
}

@ApiTags('invoices')
@Roles()
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Xem chi tiết hóa đơn điện tử (chủ sở hữu hoặc admin tài chính)' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.invoices.getDetailForViewer(user, id);
  }

  @Get(':id/files/:fileKind/download')
  @ApiOperation({ summary: 'Lấy link presigned tải PDF hoặc XML hóa đơn điện tử' })
  downloadFile(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('fileKind') fileKind: string,
  ) {
    if (fileKind !== 'pdf' && fileKind !== 'xml') {
      throw new BadRequestException('Loại tệp hóa đơn chỉ hỗ trợ pdf hoặc xml.');
    }
    return this.invoices.downloadInvoiceFile(user, id, fileKind);
  }
}
