import { z } from 'zod';

// P5.18 / B1: user-facing notification preferences only expose `inApp` and
// `email`. Unknown/legacy channels (`sms`, `zns`, `push`) are rejected by `.strict()`.
export const updatePreferencesSchema = z
  .object({
    email: z.boolean().optional(),
    inApp: z.boolean().optional(),
  })
  .strict();
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

export class UpdatePreferencesDto {
  static schema = updatePreferencesSchema;
  email?: boolean;
  inApp?: boolean;
}

export const unsubscribeQuerySchema = z.object({
  token: z.string().trim().min(16).max(1024),
});
export type UnsubscribeQueryInput = z.infer<typeof unsubscribeQuerySchema>;
