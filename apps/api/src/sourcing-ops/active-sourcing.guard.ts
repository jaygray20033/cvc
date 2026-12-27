import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

// An access token can outlive an account suspension.
@Injectable()
export class ActiveSourcingGuard implements CanActivate {
  constructor(private readonly db: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const { user } = ctx.switchToHttp().getRequest<{ user?: AccessPayload }>();
    return (
      !!user?.sub &&
      !!(await this.db.user.findFirst({
        where: { id: user.sub, status: 'ACTIVE' },
        select: { id: true },
      }))
    );
  }
}
