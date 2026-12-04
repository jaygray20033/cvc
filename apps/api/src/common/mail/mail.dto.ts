import { z } from 'zod';

export const emailDeliveryStatuses = ['QUEUED', 'DEFERRED', 'SENT', 'FAILED'] as const;
export const emailDeliveryCategories = ['OTP', 'SECURITY', 'MANDATORY', 'OPTIONAL'] as const;

export const listAdminEmailsSchema = z.object({
  status: z.enum(emailDeliveryStatuses).optional(),
  category: z.enum(emailDeliveryCategories).optional(),
  to: z.string().trim().max(191).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListAdminEmailsInput = z.infer<typeof listAdminEmailsSchema>;
