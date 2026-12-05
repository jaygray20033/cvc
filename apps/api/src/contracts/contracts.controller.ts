import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireKyc } from '../common/decorators/require-kyc.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ListContractsQueryInput,
  listContractsQuerySchema,
  type SendContractInput,
  sendContractSchema,
  type SignedFileInput,
  signedFileSchema,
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

  // P5.5 — the part-facing send path (staff only, enforced in the service) so
  // integrations do not need the /admin prefix. The admin controller keeps its
  // own alias for the operations UI.
  @Post(':id/send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Gửi hợp đồng đang nháp (admin/sales)' })
  send(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sendContractSchema)) body: SendContractInput,
  ) {
    return this.contracts.send(actor, id, body);
  }

  @Get(':id/versions')
  @ApiOperation({ summary: 'Lịch sử phiên bản nội dung/PDF của hợp đồng' })
  versions(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.contracts.listVersions(user, id);
  }

  @Get(':id/versions/:version/document')
  @ApiOperation({ summary: 'Link tải PDF của một phiên bản (chỉ bản đã render)' })
  versionDocument(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('version') version: string,
  ) {
    return this.contracts.versionDocumentUrl(user, id, Number(version));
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

  @Post('owner/participation/:participationId')
  @RequireKyc('BASIC')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Người tham gia khởi tạo/mở luồng ký thỏa thuận tham gia lô (manual hoặc vContract)',
  })
  prepareParticipationContract(
    @CurrentUser() user: AccessPayload,
    @Param('participationId') participationId: string,
  ) {
    return this.contracts.prepareParticipationContract(user, participationId);
  }

  @Post('owner/retail-registration/:registrationId')
  @RequireKyc('BASIC')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Điểm bán khởi tạo/mở luồng ký thỏa thuận nhận bán giùm (manual hoặc vContract — F39)',
  })
  prepareRetailRegistrationContract(
    @CurrentUser() user: AccessPayload,
    @Param('registrationId') registrationId: string,
  ) {
    return this.contracts.prepareRetailRegistrationContract(user, registrationId);
  }

  @Post(':id/signed-file')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Bên ký tải bản hợp đồng PDF đã ký lên (driver manual — F25)',
  })
  uploadPartySignedFile(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(signedFileSchema)) body: SignedFileInput,
  ) {
    return this.contracts.partyUploadSignedFile(user, id, body);
  }
}
