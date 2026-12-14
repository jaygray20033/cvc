import { isCnTeamCode, Role } from '@cvc/shared';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { z } from 'zod';

import { AuditService } from '../common/audit/audit.service';
import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeAssignedCnTeams } from './sourcing-data-access';
import { defaults } from './warehouse-access';
const accessSchema = z
  .object({ contacts: z.boolean(), costs: z.boolean(), exportExcel: z.boolean() })
  .strict();

const codeSchema = z.string().refine(isCnTeamCode);
const label = z.string().trim().min(1).max(191);
const fields = z
  .object({ nameVi: label, nameZh: label, nameEn: label, isActive: z.boolean() })
  .strict();
const create = fields.extend({ code: codeSchema });
const assignment = z
  .object({ codes: z.array(codeSchema), updatedAt: z.string().datetime() })
  .strict();
const eligible = {
  isActive: true,
  sourcingRole: 'CN_SOURCING',
  user: { status: 'ACTIVE', userRoles: { some: { role: 'sales' } } },
} satisfies Prisma.SourcingStaffProfileWhereInput;

@ApiTags('admin')
@Controller('admin/sourcing-teams')
@Roles(Role.Admin)
@AdminGroups('admin_super')
export class AdminTeamsController {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('warehouse-access')
  @ApiOperation({ summary: 'Quyền dữ liệu kho của nhân sự VN và TQ' })
  async access() {
    const users = await this.db.user.findMany({
      where: { status: 'ACTIVE', userRoles: { some: { role: 'sales' } } },
      orderBy: { email: 'asc' },
      select: {
        id: true,
        email: true,
        profile: { select: { displayName: true } },
        warehouseAccess: { select: { contacts: true, costs: true, exportExcel: true } },
      },
    });
    return users.map((u) => ({
      id: u.id,
      name: u.profile?.displayName || u.email,
      rights: u.warehouseAccess ?? defaults,
    }));
  }

  @Put('warehouse-access/:id')
  @ApiOperation({ summary: 'Cấp hoặc thu hồi quyền kho của nhân viên' })
  async updateAccess(
    @CurrentUser() actor: AccessPayload,
    @Param('id', new ZodValidationPipe(label)) userId: string,
    @Body(new ZodValidationPipe(accessSchema)) rights: z.infer<typeof accessSchema>,
  ) {
    const user = await this.db.user.findFirst({
      where: { id: userId, status: 'ACTIVE', userRoles: { some: { role: 'sales' } } },
      select: { warehouseAccess: { select: { contacts: true, costs: true, exportExcel: true } } },
    });
    if (!user) throw new NotFoundException();
    await this.db.warehouseAccess.upsert({
      where: { userId },
      create: { userId, ...rights },
      update: rights,
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'warehouse.access.updated',
      entityType: 'User',
      entityId: userId,
      before: user.warehouseAccess ?? defaults,
      after: rights,
    });
    return rights;
  }

  @Get()
  @ApiOperation({ summary: 'Đội tìm nguồn và nhân viên Trung Quốc' })
  async list() {
    const [teams, staff] = await Promise.all([
      this.db.cnSourcingTeam.findMany({ orderBy: { code: 'asc' } }),
      this.db.sourcingStaffProfile.findMany({
        where: eligible,
        select: {
          userId: true,
          updatedAt: true,
          cnTeamCodes: true,
          user: { select: { email: true, profile: { select: { displayName: true } } } },
        },
        orderBy: { userId: 'asc' },
      }),
    ]);
    return {
      teams,
      staff: staff.map((row) => ({
        id: row.userId,
        name: row.user.profile?.displayName || row.user.email,
        codes: normalizeAssignedCnTeams(row.cnTeamCodes),
        updatedAt: row.updatedAt,
      })),
    };
  }

  @Post()
  @ApiOperation({ summary: 'Tạo đội tìm nguồn' })
  async add(
    @CurrentUser() actor: AccessPayload,
    @Body(new ZodValidationPipe(create)) body: z.infer<typeof create>,
  ) {
    const team = await this.db.cnSourcingTeam.create({ data: body }).catch((err: unknown) => {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        throw new ConflictException('Mã đội đã tồn tại.');
      throw err;
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing.team.create',
      entityType: 'CnSourcingTeam',
      entityId: team.code,
      after: team,
    });
    return team;
  }

  @Patch(':code')
  @ApiOperation({ summary: 'Đổi tên hoặc tạm dừng nhận phiếu' })
  async edit(
    @CurrentUser() actor: AccessPayload,
    @Param('code', new ZodValidationPipe(codeSchema)) code: string,
    @Body(new ZodValidationPipe(fields)) body: z.infer<typeof fields>,
  ) {
    const before = await this.db.cnSourcingTeam.findUnique({ where: { code } });
    if (!before) throw new NotFoundException('Không tìm thấy đội.');
    const team = await this.db.cnSourcingTeam.update({ where: { code }, data: body });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing.team.update',
      entityType: 'CnSourcingTeam',
      entityId: code,
      before,
      after: team,
    });
    return team;
  }

  @Put('members/:id')
  @ApiOperation({ summary: 'Phân đội cho nhân viên tìm nguồn Trung Quốc' })
  async assign(
    @CurrentUser() actor: AccessPayload,
    @Param('id', new ZodValidationPipe(label)) userId: string,
    @Body(new ZodValidationPipe(assignment)) body: z.infer<typeof assignment>,
  ) {
    const codes = [...new Set(body.codes)];
    const previous = await this.db.$transaction(async (tx) => {
      const profile = await tx.sourcingStaffProfile.findFirst({ where: { ...eligible, userId } });
      if (!profile) throw new NotFoundException('Không tìm thấy nhân viên tìm nguồn Trung Quốc.');
      const before = normalizeAssignedCnTeams(profile.cnTeamCodes);
      const added = codes.filter((code) => !before.includes(code));
      if (
        added.length &&
        (await tx.cnSourcingTeam.count({ where: { code: { in: added }, isActive: true } })) !==
          added.length
      )
        throw new UnprocessableEntityException('Đội không hoạt động.');
      const updated = await tx.sourcingStaffProfile.updateMany({
        where: { ...eligible, userId, updatedAt: new Date(body.updatedAt) },
        data: { cnTeamCodes: codes },
      });
      if (!updated.count) throw new ConflictException('Phân công đã thay đổi. Vui lòng tải lại.');
      return before;
    });
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing.team.assign',
      entityType: 'SourcingStaffProfile',
      entityId: userId,
      before: previous,
      after: codes,
    });
    return { codes };
  }
}
