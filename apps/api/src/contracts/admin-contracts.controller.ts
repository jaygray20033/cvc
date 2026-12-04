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
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type CancelContractInput,
  cancelContractSchema,
  type CatalogQueryInput,
  catalogQuerySchema,
  type ConfirmPartyInput,
  confirmPartySchema,
  type ListProviderEventsQueryInput,
  listProviderEventsQuerySchema,
  type RejectContractInput,
  rejectContractSchema,
  type SendContractInput,
  sendContractSchema,
  type SignedFileInput,
  signedFileSchema,
  type StartSigningInput,
  startSigningSchema,
  type UpdatePartyInput,
  updatePartySchema,
} from './contracts.dto';
import { ContractsService } from './contracts.service';
import { VcontractCatalogService } from './vcontract-catalog.service';

// P5.3 — operations UI. `manual` is the default driver, so these endpoints are
// the normal path: attach the rendered PDF, send (local state only), upload the
// signed copy and confirm each party. When CONTRACT_PROVIDER=vcontract the
// same endpoints drive the real API and the signed file is downloaded
// automatically after MOIT_DONE.
@ApiTags('admin')
@Roles(Role.Admin, Role.Sales)
@Controller('admin/contracts')
export class AdminContractsController {
  constructor(
    private readonly contracts: ContractsService,
    private readonly catalog: VcontractCatalogService,
  ) {}

  @Post(':id/document')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Gắn PDF gốc cho hợp đồng nháp' })
  attachDocument(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sendContractSchema)) body: SendContractInput,
  ) {
    return this.contracts.attachDocument(actor, id, body);
  }

  @Post(':id/send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Gửi hợp đồng cho nhà cung cấp (manual hoặc vContract)' })
  send(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sendContractSchema)) body: SendContractInput,
  ) {
    return this.contracts.send(actor, id, body);
  }

  @Post(':id/start-sign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bắt đầu luồng ký (vContract); manual chỉ chuyển trạng thái' })
  startSign(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(startSigningSchema)) body: StartSigningInput,
  ) {
    return this.contracts.startSigning(actor, id, body);
  }

  @Post(':id/signed-file')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tải bản đã ký lên (driver manual)' })
  attachSignedFile(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(signedFileSchema)) body: SignedFileInput,
  ) {
    return this.contracts.attachSignedFile(actor, id, body);
  }

  @Post(':id/parties/:partyId/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận một bên đã ký (hai người nếu giá trị lớn)' })
  confirmParty(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Param('partyId') partyId: string,
    @Body(new ZodValidationPipe(confirmPartySchema)) body: ConfirmPartyInput,
  ) {
    return this.contracts.confirmParty(actor, id, partyId, body.note);
  }

  @Patch(':id/parties/:partyId')
  @ApiOperation({ summary: 'Bổ sung dữ liệu bên ký ngoài (giấy tờ, địa chỉ, email...)' })
  updateParty(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Param('partyId') partyId: string,
    @Body(new ZodValidationPipe(updatePartySchema)) body: UpdatePartyInput,
  ) {
    return this.contracts.updateParty(actor, id, partyId, body);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đánh dấu hợp đồng bị từ chối' })
  reject(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectContractSchema)) body: RejectContractInput,
  ) {
    return this.contracts.reject(actor, id, body.reason);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hủy hợp đồng (local + provider nếu có)' })
  cancel(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelContractSchema)) body: CancelContractInput,
  ) {
    return this.contracts.cancel(actor, id, body);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Xóa hợp đồng nháp' })
  remove(@CurrentUser() actor: AccessPayload, @Param('id') id: string) {
    return this.contracts.remove(actor, id);
  }

  @Get('provider-events')
  @ApiOperation({ summary: 'Sự kiện callback vContract đã nhận (raw + trạng thái xử lý)' })
  providerEvents(
    @Query(new ZodValidationPipe(listProviderEventsQuerySchema))
    query: ListProviderEventsQueryInput,
  ) {
    return this.contracts.listProviderEvents(query);
  }

  @Post('provider-events/:eventId/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xử lý lại một sự kiện callback lỗi' })
  retryProviderEvent(@CurrentUser() actor: AccessPayload, @Param('eventId') eventId: string) {
    return this.contracts.retryProviderEvent(actor, eventId);
  }

  @Post('catalog/sync')
  @HttpCode(HttpStatus.OK)
  @AdminGroups('admin_super', 'admin_ops')
  @ApiOperation({ summary: 'Đồng bộ danh mục tỉnh/huyện/xã từ vContract' })
  syncCatalog(@CurrentUser() actor: AccessPayload) {
    return this.catalog.syncAll(actor);
  }

  @Get('catalog/cities')
  @ApiOperation({ summary: 'Danh mục tỉnh/thành đã đồng bộ' })
  cities() {
    return this.catalog.cities();
  }

  @Get('catalog/districts')
  @ApiOperation({ summary: 'Danh mục huyện/quận theo tỉnh' })
  districts(@Query(new ZodValidationPipe(catalogQuerySchema)) query: CatalogQueryInput) {
    return this.catalog.districts(query.cityCode ?? '');
  }

  @Get('catalog/wards')
  @ApiOperation({ summary: 'Danh mục xã/phường theo huyện' })
  wards(@Query(new ZodValidationPipe(catalogQuerySchema)) query: CatalogQueryInput) {
    return this.catalog.wards(query.districtCode ?? '');
  }
}
