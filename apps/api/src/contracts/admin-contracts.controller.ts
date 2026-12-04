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
  type ActivateContractTemplateInput,
  activateContractTemplateSchema,
  type ApproveContractTemplateInput,
  approveContractTemplateSchema,
  type CancelContractInput,
  cancelContractSchema,
  type CatalogQueryInput,
  catalogQuerySchema,
  type ConfirmPartyInput,
  confirmPartySchema,
  type CreateContractFromOwnerInput,
  createContractFromOwnerSchema,
  type CreateContractTemplateInput,
  createContractTemplateSchema,
  type ListContractTemplatesQueryInput,
  listContractTemplatesQuerySchema,
  type ListProviderEventsQueryInput,
  listProviderEventsQuerySchema,
  type RejectContractInput,
  rejectContractSchema,
  type RenderContractInput,
  renderContractSchema,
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

  // ---- P5.4 templates + server-side rendering ----------------------------

  @Get('templates')
  @ApiOperation({ summary: 'Danh sách mẫu hợp đồng theo loại (kèm trạng thái duyệt)' })
  templates(
    @Query(new ZodValidationPipe(listContractTemplatesQuerySchema))
    query: ListContractTemplatesQueryInput,
  ) {
    return this.contracts.listTemplates(query.type);
  }

  @Post('templates')
  @ApiOperation({ summary: 'Tạo phiên bản mẫu hợp đồng mới (chưa kích hoạt)' })
  createTemplate(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createContractTemplateSchema)) body: CreateContractTemplateInput,
  ) {
    return this.contracts.createTemplate(actor, body);
  }

  @Post('templates/:templateId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ghi nhận pháp lý đã duyệt mẫu hợp đồng' })
  approveTemplate(
    @CurrentUser() actor: AccessPayload,
    @Param('templateId') templateId: string,
    @Body(new ZodValidationPipe(approveContractTemplateSchema)) body: ApproveContractTemplateInput,
  ) {
    return this.contracts.approveTemplate(actor, templateId, body);
  }

  @Post('templates/:templateId/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Kích hoạt/hủy kích hoạt mẫu (chỉ một mẫu active mỗi loại)' })
  activateTemplate(
    @CurrentUser() actor: AccessPayload,
    @Param('templateId') templateId: string,
    @Body(new ZodValidationPipe(activateContractTemplateSchema))
    body: ActivateContractTemplateInput,
  ) {
    return this.contracts.activateTemplate(actor, templateId, body);
  }

  @Post('from-owner')
  @ApiOperation({ summary: 'Tạo hợp đồng từ đơn hàng/lượt tham gia/đăng ký nhận bán' })
  createFromOwner(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createContractFromOwnerSchema)) body: CreateContractFromOwnerInput,
  ) {
    return this.contracts.createFromOwner(actor, body);
  }

  @Post(':id/render')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Render PDF (font nhúng) từ mẫu + dữ liệu chủ sở hữu' })
  render(
    @CurrentUser() actor: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(renderContractSchema)) body: RenderContractInput,
  ) {
    return this.contracts.renderDocument(actor, id, body);
  }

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
