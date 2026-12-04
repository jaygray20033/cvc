import { Module } from '@nestjs/common';

import { S3Service } from '../common/storage/s3.service';
import { EKYC_PROVIDER, ManualEkycProvider } from './ekyc-provider';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';
import { KycAdminController } from './kyc-admin.controller';

// KYC document upload + manual review (P2.12–P2.14 / P5.17). `ManualEkycProvider`
// is bound to `EKYC_PROVIDER` with zero external SDK/vendor dependencies.
@Module({
  controllers: [KycController, KycAdminController],
  providers: [
    KycService,
    S3Service,
    ManualEkycProvider,
    { provide: EKYC_PROVIDER, useExisting: ManualEkycProvider },
  ],
  exports: [KycService, EKYC_PROVIDER],
})
export class KycModule {}
