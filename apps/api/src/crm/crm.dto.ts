import { z } from 'zod';

// P4.49 — network/CRM. Contacts cover buyers, suppliers, prospective stores
// and other leads. A contact belongs to one sales user (admin can reassign);
// the service enforces that sales only ever reads/updates their own contacts.

export const crmContactTypeSchema = z.enum([
  'buyer',
  'supplier',
  'retailer',
  'lead',
  'prospect',
  'partner',
]);
export type CrmContactType = z.infer<typeof crmContactTypeSchema>;

export const crmPipelineStageSchema = z.enum([
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'PROPOSAL',
  'NEGOTIATION',
  'WON',
  'LOST',
]);
export type CrmPipelineStageValue = z.infer<typeof crmPipelineStageSchema>;

export const crmActivityTypeSchema = z.enum(['CALL', 'EMAIL', 'VISIT', 'NOTE', 'OTHER']);

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(50);

// There is deliberately no marketing/export mode on the service view.
const servicePurpose = z.literal('SERVICE').default('SERVICE');
const servicePage = z.coerce.number().int().min(1).max(100000).default(1);
export const sourcingBuyersQuery = z
  .object({
    purpose: servicePurpose,
    q: z.string().trim().min(1).max(100).optional(),
    page: servicePage,
  })
  .strict();
export const sourcingHistoryQuery = z
  .object({
    purpose: servicePurpose,
    page: servicePage,
    activityPage: servicePage,
  })
  .strict();
export const sourcingBuyerId = z.string().cuid();
export type SourcingBuyersQuery = z.infer<typeof sourcingBuyersQuery>;
export type SourcingHistoryQuery = z.infer<typeof sourcingHistoryQuery>;

const boolQuery = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((value) => value === true || value === 'true' || value === '1')
  .optional();

export const listContactsQuerySchema = z.object({
  type: crmContactTypeSchema.optional(),
  stage: crmPipelineStageSchema.optional(),
  assignedToId: z.string().cuid().optional(),
  q: z.string().trim().min(1).max(100).optional(),
  overdue: boolQuery,
  page,
  limit,
});
export type ListContactsQueryInput = z.infer<typeof listContactsQuerySchema>;

export const createContactSchema = z.object({
  name: z.string().trim().min(1).max(191),
  phone: z.string().trim().max(20).optional(),
  email: z.string().trim().email().max(191).optional(),
  type: crmContactTypeSchema.default('lead'),
  userId: z.string().cuid().optional(),
  storeId: z.string().cuid().optional(),
  assignedToId: z.string().cuid().optional(),
  stage: crmPipelineStageSchema.default('NEW'),
  nextFollowUpAt: z.coerce.date().optional(),
  reminderNote: z.string().trim().max(500).optional(),
  sourcingRequestId: z.string().cuid().optional(),
  notes: z.string().trim().max(5000).optional(),
});
export type CreateContactInput = z.infer<typeof createContactSchema>;

export const updateContactSchema = z
  .object({
    name: z.string().trim().min(1).max(191).optional(),
    phone: z.string().trim().max(20).nullable().optional(),
    email: z.string().trim().email().max(191).nullable().optional(),
    type: crmContactTypeSchema.optional(),
    userId: z.string().cuid().nullable().optional(),
    storeId: z.string().cuid().nullable().optional(),
    assignedToId: z.string().cuid().nullable().optional(),
    stage: crmPipelineStageSchema.optional(),
    nextFollowUpAt: z.coerce.date().nullable().optional(),
    reminderNote: z.string().trim().max(500).nullable().optional(),
    sourcingRequestId: z.string().cuid().nullable().optional(),
    notes: z.string().trim().max(5000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Cần ít nhất một trường để cập nhật.',
  });
export type UpdateContactInput = z.infer<typeof updateContactSchema>;

export const createActivitySchema = z.object({
  type: crmActivityTypeSchema.default('NOTE'),
  subject: z.string().trim().min(1).max(200),
  content: z.string().trim().max(5000).optional(),
  occurredAt: z.coerce.date().optional(),
  // Optional pipeline update in the same call (e.g. a call moves NEW → CONTACTED).
  stage: crmPipelineStageSchema.optional(),
  nextFollowUpAt: z.coerce.date().nullable().optional(),
  reminderNote: z.string().trim().max(500).nullable().optional(),
});
export type CreateActivityInput = z.infer<typeof createActivitySchema>;

export const pipelineQuerySchema = z.object({
  type: crmContactTypeSchema.optional(),
  assignedToId: z.string().cuid().optional(),
  reminderDays: z.coerce.number().int().min(1).max(90).default(7),
});
export type PipelineQueryInput = z.infer<typeof pipelineQuerySchema>;
