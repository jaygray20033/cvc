import { Global, Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module';
import { AdminTeamsController } from './admin-teams.controller';
import { CnSourcingController } from './cn-sourcing.controller';
import { CnSourcingService } from './cn-sourcing.service';
import { RfqAccessService } from './rfq-access.service';
import { RfqFilesController } from './rfq-files.controller';
import { RfqTranslationService } from './rfq-translation.service';
import { SourcingDataSeparationService } from './sourcing-data-separation.service';
import { SourcingWarehouseController } from './sourcing-warehouse.controller';
import { SourcingWarehouseService } from './sourcing-warehouse.service';
import { ThreadController } from './thread.controller';
import { VnIntakeController } from './vn-intake.controller';
import { VnIntakeService } from './vn-intake.service';

@Global()
@Module({
  imports: [FilesModule],
  controllers: [
    ThreadController,
    AdminTeamsController,
    VnIntakeController,
    CnSourcingController,
    RfqFilesController,
    SourcingWarehouseController,
  ],
  providers: [
    RfqAccessService,
    RfqTranslationService,
    SourcingDataSeparationService,
    VnIntakeService,
    CnSourcingService,
    SourcingWarehouseService,
  ],
  exports: [
    RfqAccessService,
    SourcingDataSeparationService,
    VnIntakeService,
    CnSourcingService,
    SourcingWarehouseService,
  ],
})
export class SourcingOpsModule {}
