import { Global, Module } from '@nestjs/common';

import { CnSourcingController } from './cn-sourcing.controller';
import { CnSourcingService } from './cn-sourcing.service';
import { SourcingDataSeparationService } from './sourcing-data-separation.service';
import { VnIntakeController } from './vn-intake.controller';
import { VnIntakeService } from './vn-intake.service';

@Global()
@Module({
  controllers: [VnIntakeController, CnSourcingController],
  providers: [SourcingDataSeparationService, VnIntakeService, CnSourcingService],
  exports: [SourcingDataSeparationService, VnIntakeService, CnSourcingService],
})
export class SourcingOpsModule {}
