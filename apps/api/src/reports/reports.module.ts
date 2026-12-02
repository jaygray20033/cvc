import { Module } from '@nestjs/common';

import { MarketIntelligenceController } from './market-intelligence.controller';
import { MarketIntelligenceService } from './market-intelligence.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

// P4.28 - read-only finance reports and exports (ledger is the source).
// P4.48 - market intelligence and demand forecast (real sales rows only).
@Module({
  controllers: [ReportsController, MarketIntelligenceController],
  providers: [ReportsService, MarketIntelligenceService],
  exports: [ReportsService, MarketIntelligenceService],
})
export class ReportsModule {}
