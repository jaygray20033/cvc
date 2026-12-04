import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { RequestMeta } from '../auth/auth.constants';
import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type {
  AdminListShowroomVisitsQueryInput,
  CancelShowroomVisitInput,
  CreateShowroomVisitInput,
  ListShowroomSlotsQueryInput,
  ListShowroomVisitsQueryInput,
  PublicCreateShowroomVisitInput,
  RescheduleShowroomVisitInput,
} from './showroom.dto';

// P4.51 — trade showroom booking.
//
// A visit is placed into a normalized slot (settings: slot length, opening
// hours, capacity). Capacity is the SUM of party sizes of active visits in
// that slot, so a single large group cannot overfill it. The create and
// reschedule writes run in a serializable transaction and re-check usage, so
// two concurrent requests cannot both take the last places (DoD).
const VISIT_NOT_FOUND = 'Không tìm thấy lịch tham quan.';
const ACTIVE_STATUSES = ['SCHEDULED', 'CONFIRMED'] as const;
const VN_OFFSET_MS = 7 * 3600_000;
const DAY_MS = 86_400_000;

const VISIT_INCLUDE = {
  booker: { select: { id: true, email: true } },
  contact: { select: { id: true, name: true, phone: true, email: true } },
  store: { select: { id: true, name: true, code: true } },
  confirmedBy: { select: { id: true, email: true } },
  cancelledBy: { select: { id: true, email: true } },
} satisfies Prisma.ShowroomVisitInclude;

type VisitRow = Prisma.ShowroomVisitGetPayload<{ include: typeof VISIT_INCLUDE }>;

interface ShowroomConfig {
  slotMinutes: number;
  capacityPerSlot: number;
  openHour: number;
  closeHour: number;
  horizonDays: number;
  reminderLeadHours: number;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function vnParts(date: Date) {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
  };
}

function vnDayStart(date: Date): Date {
  const parts = vnParts(date);
  return new Date(Date.UTC(parts.year, parts.month, parts.day) - VN_OFFSET_MS);
}

function vnDateKey(date: Date): string {
  const parts = vnParts(date);
  return `${parts.year}-${pad(parts.month + 1)}-${pad(parts.day)}`;
}

function parseVnDateKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day) - VN_OFFSET_MS);
}

function isRetryableTransactionError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'P2034';
}

