import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ImportBankStatementInput,
  importBankStatementSchema,
  type ListBankStatementsInput,
  listBankStatementsSchema,
  type ListStatementLinesInput,
  listStatementLinesSchema,
} from './reconciliation.dto';
import { ReconciliationService } from './reconciliation.service';

// P4.27 - bank statement imports (finance only). Upload is JSON with the file
// content inline (utf8 CSV/TSV or base64 XLSX) so no multipart types are needed.
@ApiTags('admin')
@Roles(Role.Admin)
@AdminGroups('admin_finance', 'admin_super')
@Controller('admin/bank-statements')
export class BankStatementsController {
  constructor(private readonly reconciliation: ReconciliationService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Nhập sao kê ngân hàng (CSV/TSV utf8 hoặc XLSX base64)' })
  import(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(importBankStatementSchema)) dto: ImportBankStatementInput,
  ) {
    return this.reconciliation.importStatement(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách sao kê đã nhập' })
  list(@Query(new ZodValidationPipe(listBankStatementsSchema)) query: ListBankStatementsInput) {
    return this.reconciliation.listImports(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết sao kê + dòng giao dịch (phân trang)' })
  get(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(listStatementLinesSchema)) query: ListStatementLinesInput,
  ) {
    return this.reconciliation.getImport(id, query);
  }

  @Get(':id/lines')
  @ApiOperation({ summary: 'Dòng giao dịch của sao kê (?status=UNMATCHED|MATCHED|IGNORED)' })
  lines(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(listStatementLinesSchema)) query: ListStatementLinesInput,
  ) {
    return this.reconciliation.listLines(id, query);
  }
}
