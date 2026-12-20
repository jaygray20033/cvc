import { z } from 'zod';

// P4.52 — support channel between users and CVC. A ticket is owned by exactly
// one user and is completely separate from Deal Room messages. Status flow:
// OPEN → PENDING (staff replied/claimed) → RESOLVED. A new user message
// reopens a pending/resolved ticket.

export const supportTicketStatusSchema = z.enum(['OPEN', 'PENDING', 'RESOLVED']);
export type SupportTicketStatusValue = z.infer<typeof supportTicketStatusSchema>;

export const supportTicketPrioritySchema = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
export type SupportTicketPriorityValue = z.infer<typeof supportTicketPrioritySchema>;

export const supportTicketCategorySchema = z.enum([
  'ORDER',
  'PAYMENT',
  'ACCOUNT',
  'SHIPPING',
  'OTHER',
]);
export type SupportTicketCategoryValue = z.infer<typeof supportTicketCategorySchema>;

const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(50);

const attachmentFileIds = z.array(z.string().cuid()).max(5).optional();

export const conversationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(30).default(12),
  })
  .strict();
export type ConversationQuery = z.infer<typeof conversationQuerySchema>;

export const readSupportMessagesSchema = z
  .object({
    messageIds: z.array(z.string().cuid()).min(1).max(100),
  })
  .strict();

export const createSupportTicketSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  category: supportTicketCategorySchema.default('OTHER'),
  priority: supportTicketPrioritySchema.default('NORMAL'),
  message: z.string().trim().min(1).max(5000),
  attachmentFileIds,
});
export type CreateSupportTicketInput = z.infer<typeof createSupportTicketSchema>;

export const listSupportTicketsQuerySchema = z.object({
  status: supportTicketStatusSchema.optional(),
  page,
  limit,
});
export type ListSupportTicketsQueryInput = z.infer<typeof listSupportTicketsQuerySchema>;

export const adminListSupportTicketsQuerySchema = listSupportTicketsQuerySchema.extend({
  assignedToId: z.string().cuid().optional(),
  userId: z.string().cuid().optional(),
  priority: supportTicketPrioritySchema.optional(),
  q: z.string().trim().min(1).max(100).optional(),
});
export type AdminListSupportTicketsQueryInput = z.infer<typeof adminListSupportTicketsQuerySchema>;

export const createSupportMessageSchema = z.object({
  body: z.string().trim().min(1).max(5000),
  attachmentFileIds,
});
export type CreateSupportMessageInput = z.infer<typeof createSupportMessageSchema>;

export const adminCreateSupportMessageSchema = createSupportMessageSchema.extend({
  // Staff-only note: stored on the ticket but never shown to the owner.
  internal: z.boolean().default(false),
});
export type AdminCreateSupportMessageInput = z.infer<typeof adminCreateSupportMessageSchema>;

export const assignSupportTicketSchema = z.object({
  // Omitted = assign to the acting staff member.
  assignedToId: z.string().cuid().optional(),
});
export type AssignSupportTicketInput = z.infer<typeof assignSupportTicketSchema>;

export const resolveSupportTicketSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});
export type ResolveSupportTicketInput = z.infer<typeof resolveSupportTicketSchema>;

// F17 — anonymous public contact form with anti-spam honeypot (`website`).
export const publicContactSchema = z.object({
  name: z.string().trim().min(2).max(191),
  email: z.string().trim().toLowerCase().email().max(191),
  phone: z
    .string()
    .trim()
    .max(32)
    .optional()
    .refine((v) => !v || /^[+0-9 ()-]{8,20}$/.test(v), 'Số điện thoại không hợp lệ.'),
  subject: z.string().trim().min(3).max(200),
  category: supportTicketCategorySchema.default('OTHER'),
  message: z.string().trim().min(10).max(5000),
  website: z.string().max(500).optional(),
});
export type PublicContactInput = z.infer<typeof publicContactSchema>;
