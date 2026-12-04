import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { FilesModule } from '../files/files.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminCampaignsController } from './admin-campaigns.controller';
import { AdminParticipationsController } from './admin-participations.controller';
import { CampaignClosingService } from './campaign-closing.service';
import { CampaignGoodsService } from './campaign-goods.service';
import { AdminReturnsController, MyReturnsController } from './campaign-returns.controller';
import { CampaignReturnsService } from './campaign-returns.service';
import { CampaignStageService } from './campaign-stage.service';
import { PublicCampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import {
  AdminParticipantOverviewController,
  MyParticipantOverviewController,
} from './participant-overview.controller';
import { ParticipantOverviewService } from './participant-overview.service';
import {
  MyParticipationGoodsController,
  ParticipationsController,
} from './participations.controller';
import { ParticipationsService } from './participations.service';

// P4.29/P4.30 — mua hộ campaigns: admin/sales management + public reads.
// P4.32 — sign/pay a participation; P4.33 — closing a lot.
// P4.34 — stage machine; P4.35 — inbound stock + goods split.
// P4.36 — the 45-day + 3% return program.
// P4.37 — participant tracking, statements and reconciliation.
@Module({
  imports: [PrismaModule, NotificationsModule, LedgerModule, FilesModule, PaymentsModule],
  controllers: [
    AdminCampaignsController,
    PublicCampaignsController,
    ParticipationsController,
    AdminParticipationsController,
    MyParticipationGoodsController,
    MyReturnsController,
    AdminReturnsController,
    MyParticipantOverviewController,
    AdminParticipantOverviewController,
  ],
  providers: [
    CampaignsService,
    ParticipationsService,
    CampaignClosingService,
    CampaignStageService,
    CampaignGoodsService,
    CampaignReturnsService,
    ParticipantOverviewService,
  ],
  exports: [
    CampaignsService,
    ParticipationsService,
    CampaignClosingService,
    CampaignStageService,
    CampaignGoodsService,
    CampaignReturnsService,
    ParticipantOverviewService,
  ],
})
export class CampaignsModule {}
