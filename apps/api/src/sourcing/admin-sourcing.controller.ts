import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { VnIntakeService } from '../sourcing-ops/vn-intake.service';
import {
  AddSourcingNoteInput,
  addSourcingNoteSchema,
  AdminSourcingRequestQueryInput,
  adminSourcingRequestQuerySchema,
  AssignSourcingRequestInput,
  assignSourcingRequestSchema,
  InviteSuppliersInput,
  inviteSuppliersSchema,
} from './sourcing-requests.dto';
import { SourcingRequestsService } from './sourcing-requests.service';

// Sales intake (P4.8): triage list, assignment with SLA, internal notes.
// Internal notes are never returned by the buyer endpoints.
@ApiTags('admin-sourcing-requests')
@Roles(Role.Admin, Role.Sales)
@Controller('admin/sourcing-requests')
export class AdminSourcingController {
  constructor(
    private readonly requests: SourcingRequestsService,
    private readonly intake: VnIntakeService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách yêu cầu (lọc status, assignee, phạm vi sales)' })
  list(
    @CurrentUser() user: AccessPayload,
    @Query(new ZodValidationPipe(adminSourcingRequestQuerySchema))
    query: AdminSourcingRequestQueryInput,
  ) {
    return this.requests.listAdmin(query, user);
  }

  @Get('staff')
  @ApiOperation({ summary: 'Danh sách nhân sự nội bộ (tiếp nhận VN) để phân công' })
  listStaff(@CurrentUser() user: AccessPayload) {
    return this.intake.listVnIntakeStaff(user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Chi tiết yêu cầu (kèm ghi chú nội bộ, danh sách báo giá & NCC đã mời)',
  })
  detail(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.requests.getAdmin(id, user);
  }

  @Post(':id/assign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Trưởng nhóm VN hoặc admin phân công, giữ nguyên SLA' })
  async assign(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignSourcingRequestSchema)) body: AssignSourcingRequestInput,
  ) {
    await this.intake.reassignSheet(user, id, { assigneeUserId: body.assigneeId, note: body.note });
    return this.requests.getAdmin(id);
  }

  @Post(':id/notes')
  @ApiOperation({ summary: 'Ghi chú nội bộ (khách không thấy)' })
  addNote(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addSourcingNoteSchema)) body: AddSourcingNoteInput,
  ) {
    return this.requests.addNote(user, id, body);
  }

  @Post(':id/invite')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mời nhà cung cấp báo giá (P4.9)' })
  invite(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(inviteSuppliersSchema)) body: InviteSuppliersInput,
  ) {
    return this.requests.inviteSuppliers(user, id, body);
  }
}
