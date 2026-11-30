import { Module } from '@nestjs/common';

import { LedgerModule } from '../common/ledger/ledger.module';
import { WalletModule } from '../wallet/wallet.module';
import { BankStatementsController } from './bank-statements.controller';
import { ReconciliationController } from './reconciliation.controller';
import { ReconciliationService } from './reconciliation.service';

// P4.27 - bank statement import + manual reconciliation. WalletModule supplies
// the cache sync after a reversal; LedgerModule the reversal writer.
@Module({
  imports: [LedgerModule, WalletModule],
  controllers: [BankStatementsController, ReconciliationController],
  providers: [ReconciliationService],
  exports: [ReconciliationService],
})
export class ReconciliationModule {}
