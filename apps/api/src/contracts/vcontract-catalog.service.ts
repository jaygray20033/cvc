import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { VcontractClient } from './vcontract-client';

interface CatalogRow {
  code: string;
  name: string;
}

// P5.3 — vContract rejects free-text addresses; it requires its own
// city/district/ward codes. The catalog is mirrored locally and refreshed by
// an admin action (and after UAT approval).
@Injectable()
export class VcontractCatalogService {
  private readonly logger = new Logger(VcontractCatalogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: VcontractClient,
    private readonly audit: AuditService,
  ) {}

  async syncAll(actor: AccessPayload) {
    if (!this.client.isConfigured()) {
      throw new BadRequestException({
        code: 'VCONTRACT_NOT_CONFIGURED',
        message: 'Chưa cấu hình vContract để đồng bộ danh mục địa chỉ.',
      });
    }
    const cities = normalizeCatalog(await this.client.cities());
    if (cities.length === 0) {
      throw new BadRequestException({
        code: 'VCONTRACT_CATALOG_EMPTY',
        message: 'vContract không trả về danh mục tỉnh/thành.',
      });
    }
    let districts = 0;
    let wards = 0;
    for (const city of cities) {
      await this.prisma.vcontractCity.upsert({
        where: { code: city.code },
        create: { code: city.code, name: city.name },
        update: { name: city.name, syncedAt: new Date() },
      });
      const cityDistricts = normalizeCatalog(await this.client.districts(city.code));
      for (const district of cityDistricts) {
        await this.prisma.vcontractDistrict.upsert({
          where: { code: district.code },
          create: { code: district.code, name: district.name, cityCode: city.code },
          update: { name: district.name, cityCode: city.code, syncedAt: new Date() },
        });
        districts += 1;
        const districtWards = normalizeCatalog(await this.client.wards(district.code));
        for (const ward of districtWards) {
          await this.prisma.vcontractWard.upsert({
            where: { code: ward.code },
            create: { code: ward.code, name: ward.name, districtCode: district.code },
            update: { name: ward.name, districtCode: district.code, syncedAt: new Date() },
          });
          wards += 1;
        }
      }
    }
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'vcontract.catalog_synced',
      entityType: 'vcontract_catalog',
      after: { cities: cities.length, districts, wards },
    });
    this.logger.log({ cities: cities.length, districts, wards }, 'vcontract catalog synced');
    return { cities: cities.length, districts, wards };
  }

  async cities() {
    return this.prisma.vcontractCity.findMany({ orderBy: { name: 'asc' } });
  }

  async districts(cityCode: string) {
    return this.prisma.vcontractDistrict.findMany({
      where: { cityCode },
      orderBy: { name: 'asc' },
    });
  }

  async wards(districtCode: string) {
    return this.prisma.vcontractWard.findMany({
      where: { districtCode },
      orderBy: { name: 'asc' },
    });
  }
}

export function normalizeCatalog(data: unknown): CatalogRow[] {
  const rows = findArray(data);
  return rows
    .map((row) => {
      if (!row || typeof row !== 'object') return null;
      const obj = row as Record<string, unknown>;
      const code = firstString(
        obj.code,
        obj.cityCode,
        obj.districtCode,
        obj.wardCode,
        obj.id,
        obj.value,
      );
      const name = firstString(
        obj.name,
        obj.cityName,
        obj.districtName,
        obj.wardName,
        obj.title,
        obj.label,
      );
      if (!code || !name) return null;
      return { code, name };
    })
    .filter((row): row is CatalogRow => Boolean(row));
}

function findArray(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  const obj = data as Record<string, unknown>;
  for (const key of ['items', 'list', 'rows', 'cities', 'districts', 'wards', 'data']) {
    const value = obj[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = findArray(value);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return null;
}
