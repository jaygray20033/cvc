import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module';
import { INVOICE_PROVIDER, ManualInvoiceProvider } from './invoice-provider';
import {
  AdminInvoicesController,
  InvoicesController,
  MyInvoicesController,
} from './invoices.controller';
import { InvoicesService } from './invoices.service';

// P5.20 — Manual e-invoice module (`INVOICE_PROVIDER=manual` default).
@Module({
  imports: [FilesModule],
  controllers: [AdminInvoicesController, MyInvoicesController, InvoicesController],
  providers: [
    InvoicesService,
    ManualInvoiceProvider,
    { provide: INVOICE_PROVIDER, useExisting: ManualInvoiceProvider },
  ],
  exports: [InvoicesService, INVOICE_PROVIDER],
})
export class InvoicesModule {}
