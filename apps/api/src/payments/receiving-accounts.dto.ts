import { RECEIVING_ACCOUNT_PURPOSES } from '@cvc/shared';
import { z } from 'zod';

// P5.9 — CVC receiving bank accounts (two-layer admin_super approval, audit & history).
const accountNoSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, ''))
  .refine((value) => /^[A-Za-z0-9]{6,24}$/.test(value), {
    message: 'Số tài khoản phải gồm 6–24 ký tự số hoặc chữ không khoảng trắng.',
  });

const bankBinSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Mã BIN ngân hàng NAPAS phải gồm đúng 6 chữ số.');

export const receivingAccountPurposeSchema = z.enum(RECEIVING_ACCOUNT_PURPOSES);
export type ReceivingAccountPurposeInput = z.infer<typeof receivingAccountPurposeSchema>;

export const createReceivingAccountSchema = z
  .object({
    bankName: z.string().trim().min(2).max(100),
    bankCode: z.string().trim().min(2).max(32).optional(),
    bankBin: bankBinSchema.optional(),
    holderName: z.string().trim().min(2).max(191),
    accountNo: accountNoSchema,
    purpose: receivingAccountPurposeSchema.default('OTHER'),
    branch: z.string().trim().max(191).optional(),
    effectiveFrom: z.coerce.date().optional().nullable(),
    effectiveTo: z.coerce.date().optional().nullable(),
    isDefault: z.boolean().default(false),
    isActive: z.boolean().default(true),
    note: z.string().trim().max(500).optional(),
    reason: z.string().trim().min(3, 'Vui lòng nhập lý do thêm tài khoản nhận tiền.').max(500),
  })
  .refine(
    (data) =>
      !data.effectiveFrom ||
      !data.effectiveTo ||
      data.effectiveTo.getTime() > data.effectiveFrom.getTime(),
    {
      path: ['effectiveTo'],
      message: 'Thời điểm hết hiệu lực phải sau thời điểm bắt đầu hiệu lực.',
    },
  );
export type CreateReceivingAccountInput = z.infer<typeof createReceivingAccountSchema>;

export const updateReceivingAccountSchema = z
  .object({
    bankName: z.string().trim().min(2).max(100).optional(),
    bankCode: z.string().trim().min(2).max(32).nullable().optional(),
    bankBin: bankBinSchema.nullable().optional(),
    holderName: z.string().trim().min(2).max(191).optional(),
    accountNo: accountNoSchema.optional(),
    purpose: receivingAccountPurposeSchema.optional(),
    branch: z.string().trim().max(191).nullable().optional(),
    effectiveFrom: z.coerce.date().nullable().optional(),
    effectiveTo: z.coerce.date().nullable().optional(),
    isDefault: z.boolean().optional(),
    isActive: z.boolean().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    reason: z.string().trim().min(3, 'Vui lòng nhập lý do thay đổi tài khoản nhận tiền.').max(500),
  })
  .refine(
    (data) => {
      const { reason: _reason, ...changes } = data;
      return Object.values(changes).some((value) => value !== undefined);
    },
    { message: 'Cần ít nhất một trường thay đổi.' },
  );
export type UpdateReceivingAccountInput = z.infer<typeof updateReceivingAccountSchema>;

export const approveReceivingAccountChangeSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ApproveReceivingAccountChangeInput = z.infer<
  typeof approveReceivingAccountChangeSchema
>;

export const rejectReceivingAccountChangeSchema = z.object({
  reason: z.string().trim().min(3, 'Vui lòng nhập lý do từ chối.').max(500),
});
export type RejectReceivingAccountChangeInput = z.infer<typeof rejectReceivingAccountChangeSchema>;

export const listPublicReceivingAccountsSchema = z.object({
  purpose: receivingAccountPurposeSchema.optional(),
});
export type ListPublicReceivingAccountsInput = z.infer<typeof listPublicReceivingAccountsSchema>;

export const listAdminReceivingAccountsSchema = z.object({
  purpose: receivingAccountPurposeSchema.optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ListAdminReceivingAccountsInput = z.infer<typeof listAdminReceivingAccountsSchema>;

export const listReceivingAccountChangesSchema = z.object({
  status: z.enum(['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
  receivingAccountId: z.string().cuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListReceivingAccountChangesInput = z.infer<typeof listReceivingAccountChangesSchema>;
