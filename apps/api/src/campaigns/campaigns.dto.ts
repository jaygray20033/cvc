import { z } from 'zod';

// P4.29/P4.30 — campaign admin + public endpoints. Money is integer VND only
// (D4); rates carry at most 4 decimals to match Prisma Decimal(6,4).
const vndMoney = z.number().int('Số tiền phải là số nguyên VND.').min(0).max(1_000_000_000_000);

const shareRate = z
  .number()
  .min(0, 'Tỷ lệ phải nằm trong khoảng [0, 1].')
  .max(1, 'Tỷ lệ phải nằm trong khoảng [0, 1].')
  .refine((value) => Math.abs(value * 10000 - Math.round(value * 10000)) < 1e-6, {
    message: 'Tỷ lệ tối đa 4 chữ số thập phân.',
  });

export const campaignEconomicsParamsSchema = z.object({
  costPrice: vndMoney,
  retailPrice: vndMoney,
  logisticsCost: vndMoney.default(0),
  storageCost: vndMoney.default(0),
  otherCost: vndMoney.default(0),
  participantShareRate: shareRate,
  retailerShareRate: shareRate,
  cvcFeeRate: shareRate,
});
export type CampaignEconomicsParamsInput = z.infer<typeof campaignEconomicsParamsSchema>;

export const riskKindSchema = z.enum(['DEMAND', 'SUPPLY', 'LOGISTICS', 'FX', 'OTHER']);
export const riskLevelSchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);

const riskInputSchema = z.object({
  kind: riskKindSchema,
  level: riskLevelSchema,
  note: z.string().trim().max(1000).optional(),
  mitigation: z.string().trim().max(1000).optional(),
});
export type CampaignRiskInput = z.infer<typeof riskInputSchema>;

const surveyInputSchema = z.object({
  title: z.string().trim().max(200).optional(),
  payload: z.record(z.unknown()).optional(),
});
export type CampaignSurveyInput = z.infer<typeof surveyInputSchema>;

const campaignLineInputSchema = z.object({
  productId: z.string().cuid(),
  plannedQty: z.number().int().min(1).max(10_000_000),
  unitPrice: vndMoney.optional(),
});
export type CampaignLineInput = z.infer<typeof campaignLineInputSchema>;

export const createCampaignSchema = campaignEconomicsParamsSchema.extend({
  name: z.string().trim().min(3).max(200),
  capacity: z.number().int().min(1).max(10_000_000),
  deadline: z.coerce.date().optional(),
  supplierId: z.string().cuid().optional(),
  depositRate: shareRate.default(0.3),
  returnAfterDays: z.number().int().min(0).max(365).default(45), // D5
  returnBonusRate: shareRate.default(0.03), // D5
  lines: z.array(campaignLineInputSchema).max(50).optional(),
  risks: z.array(riskInputSchema).max(20).optional(),
  surveys: z.array(surveyInputSchema).max(10).optional(),
});
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

export const updateCampaignSchema = createCampaignSchema.omit({ lines: true }).partial();
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;

export const addCampaignLinesSchema = z.object({
  lines: z.array(campaignLineInputSchema).min(1).max(50),
});
export type AddCampaignLinesInput = z.infer<typeof addCampaignLinesSchema>;

export const previewEconomicsSchema = campaignEconomicsParamsSchema.extend({
  amount: vndMoney.refine((value) => value > 0, 'Số tiền phải lớn hơn 0.').optional(),
  capacity: z.number().int().min(1).max(10_000_000).optional(),
});
export type PreviewEconomicsInput = z.infer<typeof previewEconomicsSchema>;

export const listCampaignsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListCampaignsQueryInput = z.infer<typeof listCampaignsQuerySchema>;
