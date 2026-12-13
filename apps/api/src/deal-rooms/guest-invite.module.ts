import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { GuestInviteService } from './guest-invite.service';

@Module({
  imports: [JwtModule.register({})],
  providers: [GuestInviteService],
  exports: [GuestInviteService],
})
export class GuestInviteModule {}
