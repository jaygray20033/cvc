import { z } from 'zod';

// P4.28 - finance period reports and per-user statements.
export const reportFormatSchema = z.enum(['json', 'csv', 'xlsx', 'pdf']);
export type ReportFormat = z.infer<typeof reportFormatSchema>;

export const periodReportSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  format: reportFormatSchema.default('json'),
});
export type PeriodReportInput = z.infer<typeof periodReportSchema>;

export const userStatementReportSchema = periodReportSchema;
export type UserStatementReportInput = z.infer<typeof userStatementReportSchema>;
