import { Global, Module } from '@nestjs/common';

import { NOTIFICATION_CHANNELS } from './notification-channel';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

// Notification engine (P2.18 / P5.18). Global so any domain service can emit
// events via `in_app` + `email` (no SMS/ZNS per D13); `NOTIFICATION_CHANNELS`
// stays bound as an empty array so future channels can plug in cleanly.
@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, { provide: NOTIFICATION_CHANNELS, useValue: [] }],
  exports: [NotificationsService, NOTIFICATION_CHANNELS],
})
export class NotificationsModule {}
