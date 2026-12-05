import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminInventoryOpsController } from './admin-inventory-ops.controller';
import { AdminRetailController } from './admin-retail.controller';
import { AdminRetailReturnsController } from './admin-retail-returns.controller';
import { AdminSettlementsController } from './admin-settlements.controller';
import { AllocationsController } from './allocations.controller';
import { RetailInventoryService } from './retail-inventory.service';
import { RetailInventoryOpsController } from './retail-inventory-ops.controller';
import { RetailInventoryOpsService } from './retail-inventory-ops.service';
import { RetailListingsController } from './retail-listings.controller';
import { RetailListingsService } from './retail-listings.service';
import { RetailRegistrationsController } from './retail-registrations.controller';
import { RetailRegistrationsService } from './retail-registrations.service';
import { RetailReturnsController } from './retail-returns.controller';
import { RetailReturnsService } from './retail-returns.service';
import { RetailSalesController } from './retail-sales.controller';
import { RetailSalesService } from './retail-sales.service';
import { RetailSettlementsController } from './retail-settlements.controller';
import { RetailSettlementsService } from './retail-settlements.service';
import { RetailStoresController } from './retail-stores.controller';
import { RetailTransfersController } from './retail-transfers.controller';

// P4.39 — retail catalog (sale price + earning from the lot's D4 parameters,
// economic detail gated by KYC). P4.40 — retail registrations, the cooperation
// agreement and the deposit proof flow. P4.41 — allocation + store transfers.
// P4.42 — POS sale recording, CSV import and reversal. P4.43 — inventory
// adjustments/stock counts/restock. P4.44 — retailer settlements. P4.45 —
// store returns/exchanges.
@Module({
  imports: [PrismaModule, NotificationsModule, LedgerModule, PaymentsModule],
  controllers: [
    RetailListingsController,
    RetailRegistrationsController,
    RetailStoresController,
    AdminRetailController,
    AllocationsController,
    RetailTransfersController,
    RetailSalesController,
    RetailInventoryOpsController,
    AdminInventoryOpsController,
    RetailSettlementsController,
    AdminSettlementsController,
    RetailReturnsController,
    AdminRetailReturnsController,
  ],
  providers: [
    RetailListingsService,
    RetailRegistrationsService,
    RetailInventoryService,
    RetailSalesService,
    RetailInventoryOpsService,
    RetailSettlementsService,
    RetailReturnsService,
  ],
  exports: [
    RetailListingsService,
    RetailRegistrationsService,
    RetailInventoryService,
    RetailSalesService,
    RetailInventoryOpsService,
    RetailSettlementsService,
    RetailReturnsService,
  ],
})
export class RetailModule {}
