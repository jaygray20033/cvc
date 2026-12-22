import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { FilesModule } from '../files/files.module';
import { ProductionModule } from '../production/production.module';
import { RedisService } from '../redis/redis.service';
import { SamplesModule } from '../samples/samples.module';
import { DealRoomsController } from './deal-rooms.controller';
import { DealRoomsService } from './deal-rooms.service';
import { DealSupportService } from './deal-support.service';
import { GuestInviteController, GuestRoomController } from './guest-invite.controller';
import { GuestInviteModule } from './guest-invite.module';
import { MessagesController } from './messages.controller';
import { DealRoomMessagesService } from './messages.service';
import { OffersController } from './offers.controller';
import { OffersService } from './offers.service';
import { chatProvider, TRANSLATION_PROVIDER } from './translation.provider';
import { TranslationsService } from './translations.service';

// P4.12–P4.15 — private Deal Room reads, invitations, chat, message
// translation, offers/counter-offers and locked terms.
// Prisma/Realtime/Redis/Settings are global; FilesModule provides the
// attachment gate.
@Module({
  imports: [FilesModule, GuestInviteModule, ProductionModule, SamplesModule],
  controllers: [
    GuestInviteController,
    GuestRoomController,
    DealRoomsController,
    MessagesController,
    OffersController,
  ],
  providers: [
    DealSupportService,
    DealRoomsService,
    DealRoomMessagesService,
    OffersService,
    TranslationsService,
    {
      provide: TRANSLATION_PROVIDER,
      useFactory: chatProvider,
      inject: [ConfigService, RedisService],
    },
  ],
  exports: [
    DealRoomsService,
    DealRoomMessagesService,
    OffersService,
    TranslationsService,
    DealSupportService,
  ],
})
export class DealRoomsModule {}
