import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { FilesModule } from '../files/files.module';
import { AdminFxController, FxRatesController } from './fx.controller';
import { FxService } from './fx.service';

// P5.14 — Manual international / CNY settlements & two-person approved exchange rates.
@Module({
  imports: [LedgerModule, FilesModule],
  controllers: [FxRatesController, AdminFxController],
  providers: [FxService],
  exports: [FxService],
})
export class FxModule {}
