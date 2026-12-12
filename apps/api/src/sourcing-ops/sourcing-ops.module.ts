import { Global, Module } from '@nestjs/common';

import { SourcingDataSeparationService } from './sourcing-data-separation.service';
import { VnIntakeController } from './vn-intake.controller';
import { VnIntakeService } from './vn-intake.service';

@Global()
@Module({
  controllers: [VnIntakeController],
  providers: [SourcingDataSeparationService, VnIntakeService],
  exports: [SourcingDataSeparationService, VnIntakeService],
})
export class SourcingOpsModule {}
