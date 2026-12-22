import { Role } from '@cvc/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  StreamableFile,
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
  type ListDealRoomMessagesInput,
  listDealRoomMessagesSchema,
  type SaveDealTermsInput,
  saveDealTermsSchema,
  type SendDealRoomMessageInput,
  sendDealRoomMessageSchema,
} from './deal-rooms.dto';
import { DealRoomsService } from './deal-rooms.service';
import { DealSupportService, requestSupportSchema } from './deal-support.service';
import { GuestInviteService } from './guest-invite.service';
import { DealRoomMessagesService } from './messages.service';
import { OffersService } from './offers.service';
import { TranslationsService } from './translations.service';

const issueSchema = z.object({ withPin: z.boolean().default(true) });
const previewSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const claimSchema = previewSchema.extend({
  name: z.string().trim().min(1).max(60),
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
    private readonly translations: TranslationsService,
    private readonly offers: OffersService,
    private readonly files: FilesService,
    private readonly rooms: DealRoomsService,
    private readonly storage: S3Service,
    private readonly prisma: PrismaService,
    private readonly samples: SamplesService,
    private readonly production: ProductionService,
    private readonly support: DealSupportService,
  ) {}
  @Get(':id/support')
  @Header('Cache-Control', 'private, no-store')
  async supportState(@Param('id') id: string, @Headers('authorization') header: string) {
    const { actor } = await this.invites.session(header, id, false);
    return this.support.state(actor, id);
  }
  @Post(':id/support')
  async requestHelp(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(requestSupportSchema)) body: z.infer<typeof requestSupportSchema>,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.support.change(actor, id, { kind: 'request', requestKey: body.requestKey });
  }
  @Post('preview')
  preview(@Body(new ZodValidationPipe(previewSchema)) input: z.infer<typeof previewSchema>) {
    return this.invites.preview(input.token);
  }
  @Post('claim')
  claim(@Body(new ZodValidationPipe(claimSchema)) input: z.infer<typeof claimSchema>) {
    return this.invites.claim(input.token, input.name, input.pin);
  }
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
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
      guestName: roster.members.find((member) => member.userId === actor.sub)?.name,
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
  @Header('Cache-Control', 'private, no-store')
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
    return new StreamableFile(
      await this.storage.getObjectStream(this.storage.privateBucket, contract.documentFileKey),
      { type: 'application/pdf', disposition: 'attachment; filename="contract.pdf"' },
    );
  }
  @Get(':id/messages')
  @Header('Cache-Control', 'private, no-store')
  async history(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Query(new ZodValidationPipe(listDealRoomMessagesSchema)) query: ListDealRoomMessagesInput,
  ) {
    const { actor } = await this.invites.session(header, id, false);
    return this.messages.list(actor, id, query);
  }

  @Post(':id/messages/:messageId/translate')
  async translate(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Headers('authorization') header: string,
    @Query('lang', new ZodValidationPipe(z.enum(['zh', 'vi']))) lang: 'zh' | 'vi',
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.translations.translate(actor, messageId, lang, id, () =>
      this.invites.session(header, id, true),
    );
  }

  @Post(':id/messages')
  async send(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(sendDealRoomMessageSchema)) input: SendDealRoomMessageInput,
  ) {
    const { actor, guestName } = await this.invites.session(header, id, true);
    return this.messages.send(actor, id, input, guestName);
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
  @Header('Cache-Control', 'private, no-store')
  async download(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Headers('authorization') header: string,
  ) {
    const { actor } = await this.invites.session(header, id, false);
    const { stream, mime } = await this.files.guestRoomAttachment(actor, id, attachmentId);
    const extension = mime.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
    return new StreamableFile(stream, {
      type: mime,
      disposition: 'attachment; filename="attachment.' + extension + '"',
    });
  }
}
