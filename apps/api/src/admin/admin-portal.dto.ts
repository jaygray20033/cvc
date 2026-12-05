import { ADMIN_GROUPS, type AdminGroup, type Role, ROLE_VALUES } from '@cvc/shared';
import { z } from 'zod';

export const adminDashboardQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
export type AdminDashboardQueryInput = z.infer<typeof adminDashboardQuerySchema>;

export const adminUsersQuerySchema = z.object({
  role: z.string().trim().max(32).optional(),
  status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'DISABLED']).optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type AdminUsersQueryInput = z.infer<typeof adminUsersQuerySchema>;

export const updateUserStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'DISABLED']),
  reason: z.string().trim().min(3, 'Vui lòng nhập lý do tối thiểu 3 ký tự.').max(500),
});
export type UpdateUserStatusInput = z.infer<typeof updateUserStatusSchema>;

export const updateUserRolesSchema = z.object({
  roles: z
    .array(z.enum(ROLE_VALUES as unknown as [Role, ...Role[]]))
    .min(1, 'Tài khoản cần ít nhất 1 vai trò.'),
  adminGroups: z.array(z.enum(ADMIN_GROUPS as unknown as [AdminGroup, ...AdminGroup[]])).optional(),
  reason: z.string().trim().max(500).optional(),
});
export type UpdateUserRolesInput = z.infer<typeof updateUserRolesSchema>;
