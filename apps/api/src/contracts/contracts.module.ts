import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { FilesModule } from '../files/files.module';
import { AdminContractsController } from './admin-contracts.controller';
import { ContractPdfService } from './contract-pdf.service';
import { CONTRACT_PROVIDER, type ContractProvider } from './contract-provider.types';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';
import { ManualContractProvider } from './manual-contract.provider';
import { VcontractCatalogService } from './vcontract-catalog.service';
import { VcontractClient } from './vcontract-client';
import { VcontractContractProvider } from './vcontract-contract.provider';
import { VcontractWebhookController } from './vcontract-webhook.controller';

// P5.3 — one provider-neutral service, two drivers. `manual` is the default so
// the platform keeps working while the vContract service is expired; switching
// to the real API is an env change (CONTRACT_PROVIDER=vcontract), never a code
// change. FilesModule supplies S3Service; Prisma/Audit/Notifications/Settings
// and the queue are global.
@Module({
  imports: [FilesModule],
  controllers: [ContractsController, AdminContractsController, VcontractWebhookController],
  providers: [
    ContractsService,
    ContractPdfService,
    VcontractCatalogService,
    VcontractClient,
    ManualContractProvider,
    VcontractContractProvider,
    {
      provide: CONTRACT_PROVIDER,
      inject: [ConfigService, ManualContractProvider, VcontractContractProvider],
      useFactory: (
        config: ConfigService,
        manual: ManualContractProvider,
        vcontract: VcontractContractProvider,
      ): ContractProvider =>
        config.get<string>('contract.provider', 'manual') === 'vcontract' ? vcontract : manual,
    },
  ],
  exports: [ContractsService, VcontractCatalogService],
})
export class ContractsModule {}
