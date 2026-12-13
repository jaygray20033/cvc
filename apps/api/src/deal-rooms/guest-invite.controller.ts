import { Role } from '@cvc/shared';
import { BadRequestException, Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { z } from 'zod';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { type PresignFileInput, presignFileSchema } from '../files/files.dto';
import { FilesService } from '../files/files.service';
import {
  type CreateOfferInput,
  createOfferSchema,
  type SendDealRoomMessageInput,
  sendDealRoomMessageSchema,
} from './deal-rooms.dto';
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
  constructor(private readonly invites: GuestInviteService) {}
  @Post(':roomId/guest-invite')
  issue(
    @CurrentUser() actor: AccessPayload,
    @Param('roomId') id: string,
    @Body(new ZodValidationPipe(issueSchema)) input: z.infer<typeof issueSchema>,
  ) {
    return this.invites.issue(actor, id, input.withPin);
  }
  @Post(':roomId/guest-invite/revoke')
  revoke(@CurrentUser() actor: AccessPayload, @Param('roomId') id: string) {
    return this.invites.revoke(actor, id);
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
  ) {}
  @Post('claim')
  claim(@Body(new ZodValidationPipe(claimSchema)) input: z.infer<typeof claimSchema>) {
    return this.invites.claim(input.token, input.name, input.pin);
  }
  @Get(':id')
  async view(@Param('id') id: string, @Headers('authorization') header?: string) {
    const { actor, readonly, currency } = await this.invites.session(header, id, false);
    const [chat, offers, terms] = await Promise.all([
      this.messages.list(actor, id, { limit: 50 }),
      this.offers.list(actor, id),
      this.offers.getTerms(actor, id),
    ]);
    return { readonly, currency, messages: chat.messages, offers, terms };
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
  @Post(':id/offers')
  async offer(
    @Param('id') id: string,
    @Headers('authorization') header: string,
    @Body(new ZodValidationPipe(createOfferSchema)) input: CreateOfferInput,
  ) {
    const { actor } = await this.invites.session(header, id, true);
    return this.offers.create(actor, id, input);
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
