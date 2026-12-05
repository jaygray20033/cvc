import { Module } from '@nestjs/common';

import { CatalogModule } from '../catalog/catalog.module';
import { QueueModule } from '../queue/queue.module';
import { SearchModule } from '../search/search.module';
import { SettingsModule } from '../settings/settings.module';
import { AdminImportController } from './admin-import.controller';
import { AdminImportService } from './admin-import.service';
import { AdminPortalController } from './admin-portal.controller';
import { AdminPortalService } from './admin-portal.service';

@Module({
  imports: [CatalogModule, SearchModule, QueueModule, SettingsModule],
  controllers: [AdminPortalController, AdminImportController],
  providers: [AdminPortalService, AdminImportService],
})
export class AdminPortalModule {}
