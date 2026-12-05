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
  type AdminBulkImportInput,
  adminBulkImportSchema,
  AdminImportService,
  type ImportEntity,
  importEntitySchema,
} from './admin-import.service';

@ApiTags('admin-imports')
@Roles(Role.Admin)
@AdminGroups('admin_ops', 'admin_super')
@Controller('admin/imports')
export class AdminImportController {
  constructor(private readonly imports: AdminImportService) {}

  private parseEntity(raw: string): ImportEntity {
    const parsed = importEntitySchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_IMPORT_ENTITY',
        message: 'Loại dữ liệu import chỉ hỗ trợ: products, suppliers, stores.',
      });
    }
    return parsed.data;
  }

  @Get(':entity/template')
  @ApiOperation({ summary: 'Tải file CSV mẫu & hướng dẫn cột dữ liệu thật (C1)' })
  getTemplate(
    @Param('entity') entityParam: string,
    @Query('download') download: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const entity = this.parseEntity(entityParam);
    const tpl = this.imports.getTemplate(entity);
    if (download === '1') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${tpl.fileName}"`);
      return `\uFEFF${tpl.csvText}`;
    }
    return tpl;
  }

  @Post(':entity')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Kiểm tra trước (dryRun) hoặc import hàng loạt CSV/XLSX (C1)' })
  runImport(
    @CurrentUser() actor: AccessPayload,
    @Param('entity') entityParam: string,
    @Body(new ZodValidationPipe(adminBulkImportSchema)) body: AdminBulkImportInput,
  ) {
    const entity = this.parseEntity(entityParam);
    return this.imports.importEntity(actor, entity, body);
  }
}
