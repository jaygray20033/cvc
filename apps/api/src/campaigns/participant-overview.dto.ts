import { z } from 'zod';

// P4.37 — query shapes for the participant tracking pages.

const page = z.coerce.number().int().min(1).max(1000).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);

export const listOverviewQuerySchema = z.object({
  campaignId: z.string().cuid().optional(),
  status: z
    .enum([
      'PENDING',
      'PENDING_SIGN',
      'PENDING_PAYMENT',
      'PAID',
      'ACTIVE',
      'CONFIRMED',
      'COMPLETED',
      'CANCELLED',
      'EXPIRED',
    ])
    .optional(),
  onlyVariance: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  page,
  limit,
});

export type ListOverviewQueryInput = z.infer<typeof listOverviewQuerySchema>;

export const settlementQuerySchema = z.object({
  format: z.enum(['json', 'csv']).default('json'),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type SettlementQueryInput = z.infer<typeof settlementQuerySchema>;
