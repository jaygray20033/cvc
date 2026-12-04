import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ListContractsQueryInput,
  listContractsQuerySchema,
  type SignLinkQueryInput,
  signLinkQuerySchema,
} from './contracts.dto';
import { ContractsService } from './contracts.service';

// P5.3 — contract reads for the parties (buyer/supplier/retailer) and staff.
// The service narrows every query to contracts the caller participates in;
// staff (admin/sales/inspector) see all contracts.
@ApiTags('contracts')
@Roles()
@Controller('contracts')
export class ContractsController {
  constructor(private readonly contracts: ContractsService) {}

  @Get()
  @ApiOperation({ summary: 'Hợp đồng của tôi (staff xem được tất cả)' })
  list(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(listContractsQuerySchema)) query: ListContractsQueryInput,
  ) {
    return this.contracts.list(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết hợp đồng + các bên + bản ký' })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.contracts.detail(user, id);
  }

  @Get(':id/sign-url')
  @ApiOperation({ summary: 'Link ký (vContract) hoặc hướng dẫn ký thủ công' })
  signUrl(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(signLinkQuerySchema)) query: SignLinkQueryInput,
  ) {
    return this.contracts.signLink(user, id, query.partyId);
  }

  @Get(':id/document')
  @ApiOperation({ summary: 'Link tải PDF gốc có hạn' })
  document(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.contracts.documentUrl(user, id);
  }

  @Get(':id/signed-file')
  @ApiOperation({ summary: 'Link tải bản hợp đồng đã ký có hạn' })
  signedFile(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.contracts.signedFileUrl(user, id);
  }
}
