import { Role } from '@cvc/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { S3Service } from '../common/storage/s3.service';
import { type PresignFileInput, presignFileSchema } from '../files/files.dto';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';
import { type ProductionReadyInput, productionReadySchema } from '../production/production.dto';
import { ProductionService } from '../production/production.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  type ShipSampleInput,
  shipSampleSchema,
  type UploadSampleInput,
  uploadSampleSchema,
} from '../samples/samples.dto';
import { SamplesService } from '../samples/samples.service';
import {
  type ContractClauseInput,
  contractClauseSchema,
  type CreateOfferInput,
  createOfferSchema,
  type SaveDealTermsInput,
  saveDealTermsSchema,
  type SendDealRoomMessageInput,
  sendDealRoomMessageSchema,
} from './deal-rooms.dto';
import { DealRoomsService } from './deal-rooms.service';
import { GuestInviteService } from './guest-invite.service';
import { DealRoomMessagesService } from './messages.service';
import { OffersService } from './offers.service';

const issueSchema = z.object({ withPin: z.boolean().default(true) });
const claimSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  name: z.string().trim().min(1).max(120),
  pin: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});

@Controller('deal-rooms')
@Roles(Role.Admin, Role.Sales)
export class GuestInviteController {
  constructor(
    private readonly invites: GuestInviteService,
    private readonly realtime: RealtimeService,
  ) {}
  @Post(':roomId/guest-invite')
  issue(
    @CurrentUser() actor: AccessPayload,
    @Param('roomId') id: string,
    @Body(new ZodValidationPipe(issueSchema)) input: z.infer<typeof issueSchema>,
  ) {
    return this.invites.issue(actor, id, input.withPin);
  }
  @Post(':roomId/guest-invite/revoke')
  async revoke(@CurrentUser() actor: AccessPayload, @Param('roomId') id: string) {
    const result = await this.invites.revoke(actor, id);
    this.realtime.disconnectGuest(id);
    return result;
  }
}

@Controller('guest/deals')
@Public()
export class GuestRoomController {
  constructor(
    private readonly invites: GuestInviteService,
    private readonly messages: DealRoomMessagesService,
    private readonly offers: OffersService,
    private readonly files: FilesService,
    private readonly rooms: DealRoomsService,
    private readonly storage: S3Service,
    private readonly prisma: PrismaService,
    private readonly samples: SamplesService,
    private readonly production: ProductionService,
  ) {}
  @Post('claim')
  claim(@Body(new ZodValidationPipe(claimSchema)) input: z.infer<typeof claimSchema>) {
    return this.invites.claim(input.token, input.name, input.pin);
  }
  @Get(':id')
  async view(@Param('id') id: string, @Headers('authorization') header?: string) {
    const { actor, readonly, currency, orderId } = await this.invites.session(header, id, false);
    const [chat, offers, terms, roster, samples] = await Promise.all([
      this.messages.list(actor, id, { limit: 50 }),
      this.offers.list(actor, id),
      this.offers.getTerms(actor, id),
      this.rooms.listMembers(actor, id),
      orderId ? this.samples.list(actor, orderId, orderId) : null,
    ]);
    return {
      readonly,
      currency,
      messages: chat.messages,
      offers,
      terms,
      members: roster.members,
      payments: terms.payments,
      orderStatus: terms.orderStatus,
      samples:
        samples?.items.map(({ id, sampleNo, status, note, carrier, trackingNo }) => ({
          id,
          sampleNo,
          status,
          note,
          carrier,
          trackingNo,
        })) ?? [],
    };
  }
  @Post(':id/production/ready')
  async productionReady(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(productionReadySchema)) input: ProductionReadyInput,
  ) {
    const { actor, orderId } = await this.invites.session(header, id, true);
    if (!orderId) throw new NotFoundException();
    return this.production.ready(actor, orderId, input, orderId);
  }
  @Post(':id/samples/:sampleId/upload')
  async uploadSample(
    @Param('id') id: string,
    @Param('sampleId') sampleId: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(uploadSampleSchema)) input: UploadSampleInput,
  ) {
    const { actor, orderId } = await this.invites.session(header, id, true);
    if (!orderId) throw new NotFoundException();
    return this.samples.upload(actor, sampleId, input, orderId);
  }
  @Post(':id/samples/:sampleId/ship')
  async shipSample(
    @Param('id') id: string,
    @Param('sampleId') sampleId: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(shipSampleSchema)) input: ShipSampleInput,
  ) {
    const { actor, orderId } = await this.invites.session(header, id, true);
    if (!orderId) throw new NotFoundException();
    return this.samples.ship(actor, sampleId, input, orderId);
  }
  @Post(':id/contracts/:contractId/clauses')
  async addClause(
    @Param('id') roomId: string,
    @Param('contractId') contractId: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(contractClauseSchema)) input: ContractClauseInput,
  ) {
    const { actor } = await this.invites.session(header, roomId, true);
    return this.rooms.addContractClause(actor, roomId, contractId, input);
  }
  @Get(':id/contracts/:contractId/document')
  async document(
    @Param('id') id: string,
    @Param('contractId') contractId: string,
    @Headers('authorization') header: string,
  ) {
    const { orderId } = await this.invites.session(header, id, false);
    if (!orderId) throw new NotFoundException();
    const contract = await this.prisma.contract.findFirst({
      where: { id: contractId, ownerType: 'sourcing_order', ownerId: orderId },
      select: { documentFileKey: true },
    });
    if (!contract?.documentFileKey) throw new NotFoundException();
    return {
      url: await this.storage.presignGet(this.storage.privateBucket, contract.documentFileKey),
    };
  }
  @Post(':id/messages')
  async send(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(sendDealRoomMessageSchema)) input: SendDealRoomMessageInput,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.messages.send(actor, id, input);
  }
  @Post(':id/messages/:messageId/read')
  async markRead(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Headers('authorization') header: string,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.messages.markRead(actor, id, { messageId });
  }
  @Post(':id/offers')
  async offer(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(createOfferSchema)) input: CreateOfferInput,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.offers.create(actor, id, input);
  }
  @Post(':id/offers/:offerId/accept')
  async accept(
    @Param('id') id: string,
    @Param('offerId') offerId: string,
    @Headers('authorization') header: string,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.offers.accept(actor, offerId, id);
  }
  @Post(':id/terms')
  async saveTerms(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(saveDealTermsSchema)) input: SaveDealTermsInput,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.offers.saveTerms(actor, id, input);
  }
  @Post(':id/confirm-terms')
  async confirmTerms(@Param('id') id: string, @Headers('authorization') header: string) {
    const { actor } = await this.invites.session(header, id, true);
    return this.offers.lockTerms(actor, id);
  }
  @Post(':id/files')
  async upload(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(presignFileSchema)) input: PresignFileInput,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    if (input.purpose !== 'general') throw new BadRequestException();
    return this.files.presign(actor, input);
  }
  @Post(':id/files/:fileId/confirm')
  async confirm(
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Headers('authorization') header: string,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.files.confirm(actor, fileId);
  }
  @Get(':id/attachments/:attachmentId')
  async download(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Headers('authorization') header: string,
  ) {
    const { actor } = await this.invites.session(header, id, false);
    return this.files.downloadRoomAttachment(actor, id, attachmentId);
  }
}
