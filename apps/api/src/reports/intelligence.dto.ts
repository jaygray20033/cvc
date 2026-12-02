import { z } from 'zod';

// P4.48 — market intelligence and demand forecast. Both endpoints read only
// real Sale/SaleLine rows (status COMPLETED, kind SALE) in the requested
// period; the forecast parameters default to the sourcing demo settings.

export const intelligenceQuerySchema = z
  .object({
    sku: z.string().trim().min(1).max(32).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .refine((value) => !value.from || !value.to || value.from.getTime() <= value.to.getTime(), {
    message: 'Khoảng thời gian không hợp lệ.',
    path: ['from'],
  });
export type IntelligenceQueryInput = z.infer<typeof intelligenceQuerySchema>;

export const forecastQuerySchema = intelligenceQuerySchema;
export type ForecastQueryInput = z.infer<typeof forecastQuerySchema>;
