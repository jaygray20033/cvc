import { randomBytes } from 'node:crypto';

import { Role } from '@cvc/shared';
import { Body, ConflictException, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuditService } from '../common/audit/audit.service';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { type CreateRetailStoreInput, createRetailStoreSchema } from './retail.dto';

const STORE_SELECT = {
  id: true,
  ownerId: true,
  name: true,
  code: true,
  province: true,
  district: true,
  address: true,
  phone: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

// F39 / F40 / F41 — store selector & active store directory for retailers.
@ApiTags('retail')
@Roles(Role.Retailer, Role.Sales, Role.Inspector, Role.Admin)
@Controller('retail/stores')
export class RetailStoresController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách điểm bán của tôi (staff xem toàn bộ điểm bán hoạt động)' })
  async listMine(@CurrentUser() actor: AccessPayload) {
    const isStaff =
      actor.role === Role.Admin || actor.role === Role.Sales || actor.role === Role.Inspector;
    const items = await this.prisma.store.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        ...(isStaff ? {} : { ownerId: actor.sub }),
      },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      select: STORE_SELECT,
    });
    return { items };
  }

  @Get('directory')
  @ApiOperation({ summary: 'Danh bạ điểm bán đang hoạt động (chọn điểm nhận khi chuyển kho)' })
  async directory() {
    const items = await this.prisma.store.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: [{ name: 'asc' }],
      select: {
        id: true,
        name: true,
        code: true,
        province: true,
        district: true,
        ownerId: true,
      },
    });
    return { items };
  }

  @Post()
  @Roles(Role.Retailer, Role.Admin)
  @ApiOperation({ summary: 'Đăng ký điểm bán mới cho tài khoản bán giùm' })
  async create(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(createRetailStoreSchema)) body: CreateRetailStoreInput,
  ) {
    const code =
      body.code ??
      `STR-${Date.now().toString(36).slice(-4).toUpperCase()}${randomBytes(2).toString('hex').toUpperCase()}`;
    const existing = await this.prisma.store.findUnique({
      where: { code },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'STORE_CODE_TAKEN',
        message: `Mã điểm bán "${code}" đã được sử dụng.`,
      });
    }
    const created = await this.prisma.store.create({
      data: {
        ownerId: actor.sub,
        name: body.name,
        code,
        province: body.province ?? null,
        district: body.district ?? null,
        address: body.address ?? null,
        phone: body.phone ?? null,
        isActive: true,
      },
      select: STORE_SELECT,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'retail.store.created',
      entityType: 'Store',
      entityId: created.id,
      after: { name: created.name, code: created.code, province: created.province },
    });
    return created;
  }
}
