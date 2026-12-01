import { z } from 'zod';

// P4.21 — demo automation is only reachable when ENABLE_SIMULATION=true.
export const setSimulationSchema = z.object({
  enabled: z.boolean(),
});
export type SetSimulationInput = z.infer<typeof setSimulationSchema>;

export const pumpSimulationSchema = z.object({
  orderId: z.string().cuid().optional(),
  now: z.coerce.date().optional(),
});
export type PumpSimulationInput = z.infer<typeof pumpSimulationSchema>;

// P4.34/P4.35 — jump to `now` so payment deadlines and lot deadlines fire.
export const elapsedCampaignsSchema = z.object({
  now: z.coerce.date().optional(),
});
export type ElapsedCampaignsInput = z.infer<typeof elapsedCampaignsSchema>;

// P4.38 — one fake trading day for a lot that is being distributed. Without
// `units` the day clears about a third of what is still on the shelves.
export const simulateDaySchema = z.object({
  units: z.number().int().min(1).max(100_000).optional(),
  storeId: z.string().cuid().optional(),
  now: z.coerce.date().optional(),
});
export type SimulateDayInput = z.infer<typeof simulateDaySchema>;
