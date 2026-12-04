import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { FilesModule } from '../files/files.module';
import { AdminPayoutsController } from './admin-payouts.controller';
import { MyPayoutsController, PayoutsController } from './payouts.controller';
import { PayoutsService } from './payouts.service';

// P4.20 / P5.13 — unified manual disbursements (supplier payouts, customer/participant
// refunds, return payouts). LedgerModule posts the double entry once on mark-paid;
// FilesModule serves presigned disbursement proof images to authorized payees.
@Module({
  imports: [LedgerModule, FilesModule],
  controllers: [AdminPayoutsController, PayoutsController, MyPayoutsController],
  providers: [PayoutsService],
  exports: [PayoutsService],
})
export class PayoutsModule {}
