import { Module } from '@nestjs/common';

import { AdminShowroomController } from './admin-showroom.controller';
import { ShowroomController } from './showroom.controller';
import { ShowroomService } from './showroom.service';

// P4.51 — trade showroom booking, capacity checks, admin actions and the
// reminder sweep (queue processor calls ShowroomService.remindDueVisits).
@Module({
  controllers: [ShowroomController, AdminShowroomController],
  providers: [ShowroomService],
  exports: [ShowroomService],
})
export class ShowroomModule {}
