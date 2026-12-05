import { parseVndAmount } from '@cvc/shared';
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
  status: z.enum(['ACTIVE', 'CLOSED', 'OPEN', 'FULL', 'EXPIRED']).optional(),
  sort: z.enum(['deadline_asc', 'created_desc', 'progress_desc', 'min_entry_asc']).optional(),
});
export type ListCampaignsQueryInput = z.infer<typeof listCampaignsQuerySchema>;

// P4.31 — the amount a user wants to spend. Accepts a number or the demo text
// form "1.000.000" and always becomes a positive integer VND.
const amountInput = z.union([z.number(), z.string().min(1).max(32)]).transform((value, ctx) => {
  const amount = parseVndAmount(value);
  if (amount === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Số tiền phải là số nguyên VND lớn hơn 0 (ví dụ 1.000.000).',
    });
    return z.NEVER;
  }
  return amount;
});

export const quoteCampaignSchema = z.object({ amount: amountInput });
export type QuoteCampaignInput = z.infer<typeof quoteCampaignSchema>;

export const joinCampaignSchema = z.object({
  amount: amountInput,
  note: z.string().trim().max(500).optional(),
});
export type JoinCampaignInput = z.infer<typeof joinCampaignSchema>;

// P4.33 — closing decision for a lot. AUTO applies the configured threshold
// rate; PRODUCE/CANCEL let an admin override the outcome explicitly.
export const closeCampaignSchema = z.object({
  decision: z.enum(['AUTO', 'PRODUCE', 'CANCEL']).default('AUTO'),
  note: z.string().trim().max(500).optional(),
});
export type CloseCampaignInput = z.infer<typeof closeCampaignSchema>;

// P4.34 — one step of the 7-stage machine. The machine decides who may ask for
// which step; the note / files are the progress report of that step.
export const campaignStageSchema = z.enum([
  'REGISTRATION',
  'CLOSING',
  'PRODUCTION',
  'QC',
  'SHIPPING',
  'WAREHOUSE',
  'DISTRIBUTION',
]);
export type CampaignStageInput = z.infer<typeof campaignStageSchema>;

export const advanceCampaignSchema = z.object({
  to: campaignStageSchema,
  note: z.string().trim().max(400).optional(),
  reportFileIds: z.array(z.string().cuid()).max(10).optional(),
});
export type AdvanceCampaignInput = z.infer<typeof advanceCampaignSchema>;

// Cancellation needs a reason because money is returned.
export const cancelCampaignSchema = z.object({
  reason: z.string().trim().min(3).max(400),
  note: z.string().trim().max(400).optional(),
});
export type CancelCampaignInput = z.infer<typeof cancelCampaignSchema>;

// P4.35 — inbound stock of a lot. storeId omitted = CVC central warehouse.
export const receiveGoodsSchema = z.object({
  storeId: z.string().cuid().optional(),
  note: z.string().trim().max(400).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().cuid(),
        quantity: z.number().int().min(1).max(10_000_000),
        lotNo: z.string().trim().max(64).optional(),
        expiryAt: z.coerce.date().optional(),
      }),
    )
    .min(1)
    .max(50),
});
export type ReceiveGoodsInput = z.infer<typeof receiveGoodsSchema>;

export const adminCampaignQuerySchema = z.object({
  status: z.enum(['DRAFT', 'ACTIVE', 'CLOSED', 'CANCELLED']).optional(),
  stage: campaignStageSchema.optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminCampaignQueryInput = z.infer<typeof adminCampaignQuerySchema>;
