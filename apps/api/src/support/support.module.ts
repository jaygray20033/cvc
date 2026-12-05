import { Module } from '@nestjs/common';

import { FilesModule } from '../files/files.module';
import { AdminSupportController } from './admin-support.controller';
import { PublicContactController } from './public-contact.controller';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

// P4.52 — support channel between users and CVC (separate from Deal Room).
@Module({
  imports: [FilesModule],
  controllers: [SupportController, AdminSupportController, PublicContactController],
  providers: [SupportService],
  exports: [SupportService],
})
export class SupportModule {}
