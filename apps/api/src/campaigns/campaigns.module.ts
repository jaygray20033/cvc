import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { FilesModule } from '../files/files.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminCampaignsController } from './admin-campaigns.controller';
import { AdminParticipationsController } from './admin-participations.controller';
import { CampaignClosingService } from './campaign-closing.service';
import { CampaignGoodsService } from './campaign-goods.service';
import { CampaignStageService } from './campaign-stage.service';
import { PublicCampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import {
  MyParticipationGoodsController,
  ParticipationsController,
} from './participations.controller';
import { ParticipationsService } from './participations.service';

// P4.29/P4.30 — mua hộ campaigns: admin/sales management + public reads.
// P4.32 — sign/pay a participation; P4.33 — closing a lot.
// P4.34 — stage machine; P4.35 — inbound stock + goods split.
@Module({
  imports: [PrismaModule, NotificationsModule, LedgerModule, FilesModule],
  controllers: [
    AdminCampaignsController,
    PublicCampaignsController,
    ParticipationsController,
    AdminParticipationsController,
    MyParticipationGoodsController,
  ],
  providers: [
    CampaignsService,
    ParticipationsService,
    CampaignClosingService,
    CampaignStageService,
    CampaignGoodsService,
  ],
  exports: [
    CampaignsService,
    ParticipationsService,
    CampaignClosingService,
    CampaignStageService,
    CampaignGoodsService,
  ],
})
export class CampaignsModule {}
