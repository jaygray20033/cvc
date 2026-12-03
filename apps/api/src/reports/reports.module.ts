import { Module } from '@nestjs/common';

import { MarketIntelligenceController } from './market-intelligence.controller';
import { MarketIntelligenceService } from './market-intelligence.service';
import { ReportHubController } from './report-hub.controller';
import { ReportHubService } from './report-hub.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

// P4.28 - read-only finance reports and exports (ledger is the source).
// P4.48 - market intelligence and demand forecast (real sales rows only).
// P4.53 - role reports and background Excel/PDF exports.
@Module({
  controllers: [ReportsController, MarketIntelligenceController, ReportHubController],
  providers: [ReportsService, MarketIntelligenceService, ReportHubService],
  exports: [ReportsService, MarketIntelligenceService, ReportHubService],
})
export class ReportsModule {}
