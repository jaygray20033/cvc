import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { FilesModule } from '../files/files.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminPaymentsController } from './admin-payments.controller';
import {
  MyPaymentsController,
  OrderPaymentsController,
  PaymentsController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import {
  AdminReceivingAccountsController,
  ReceivingAccountsController,
} from './receiving-accounts.controller';
import { ReceivingAccountsService } from './receiving-accounts.service';
import { VietQrService } from './vietqr.service';

// P4.19 / P5.9 / P5.10 / P5.11 — manual P2P payments, receiving accounts
// (two-layer admin_super approval), server-side VietQR, and immutable 1..N proofs.
@Module({
  imports: [LedgerModule, FilesModule, WalletModule],
  controllers: [
    OrderPaymentsController,
    MyPaymentsController,
    PaymentsController,
    AdminPaymentsController,
    ReceivingAccountsController,
    AdminReceivingAccountsController,
  ],
  providers: [ReceivingAccountsService, VietQrService, PaymentsService],
  exports: [ReceivingAccountsService, VietQrService, PaymentsService],
})
export class PaymentsModule {}
