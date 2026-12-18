import { Role } from '@cvc/shared';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { SourcingDataSeparationService } from './sourcing-data-separation.service';

// The platform Sales role covers both countries. Check the current staff
// profile before loading VN contacts or orders, including via old bookmarks.
@Injectable()
export class VnCustomerDataGuard implements CanActivate {
  constructor(private readonly separation: SourcingDataSeparationService) {}

  async canActivate(context: ExecutionContext) {
    const { user } = context.switchToHttp().getRequest<{ user: AccessPayload }>();
    if (user.role === Role.Sales) await this.separation.assertVnIntakeOrAdmin(user);
    return true;
  }
}
