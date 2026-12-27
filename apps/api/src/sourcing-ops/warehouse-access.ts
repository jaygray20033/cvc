import {
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map } from 'rxjs';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

export const defaults = { contacts: true, costs: true, exportExcel: false };
export type Rights = typeof defaults;
const key = 'warehouse.required';
export const RequireWarehouse = (...rights: (keyof Rights)[]) => SetMetadata(key, rights);
export const WarehouseView = () => SetMetadata('warehouse.view', true);
export async function warehouseRights(
  db: Pick<PrismaService, 'userRole' | 'warehouseAccess'>,
  user: AccessPayload,
): Promise<Rights> {
  if (
    user.role === 'admin' &&
    (await db.userRole.count({ where: { userId: user.sub, role: 'admin_super' } }))
  )
    return { ...defaults, exportExcel: true };
  if (user.role !== 'sales') return { contacts: false, costs: false, exportExcel: false };
  return (
    (await db.warehouseAccess.findUnique({
      where: { userId: user.sub },
      select: { contacts: true, costs: true, exportExcel: true },
    })) ?? defaults
  );
}

const contacts = new Set([
  'supplierContactName',
  'supplierContactPhone',
  'supplierContactWechat',
  'contactWechat',
  'websiteUrl',
  'source1688Url',
  'companyAddress',
  'companyFiles',
  'businessCardFileId',
  'businessLicenseFileId',
]);
const costs = new Set(['unitPriceCny', 'unitPriceRangeCny', 'exchangeRateVnd']);
// The same warehouse data also appears inside CN task and VN intake responses.
export function maskWarehouse(value: unknown, rights: Rights): unknown {
  if (rights.costs && rights.contacts) return value;
  if (Array.isArray(value)) return value.map((v) => maskWarehouse(v, rights));
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype)
    return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      if (
        (!rights.contacts && contacts.has(k)) ||
        (!rights.costs && costs.has(k)) ||
        k === 'companyFiles' ||
        k === 'fulfillment' ||
        k === 'handoffRevision' ||
        k === 'handoffNotes' ||
        k === 'manualReview' ||
        k === 'assessment' ||
        k === 'library' ||
        k === 'sourceNote'
      )
        return [k, null];
      if (!rights.contacts && ['hasCard', 'hasLicense'].includes(k)) return [k, false];
      if (
        k === 'quoteAttachmentFileIds' ||
        k === 'imageFileIds' ||
        (!rights.costs && k === 'tieredPrices')
      )
        return [k, []];
      return [k, maskWarehouse(v, rights)];
    }),
  );
}

@Injectable()
export class WarehouseAccessInterceptor implements NestInterceptor {
  constructor(
    private readonly db: PrismaService,
    private readonly reflector: Reflector,
  ) {}
  async intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx
      .switchToHttp()
      .getRequest<{ user: AccessPayload; query: Record<string, unknown> }>();
    const rights = await warehouseRights(this.db, req.user);
    const needed = this.reflector.get<(keyof Rights)[]>(key, ctx.getHandler()) ?? [];
    if (
      needed.some((k) => !rights[k]) ||
      (!rights.costs && ('minPrice' in req.query || 'maxPrice' in req.query))
    )
      throw new ForbiddenException();
    return next.handle().pipe(
      map((data) => {
        const safe = maskWarehouse(data, rights);
        if (
          this.reflector.get<boolean>('warehouse.view', ctx.getHandler()) &&
          safe &&
          typeof safe === 'object' &&
          Object.getPrototypeOf(safe) === Object.prototype
        )
          return { ...safe, rights };
        return safe;
      }),
    );
  }
}
