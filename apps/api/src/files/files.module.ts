import { Module } from '@nestjs/common';

import { S3Service } from '../common/storage/s3.service';
import { FilesController, StorageAdminController } from './files.controller';
import { FilesService } from './files.service';
import { StorageBackupService } from './storage-backup.service';
import { VirusScanService } from './virus-scan.service';

// Shared file service (P2.17 + P5.23). AuditService and MailService are global;
// QueueModule (P2.19) imports this module to reach the post-process & lifecycle handlers.
@Module({
  controllers: [FilesController, StorageAdminController],
  providers: [FilesService, StorageBackupService, VirusScanService, S3Service],
  exports: [FilesService, StorageBackupService, S3Service],
})
export class FilesModule {}
