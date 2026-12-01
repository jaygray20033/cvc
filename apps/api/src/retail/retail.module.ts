import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminRetailController } from './admin-retail.controller';
import { AllocationsController } from './allocations.controller';
import { RetailInventoryService } from './retail-inventory.service';
import { RetailListingsController } from './retail-listings.controller';
import { RetailListingsService } from './retail-listings.service';
import { RetailRegistrationsController } from './retail-registrations.controller';
import { RetailRegistrationsService } from './retail-registrations.service';
import { RetailSalesController } from './retail-sales.controller';
import { RetailSalesService } from './retail-sales.service';
import { RetailTransfersController } from './retail-transfers.controller';

// P4.39 — retail catalog (sale price + earning from the lot's D4 parameters,
// economic detail gated by KYC). P4.40 — retail registrations, the cooperation
// agreement and the deposit proof flow. P4.41 — allocation + store transfers.
// P4.42 — POS sale recording, CSV import and reversal.
@Module({
  imports: [PrismaModule, NotificationsModule, LedgerModule],
  controllers: [
    RetailListingsController,
    RetailRegistrationsController,
    AdminRetailController,
    AllocationsController,
    RetailTransfersController,
    RetailSalesController,
  ],
  providers: [
    RetailListingsService,
    RetailRegistrationsService,
    RetailInventoryService,
    RetailSalesService,
  ],
  exports: [
    RetailListingsService,
    RetailRegistrationsService,
    RetailInventoryService,
    RetailSalesService,
  ],
})
export class RetailModule {}
