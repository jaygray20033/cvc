import { Module } from '@nestjs/common';

import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminCampaignsController } from './admin-campaigns.controller';
import { PublicCampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';

// P4.29/P4.30 — mua hộ campaigns: admin/sales management + public reads.
@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [AdminCampaignsController, PublicCampaignsController],
  providers: [CampaignsService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
