import { z } from 'zod';

// P4.27 - bank statement import + reconciliation actions (finance only).
export const importBankStatementSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  // UTF-8 CSV/TSV text, or a base64 XLSX file.
  content: z.string().min(1).max(8_000_000),
  encoding: z.enum(['utf8', 'base64']).default('utf8'),
});
export type ImportBankStatementInput = z.infer<typeof importBankStatementSchema>;

export const listBankStatementsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListBankStatementsInput = z.infer<typeof listBankStatementsSchema>;

export const listStatementLinesSchema = z.object({
  status: z.enum(['UNMATCHED', 'MATCHED', 'IGNORED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListStatementLinesInput = z.infer<typeof listStatementLinesSchema>;

export const runReconciliationSchema = z.object({
  importId: z.string().cuid(),
});
export type RunReconciliationInput = z.infer<typeof runReconciliationSchema>;

export const listReconciliationRunsSchema = z.object({
  status: z.enum(['RUNNING', 'COMPLETED', 'FAILED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListReconciliationRunsInput = z.infer<typeof listReconciliationRunsSchema>;

export const reconciliationTargetTypes = ['payment', 'payout', 'withdrawal'] as const;
export type ReconciliationTargetType = (typeof reconciliationTargetTypes)[number];

export const assignReconciliationItemSchema = z.object({
  bankLineId: z.string().cuid(),
  targetType: z.enum(reconciliationTargetTypes),
  targetId: z.string().trim().min(1).max(64),
  note: z.string().trim().max(500).optional(),
});
export type AssignReconciliationItemInput = z.infer<typeof assignReconciliationItemSchema>;

export const ignoreReconciliationItemSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type IgnoreReconciliationItemInput = z.infer<typeof ignoreReconciliationItemSchema>;

export const reverseReconciliationItemSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type ReverseReconciliationItemInput = z.infer<typeof reverseReconciliationItemSchema>;

export const refundExcessSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type RefundExcessInput = z.infer<typeof refundExcessSchema>;

export const resolveDuplicateItemSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type ResolveDuplicateItemInput = z.infer<typeof resolveDuplicateItemSchema>;

export const reconciliationReportSchema = z.object({
  format: z.enum(['csv', 'json']).default('csv'),
});
export type ReconciliationReportInput = z.infer<typeof reconciliationReportSchema>;
