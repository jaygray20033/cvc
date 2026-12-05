import { z } from 'zod';

// P4.53 — role-based report hub. One route family builds a report for the
// caller's role, and a background job renders the same figures to Excel/PDF.

export const REPORT_TYPES = [
  'customer',
  'buyer',
  'retailer',
  'supplier',
  'sales',
  'admin-overview',
  'admin-finance',
  'admin-operations',
  'admin-sales',
] as const;
export const reportTypeSchema = z.enum(REPORT_TYPES);
export type ReportType = (typeof REPORT_TYPES)[number];

export const reportExportFormatSchema = z.enum(['xlsx', 'pdf']);
export type ReportExportFormat = z.infer<typeof reportExportFormatSchema>;

const periodShape = {
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
};

export const hubReportQuerySchema = z
  .object({
    ...periodShape,
    // "true" bypasses the Redis cache so the caller sees fresh figures.
    refresh: z.enum(['true', 'false']).optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'Ngày bắt đầu kỳ phải trước hoặc bằng ngày kết thúc kỳ.',
    path: ['to'],
  })
  .refine((value) => !value.to || value.to.getTime() <= Date.now() + 86_400_000, {
    message: 'Ngày kết thúc kỳ không được ở quá xa trong tương lai.',
    path: ['to'],
  });
export type HubReportQueryInput = z.infer<typeof hubReportQuerySchema>;

export const createReportExportSchema = z
  .object({
    ...periodShape,
    format: reportExportFormatSchema.default('xlsx'),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'Ngày bắt đầu kỳ phải trước hoặc bằng ngày kết thúc kỳ.',
    path: ['to'],
  });
export type CreateReportExportInput = z.infer<typeof createReportExportSchema>;
