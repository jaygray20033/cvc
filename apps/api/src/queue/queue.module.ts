import { Global, Module } from '@nestjs/common';

import { CampaignsModule } from '../campaigns/campaigns.module';
import { CatalogModule } from '../catalog/catalog.module';
import { LedgerModule } from '../common/ledger/ledger.module';
import { ContractsModule } from '../contracts/contracts.module';
import { DealRoomsModule } from '../deal-rooms/deal-rooms.module';
import { FilesModule } from '../files/files.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { PaymentsModule } from '../payments/payments.module';
import { PayoutsModule } from '../payouts/payouts.module';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { ReportsModule } from '../reports/reports.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ShowroomModule } from '../showroom/showroom.module';
import { SourcingModule } from '../sourcing/sourcing.module';
import { WithdrawalsModule } from '../withdrawals/withdrawals.module';
import { DistributedLockService } from './distributed-lock.service';
import { JobsAdminController } from './jobs-admin.controller';
import { QueueProcessor } from './queue.processor';
import { QueueService } from './queue.service';

// BullMQ queues + workers + admin API (P2.19). Global: business services can
// enqueue without importing this module. Workers start in every process that
// boots AppModule (api container, worker container, tests). FilesModule is
// imported for the file post-process handler, LedgerModule for P4.25.
@Global()
@Module({
  imports: [
    DealRoomsModule,
    CatalogModule,
    FilesModule,
    InvoicesModule,
    SourcingModule,
    PaymentsModule,
    ShipmentsModule,
    PayoutsModule,
    LedgerModule,
    ReconciliationModule,
    CampaignsModule,
    ContractsModule,
    ShowroomModule,
    ReportsModule,
    WithdrawalsModule,
  ],
  controllers: [JobsAdminController],
  providers: [QueueService, DistributedLockService, QueueProcessor],
  exports: [QueueService, DistributedLockService],
})
export class QueueModule {}
