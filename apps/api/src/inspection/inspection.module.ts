import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminInspectionReportsController } from './admin-inspection-reports.controller';
import { AdminQcController } from './admin-qc.controller';
import { InspectionVisitsService } from './inspection-visits.service';
import { InspectorQcController } from './inspector-qc.controller';
import { InspectorVisitsController } from './inspector-visits.controller';
import { QcService } from './qc.service';

// P4.46 — field inspection visits and discrepancy reports.
// P4.47 — lot QC checklists, reports, media and failure decisions.
@Module({
  imports: [PrismaModule, FilesModule],
  controllers: [
    InspectorVisitsController,
    AdminInspectionReportsController,
    InspectorQcController,
    AdminQcController,
  ],
  providers: [InspectionVisitsService, QcService],
  exports: [InspectionVisitsService, QcService],
})
export class InspectionModule {}