@Injectable()
export class ShowroomService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // --------------------------------------------------------------- slots

  async listSlots(query: ListShowroomSlotsQueryInput) {
    const config = await this.getConfig();
    const dateKey = query.date ?? vnDateKey(new Date());
    const dayStart = parseVnDateKey(dateKey);
    if (Number.isNaN(dayStart.getTime()) || vnDateKey(dayStart) !== dateKey) {
      throw new BadRequestException({
        code: 'SHOWROOM_INVALID_DATE',
        message: 'Ngày không hợp lệ.',
      });
    }
    const dayEnd = new Date(dayStart.getTime() + DAY_MS);

    const visits = await this.prisma.showroomVisit.findMany({
      where: {
        scheduledAt: { gte: dayStart, lt: dayEnd },
        status: { in: [...ACTIVE_STATUSES] },
        storeId: query.storeId ?? null,
      },
      select: { slotStart: true, partySize: true },
    });
    const usage = new Map<number, number>();
    for (const visit of visits) {
      const key = visit.slotStart.getTime();
      usage.set(key, (usage.get(key) ?? 0) + visit.partySize);
    }

    const slots = [];
    for (
      let minute = config.openHour * 60;
      minute < config.closeHour * 60;
      minute += config.slotMinutes
    ) {
      const start = new Date(dayStart.getTime() + minute * 60_000);
      const end = new Date(
        Math.min(start.getTime() + config.slotMinutes * 60_000, dayEnd.getTime()),
      );
      const booked = usage.get(start.getTime()) ?? 0;
      const remaining = Math.max(0, config.capacityPerSlot - booked);
      slots.push({
        start: start.toISOString(),
        end: end.toISOString(),
        capacity: config.capacityPerSlot,
        booked,
        remaining,
        available: remaining > 0 && start.getTime() > Date.now(),
      });
    }

    return {
      date: dateKey,
      timezone: 'Asia/Ho_Chi_Minh',
      storeId: query.storeId ?? null,
      slotMinutes: config.slotMinutes,
      capacityPerSlot: config.capacityPerSlot,
      openHour: config.openHour,
      closeHour: config.closeHour,
      slots,
    };
  }

  // -------------------------------------------------------------- booking

  async create(actor: AccessPayload, input: CreateShowroomVisitInput) {
    const config = await this.getConfig();
    const slotStart = this.resolveSlot(input.scheduledAt, config);
    await this.assertStore(input.storeId);
    await this.assertContact(actor, input.contactId);

    const visit = await this.withSlotTransaction(async (tx) => {
      if (input.contactId) {
        // Re-check inside the transaction: the contact could have changed
        // owner between the pre-check and the write.
        const contact = await tx.crmContact.findUnique({
          where: { id: input.contactId },
          select: { userId: true },
        });
        if (!contact || contact.userId !== actor.sub) throw this.contactNotFound();
      }

      const duplicate = await tx.showroomVisit.findFirst({
        where: {
          bookerId: actor.sub,
          slotStart,
          status: { in: [...ACTIVE_STATUSES] },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException({
          code: 'SHOWROOM_DUPLICATE_BOOKING',
          message: 'Bạn đã có lịch tham quan trong khung giờ này.',
        });
      }

      const booked = await this.slotUsage(tx, input.storeId, slotStart);
      if (booked + input.partySize > config.capacityPerSlot) {
        throw new ConflictException({
          code: 'SHOWROOM_SLOT_FULL',
          message: 'Khung giờ này đã đầy, vui lòng chọn khung giờ khác.',
        });
      }

      return tx.showroomVisit.create({
        data: {
          contactId: input.contactId ?? null,
          storeId: input.storeId ?? null,
          bookerId: actor.sub,
          actorId: actor.sub,
          scheduledAt: slotStart,
          slotStart,
          partySize: input.partySize,
          purpose: input.purpose,
          note: this.clean(input.note),
          status: 'SCHEDULED',
        },
        include: VISIT_INCLUDE,
      });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'showroom.visit_created',
      entityType: 'ShowroomVisit',
      entityId: visit.id,
      after: {
        scheduledAt: visit.scheduledAt.toISOString(),
        partySize: visit.partySize,
        storeId: visit.storeId,
      },
    });

    await this.notifications.emit('showroom.visit_requested', actor.sub, {
      visitId: visit.id,
      scheduledAt: visit.scheduledAt.toISOString(),
      partySize: visit.partySize,
      purpose: visit.purpose ?? '',
    });
    await this.notifyStaff('showroom.visit_admin_new', {
      visitId: visit.id,
      bookerEmail: visit.booker?.email ?? actor.email,
      scheduledAt: visit.scheduledAt.toISOString(),
      partySize: visit.partySize,
      purpose: visit.purpose ?? '',
      storeName: visit.store?.name ?? '',
    });

    return this.mapVisit(visit);
  }

  async createPublic(input: PublicCreateShowroomVisitInput, meta?: RequestMeta) {
    if (input.website && input.website.trim().length > 0) {
      throw new BadRequestException({
        code: 'SPAM_DETECTED',
        message: 'Yêu cầu đặt lịch không hợp lệ.',
      });
    }

    const config = await this.getConfig();
    const slotStart = this.resolveSlot(input.scheduledAt, config);
    await this.assertStore(input.storeId);

    const visit = await this.withSlotTransaction(async (tx) => {
      const duplicate = await tx.showroomVisit.findFirst({
        where: {
          slotStart,
          status: { in: [...ACTIVE_STATUSES] },
          contact: { phone: input.contactPhone, deletedAt: null },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException({
          code: 'SHOWROOM_DUPLICATE_BOOKING',
          message: 'Số điện thoại này đã có lịch tham quan trong khung giờ đã chọn.',
        });
      }

      const booked = await this.slotUsage(tx, input.storeId, slotStart);
      if (booked + input.partySize > config.capacityPerSlot) {
        throw new ConflictException({
          code: 'SHOWROOM_SLOT_FULL',
          message: 'Khung giờ này đã đầy, vui lòng chọn khung giờ khác.',
        });
      }

      const existingContact = await tx.crmContact.findFirst({
        where: { phone: input.contactPhone, deletedAt: null },
        select: { id: true },
      });
      const contactId = existingContact
        ? existingContact.id
        : (
            await tx.crmContact.create({
              data: {
                name: input.contactName,
                phone: input.contactPhone,
                email: input.contactEmail ?? null,
                type: 'prospect',
              },
              select: { id: true },
            })
          ).id;

      return tx.showroomVisit.create({
        data: {
          contactId,
          storeId: input.storeId ?? null,
          bookerId: null,
          actorId: null,
          scheduledAt: slotStart,
          slotStart,
          partySize: input.partySize,
          purpose: input.purpose,
          note: this.clean(input.note),
          status: 'SCHEDULED',
        },
        include: VISIT_INCLUDE,
      });
    });

    await this.audit.log({
      action: 'showroom.public_visit_created',
      entityType: 'ShowroomVisit',
      entityId: visit.id,
      after: {
        scheduledAt: visit.scheduledAt.toISOString(),
        partySize: visit.partySize,
        contactName: input.contactName,
        contactPhone: input.contactPhone,
      },
      ip: meta?.ip ?? undefined,
      userAgent: meta?.userAgent ?? undefined,
    });

    await this.notifyStaff('showroom.visit_admin_new', {
      visitId: visit.id,
      bookerEmail: input.contactEmail ?? `${input.contactName} (${input.contactPhone})`,
      scheduledAt: visit.scheduledAt.toISOString(),
      partySize: visit.partySize,
      purpose: visit.purpose ?? '',
      storeName: visit.store?.name ?? '',
    });

    return this.mapVisit(visit);
  }

  async listMine(actor: AccessPayload, query: ListShowroomVisitsQueryInput) {
    const where: Prisma.ShowroomVisitWhereInput = { bookerId: actor.sub };
    if (query.status) where.status = query.status;
    const [items, total] = await Promise.all([
      this.prisma.showroomVisit.findMany({
        where,
        include: VISIT_INCLUDE,
        orderBy: { scheduledAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.showroomVisit.count({ where }),
    ]);
    return {
      items: items.map((row) => this.mapVisit(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detailMine(actor: AccessPayload, id: string) {
    const visit = await this.prisma.showroomVisit.findUnique({
      where: { id },
      include: VISIT_INCLUDE,
    });
    if (!visit || visit.bookerId !== actor.sub) throw this.visitNotFound();
    return this.mapVisit(visit);
  }

  // ---------------------------------------------------------- admin views

  async listAdmin(query: AdminListShowroomVisitsQueryInput) {
    const where: Prisma.ShowroomVisitWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.storeId) where.storeId = query.storeId;
    if (query.bookerId) where.bookerId = query.bookerId;
    if (query.date) {
      const dayStart = parseVnDateKey(query.date);
      if (Number.isNaN(dayStart.getTime()) || vnDateKey(dayStart) !== query.date) {
        throw new BadRequestException({
          code: 'SHOWROOM_INVALID_DATE',
          message: 'Ngày không hợp lệ.',
        });
      }
      where.scheduledAt = { gte: dayStart, lt: new Date(dayStart.getTime() + DAY_MS) };
    }

    const [items, total] = await Promise.all([
      this.prisma.showroomVisit.findMany({
        where,
        include: VISIT_INCLUDE,
        orderBy: { scheduledAt: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.showroomVisit.count({ where }),
    ]);
    return {
      items: items.map((row) => this.mapVisit(row)),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async detailAdmin(id: string) {
    const visit = await this.prisma.showroomVisit.findUnique({
      where: { id },
      include: VISIT_INCLUDE,
    });
    if (!visit) throw this.visitNotFound();
    return this.mapVisit(visit);
  }

  async confirm(actor: AccessPayload, id: string) {
    const visit = await this.requireVisit(id);
    if (visit.status !== 'SCHEDULED') {
      throw new ConflictException({
        code: 'SHOWROOM_NOT_CONFIRMABLE',
        message: 'Chỉ lịch đang chờ xác nhận mới có thể duyệt.',
      });
    }
    const updated = await this.prisma.showroomVisit.update({
      where: { id },
      data: {
        status: 'CONFIRMED',
        confirmedAt: new Date(),
        confirmedById: actor.sub,
      },
      include: VISIT_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'showroom.visit_confirmed',
      entityType: 'ShowroomVisit',
      entityId: id,
      before: { status: visit.status },
      after: { status: updated.status },
    });
    await this.notifyBooker(updated, 'showroom.visit_confirmed', {
      note: 'Lịch tham quan của bạn đã được CVC xác nhận.',
    });
    return this.mapVisit(updated);
  }

  async reschedule(actor: AccessPayload, id: string, input: RescheduleShowroomVisitInput) {
    const visit = await this.requireVisit(id);
    if (!ACTIVE_STATUSES.includes(visit.status as (typeof ACTIVE_STATUSES)[number])) {
      throw new ConflictException({
        code: 'SHOWROOM_NOT_RESCHEDULABLE',
        message: 'Lịch đã kết thúc hoặc đã hủy, không thể đổi lịch.',
      });
    }
    const config = await this.getConfig();
    const slotStart = this.resolveSlot(input.scheduledAt, config);
    const partySize = input.partySize ?? visit.partySize;

    const updated = await this.withSlotTransaction(async (tx) => {
      if (visit.bookerId) {
        const duplicate = await tx.showroomVisit.findFirst({
          where: {
            bookerId: visit.bookerId,
            slotStart,
            status: { in: [...ACTIVE_STATUSES] },
            id: { not: id },
          },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException({
            code: 'SHOWROOM_DUPLICATE_BOOKING',
            message: 'Người đặt đã có lịch tham quan trong khung giờ này.',
          });
        }
      }

      const booked = await this.slotUsage(tx, visit.storeId ?? undefined, slotStart, id);
      if (booked + partySize > config.capacityPerSlot) {
        throw new ConflictException({
          code: 'SHOWROOM_SLOT_FULL',
          message: 'Khung giờ này đã đầy, vui lòng chọn khung giờ khác.',
        });
      }

      return tx.showroomVisit.update({
        where: { id },
        data: {
          scheduledAt: slotStart,
          slotStart,
          partySize,
          note: input.note !== undefined ? this.clean(input.note) : visit.note,
          status: visit.status === 'CONFIRMED' ? 'CONFIRMED' : 'SCHEDULED',
          rescheduledAt: new Date(),
          rescheduledFrom: visit.scheduledAt,
          reminderSentAt: null,
        },
        include: VISIT_INCLUDE,
      });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'showroom.visit_rescheduled',
      entityType: 'ShowroomVisit',
      entityId: id,
      before: { scheduledAt: visit.scheduledAt.toISOString(), partySize: visit.partySize },
      after: { scheduledAt: updated.scheduledAt.toISOString(), partySize: updated.partySize },
    });
    await this.notifyBooker(updated, 'showroom.visit_rescheduled', {
      previousScheduledAt: visit.scheduledAt.toISOString(),
      note: input.note ?? '',
    });
    return this.mapVisit(updated);
  }

  async cancel(actor: AccessPayload, id: string, input: CancelShowroomVisitInput) {
    const visit = await this.requireVisit(id);
    if (!ACTIVE_STATUSES.includes(visit.status as (typeof ACTIVE_STATUSES)[number])) {
      throw new ConflictException({
        code: 'SHOWROOM_NOT_CANCELLABLE',
        message: 'Lịch đã kết thúc hoặc đã hủy, không thể hủy lại.',
      });
    }
    const updated = await this.prisma.showroomVisit.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledById: actor.sub,
        cancelReason: this.clean(input.reason),
      },
      include: VISIT_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'showroom.visit_cancelled',
      entityType: 'ShowroomVisit',
      entityId: id,
      before: { status: visit.status },
      after: { status: updated.status, reason: this.clean(input.reason) },
    });
    await this.notifyBooker(updated, 'showroom.visit_cancelled', {
      reason: this.clean(input.reason) ?? '',
    });
    return this.mapVisit(updated);
  }

  async cancelMine(actor: AccessPayload, id: string, input: CancelShowroomVisitInput) {
    const visit = await this.requireVisit(id);
    if (visit.bookerId !== actor.sub) throw this.visitNotFound();
    if (!ACTIVE_STATUSES.includes(visit.status as (typeof ACTIVE_STATUSES)[number])) {
      throw new ConflictException({
        code: 'SHOWROOM_NOT_CANCELLABLE',
        message: 'Lịch đã kết thúc hoặc đã hủy, không thể hủy lại.',
      });
    }
    const updated = await this.prisma.showroomVisit.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledById: actor.sub,
        cancelReason: this.clean(input.reason),
      },
      include: VISIT_INCLUDE,
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'showroom.visit_cancelled_by_booker',
      entityType: 'ShowroomVisit',
      entityId: id,
      before: { status: visit.status },
      after: { status: updated.status, reason: this.clean(input.reason) },
    });
    await this.notifyStaff('showroom.visit_cancelled_by_booker', {
      visitId: id,
      bookerEmail: updated.booker?.email ?? '',
      scheduledAt: updated.scheduledAt.toISOString(),
      reason: this.clean(input.reason) ?? '',
    });
    return this.mapVisit(updated);
  }

  // -------------------------------------------------------------- reminders

  // Cron sweep (P4.51): remind the booker once when the visit is inside the
  // configured lead window. A marker on the row keeps repeated ticks harmless.
  async remindDueVisits() {
    const config = await this.getConfig();
    const now = new Date();
    const until = new Date(now.getTime() + config.reminderLeadHours * 3600_000);
    const due = await this.prisma.showroomVisit.findMany({
      where: {
        status: { in: [...ACTIVE_STATUSES] },
        scheduledAt: { gte: now, lte: until },
        reminderSentAt: null,
        bookerId: { not: null },
      },
      include: VISIT_INCLUDE,
      orderBy: { scheduledAt: 'asc' },
      take: 200,
    });

    let sent = 0;
    for (const visit of due) {
      if (!visit.bookerId) continue;
      await this.notifications.emit('showroom.visit_reminder', visit.bookerId, {
        visitId: visit.id,
        scheduledAt: visit.scheduledAt.toISOString(),
        partySize: visit.partySize,
        purpose: visit.purpose ?? '',
        storeName: visit.store?.name ?? '',
      });
      await this.prisma.showroomVisit.update({
        where: { id: visit.id },
        data: { reminderSentAt: new Date() },
      });
      sent += 1;
    }
    return { due: due.length, sent, leadHours: config.reminderLeadHours };
  }

  // -------------------------------------------------------------- helpers

  private async getConfig(): Promise<ShowroomConfig> {
    const [slotMinutes, capacityPerSlot, openHour, closeHour, horizonDays, reminderLeadHours] =
      await Promise.all([
        this.settings.get<number>('showroom.slotMinutes'),
        this.settings.get<number>('showroom.capacityPerSlot'),
        this.settings.get<number>('showroom.openHour'),
        this.settings.get<number>('showroom.closeHour'),
        this.settings.get<number>('showroom.bookingHorizonDays'),
        this.settings.get<number>('showroom.reminderLeadHours'),
      ]);
    const open = Math.max(0, Math.min(openHour, 23));
    const close = Math.max(open + 1, Math.min(closeHour, 24));
    return {
      slotMinutes: Math.max(15, slotMinutes),
      capacityPerSlot: Math.max(1, capacityPerSlot),
      openHour: open,
      closeHour: close,
      horizonDays: Math.max(1, horizonDays),
      reminderLeadHours: Math.max(1, reminderLeadHours),
    };
  }

  // Snap a requested instant to the start of its slot in Vietnam time. This
  // both normalizes stored times and rejects requests outside opening hours or
  // beyond the booking horizon.
  private resolveSlot(requested: Date, config: ShowroomConfig): Date {
    if (Number.isNaN(requested.getTime())) {
      throw new BadRequestException({
        code: 'SHOWROOM_INVALID_TIME',
        message: 'Thời gian tham quan không hợp lệ.',
      });
    }
    const dayStart = vnDayStart(requested);
    const minutes = Math.floor((requested.getTime() - dayStart.getTime()) / 60_000);
    const openMinutes = config.openHour * 60;
    const closeMinutes = config.closeHour * 60;
    if (minutes < openMinutes || minutes >= closeMinutes) {
      throw new BadRequestException({
        code: 'SHOWROOM_OUTSIDE_HOURS',
        message: `Showroom chỉ nhận lịch từ ${pad(config.openHour)}:00 đến ${pad(config.closeHour)}:00.`,
      });
    }
    const slotIndex = Math.floor((minutes - openMinutes) / config.slotMinutes);
    const slotStart = new Date(
      dayStart.getTime() + (openMinutes + slotIndex * config.slotMinutes) * 60_000,
    );
    const now = Date.now();
    if (slotStart.getTime() < now - 60_000) {
      throw new BadRequestException({
        code: 'SHOWROOM_TIME_IN_PAST',
        message: 'Không thể đặt lịch trong quá khứ.',
      });
    }
    if (slotStart.getTime() > now + config.horizonDays * DAY_MS) {
      throw new BadRequestException({
        code: 'SHOWROOM_BEYOND_HORIZON',
        message: `Chỉ có thể đặt lịch trước tối đa ${config.horizonDays} ngày.`,
      });
    }
    return slotStart;
  }

  private async withSlotTransaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(fn, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        if (isRetryableTransactionError(error) && attempt < 2) continue;
        throw error;
      }
    }
    // Unreachable: the loop either returns or throws.
    throw new ConflictException({
      code: 'SHOWROOM_SLOT_BUSY',
      message: 'Khung giờ đang được xử lý, vui lòng thử lại.',
    });
  }

  private async slotUsage(
    tx: Prisma.TransactionClient,
    storeId: string | undefined,
    slotStart: Date,
    excludeId?: string,
  ): Promise<number> {
    const usage = await tx.showroomVisit.aggregate({
      where: {
        storeId: storeId ?? null,
        slotStart,
        status: { in: [...ACTIVE_STATUSES] },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      _sum: { partySize: true },
    });
    return usage._sum?.partySize ?? 0;
  }

  private async assertStore(storeId?: string): Promise<void> {
    if (!storeId) return;
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: { id: true, isActive: true, deletedAt: true },
    });
    if (!store || !store.isActive || store.deletedAt) {
      throw new BadRequestException({
        code: 'SHOWROOM_STORE_NOT_FOUND',
        message: 'Showroom/điểm bán không tồn tại hoặc đã ngừng hoạt động.',
      });
    }
  }

  private async assertContact(actor: AccessPayload, contactId?: string): Promise<void> {
    if (!contactId) return;
    const contact = await this.prisma.crmContact.findUnique({
      where: { id: contactId },
      select: { id: true, userId: true, deletedAt: true },
    });
    if (!contact || contact.userId !== actor.sub || contact.deletedAt) {
      throw new BadRequestException({
        code: 'SHOWROOM_CONTACT_NOT_FOUND',
        message: 'Liên hệ không tồn tại hoặc không thuộc tài khoản của bạn.',
      });
    }
  }

  private async requireVisit(id: string) {
    const visit = await this.prisma.showroomVisit.findUnique({ where: { id } });
    if (!visit) throw this.visitNotFound();
    return visit;
  }

  private async notifyBooker(
    visit: VisitRow,
    event: string,
    extra: Record<string, unknown>,
  ): Promise<void> {
    if (!visit.bookerId) return;
    await this.notifications.emit(event, visit.bookerId, {
      visitId: visit.id,
      scheduledAt: visit.scheduledAt.toISOString(),
      partySize: visit.partySize,
      purpose: visit.purpose ?? '',
      storeName: visit.store?.name ?? '',
      ...extra,
    });
  }

  private async notifyStaff(event: string, data: Record<string, unknown>): Promise<void> {
    const staff = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: { some: { role: { in: ['admin_ops', 'admin_super'] } } },
      },
      select: { id: true },
    });
    for (const row of staff) await this.notifications.emit(event, row.id, data);
  }

  private clean(value?: string | null): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  }

  private visitNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'SHOWROOM_VISIT_NOT_FOUND',
      message: VISIT_NOT_FOUND,
    });
  }

  private contactNotFound(): BadRequestException {
    return new BadRequestException({
      code: 'SHOWROOM_CONTACT_NOT_FOUND',
      message: 'Liên hệ không tồn tại hoặc không thuộc tài khoản của bạn.',
    });
  }

  private mapVisit(row: VisitRow) {
    return {
      id: row.id,
      status: row.status,
      bookerId: row.bookerId,
      booker: row.booker,
      contactId: row.contactId,
      contact: row.contact,
      storeId: row.storeId,
      store: row.store,
      scheduledAt: row.scheduledAt.toISOString(),
      slotStart: row.slotStart.toISOString(),
      partySize: row.partySize,
      purpose: row.purpose,
      note: row.note,
      visitedAt: row.visitedAt?.toISOString() ?? null,
      confirmedAt: row.confirmedAt?.toISOString() ?? null,
      confirmedBy: row.confirmedBy,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      cancelledBy: row.cancelledBy,
      cancelReason: row.cancelReason,
      rescheduledAt: row.rescheduledAt?.toISOString() ?? null,
      rescheduledFrom: row.rescheduledFrom?.toISOString() ?? null,
      reminderSentAt: row.reminderSentAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
