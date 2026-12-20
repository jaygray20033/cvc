import { Module } from '@nestjs/common';

import { CrmController } from './crm.controller';
import { CrmService } from './crm.service';
import { SourcingBuyersService } from './sourcing-buyers.service';

// P4.49 — network/CRM contacts, activities, pipeline and reminders.
@Module({
  controllers: [CrmController],
  providers: [CrmService, SourcingBuyersService],
  exports: [CrmService],
})
export class CrmModule {}
