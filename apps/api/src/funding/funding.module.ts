import { Module } from '@nestjs/common';

import { AdminFundingController } from './admin-funding.controller';
import { FundingController } from './funding.controller';
import { FundingService } from './funding.service';

// P4.50 — funding referral: applications, documents, review, forward to an
// appraisal partner and record the partner's decision. Prisma/Audit/
// Notifications are global.
@Module({
  controllers: [FundingController, AdminFundingController],
  providers: [FundingService],
  exports: [FundingService],
})
export class FundingModule {}
