import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminCampaignsController } from './admin-campaigns.controller';
import { AdminParticipationsController } from './admin-participations.controller';
import { CampaignClosingService } from './campaign-closing.service';
import { PublicCampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { ParticipationsController } from './participations.controller';
import { ParticipationsService } from './participations.service';

// P4.29/P4.30 — mua hộ campaigns: admin/sales management + public reads.
// P4.32 — sign/pay a participation; P4.33 — closing a lot.
@Module({
  imports: [PrismaModule, NotificationsModule, LedgerModule],
  controllers: [
    AdminCampaignsController,
    PublicCampaignsController,
    ParticipationsController,
    AdminParticipationsController,
  ],
  providers: [CampaignsService, ParticipationsService, CampaignClosingService],
  exports: [CampaignsService, ParticipationsService, CampaignClosingService],
})
export class CampaignsModule {}
