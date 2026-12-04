import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module';
import { OrdersModule } from '../orders/orders.module';
import { OrderShipmentsController, ShipmentsController } from './shipments.controller';
import { ShipmentsService } from './shipments.service';
import { ManualShippingProvider, SHIPPING_PROVIDER } from './shipping-provider';

// P4.19 C/D + P5.21 — Manual carrier & milestone tracking (zero external carrier API).
@Module({
  imports: [OrdersModule, FilesModule],
  controllers: [OrderShipmentsController, ShipmentsController],
  providers: [
    ShipmentsService,
    ManualShippingProvider,
    { provide: SHIPPING_PROVIDER, useExisting: ManualShippingProvider },
  ],
  exports: [ShipmentsService, SHIPPING_PROVIDER],
})
export class ShipmentsModule {}
