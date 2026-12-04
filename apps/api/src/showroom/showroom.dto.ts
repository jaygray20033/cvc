import { z } from 'zod';

// P4.51 — trade showroom booking. A visit belongs to one booker (user) or, for
// sales-assisted visits, to a CRM contact. Capacity is measured in visitors
// (party size) per normalized slot, so a full slot cannot be overbooked.

export const showroomVisitStatusSchema = z.enum([
  'SCHEDULED',
  'CONFIRMED',
  'DONE',
  'CANCELLED',
  'NO_SHOW',
]);
export type ShowroomVisitStatusValue = z.infer<typeof showroomVisitStatusSchema>;

const dateOnly = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải có dạng YYYY-MM-DD.');

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(50);

export const listShowroomSlotsQuerySchema = z.object({
  // Omitted = today in Vietnam time.
  date: dateOnly.optional(),
  storeId: z.string().cuid().optional(),
});
export type ListShowroomSlotsQueryInput = z.infer<typeof listShowroomSlotsQuerySchema>;

export const createShowroomVisitSchema = z.object({
  scheduledAt: z.coerce.date(),
  partySize: z.coerce.number().int().min(1).max(50).default(1),
  purpose: z.string().trim().min(3).max(500),
  storeId: z.string().cuid().optional(),
  // Optional CRM contact; when present it must belong to the booker.
  contactId: z.string().cuid().optional(),
  note: z.string().trim().max(500).optional(),
});
export type CreateShowroomVisitInput = z.infer<typeof createShowroomVisitSchema>;

export const rescheduleShowroomVisitSchema = z.object({
  scheduledAt: z.coerce.date(),
  partySize: z.coerce.number().int().min(1).max(50).optional(),
  note: z.string().trim().max(500).optional(),
});
export type RescheduleShowroomVisitInput = z.infer<typeof rescheduleShowroomVisitSchema>;

export const cancelShowroomVisitSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type CancelShowroomVisitInput = z.infer<typeof cancelShowroomVisitSchema>;

export const listShowroomVisitsQuerySchema = z.object({
  status: showroomVisitStatusSchema.optional(),
  page,
  limit,
});
export type ListShowroomVisitsQueryInput = z.infer<typeof listShowroomVisitsQuerySchema>;

export const adminListShowroomVisitsQuerySchema = listShowroomVisitsQuerySchema.extend({
  date: dateOnly.optional(),
  storeId: z.string().cuid().optional(),
  bookerId: z.string().cuid().optional(),
});
export type AdminListShowroomVisitsQueryInput = z.infer<typeof adminListShowroomVisitsQuerySchema>;

// F17 — public showroom visit booking (prospect contact + honeypot).
export const publicCreateShowroomVisitSchema = z.object({
  contactName: z.string().trim().min(2).max(191),
  contactPhone: z
    .string()
    .trim()
    .regex(/^[+0-9]{8,16}$/, 'Số điện thoại định dạng 09xxxxxxxx hoặc +84xxxxxxxxx.'),
  contactEmail: z.string().trim().toLowerCase().email().max(191).optional(),
  scheduledAt: z.coerce.date(),
  partySize: z.coerce.number().int().min(1).max(50).default(1),
  purpose: z.string().trim().min(3).max(500),
  storeId: z.string().cuid().optional(),
  note: z.string().trim().max(500).optional(),
  website: z.string().max(500).optional(),
});
export type PublicCreateShowroomVisitInput = z.infer<typeof publicCreateShowroomVisitSchema>;
