import { Global, Module } from '@nestjs/common';

import { SourcingDataSeparationService } from './sourcing-data-separation.service';

@Global()
@Module({
  providers: [SourcingDataSeparationService],
  exports: [SourcingDataSeparationService],
})
export class SourcingOpsModule {}
