import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';

import { AUTH_LIMITS } from './auth.constants';

// Validation at the boundary (Zod) + Swagger DTO classes for the same shapes.
export const emailSchema = z.string().trim().toLowerCase().email().max(191);
export const passwordSchema = z
  .string()
  .min(8, 'Mật khẩu tối thiểu 8 ký tự.')
  .max(64, 'Mật khẩu tối đa 64 ký tự.');

export function normalizePhoneNumber(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s.()-]/g, '');
  if (!cleaned) return null;
  const vnDomestic = /^0([1-9][0-9]{7,9})$/.exec(cleaned);
  if (vnDomestic) return `+84${vnDomestic[1]}`;
  const vnNoPlus = /^84([1-9][0-9]{7,9})$/.exec(cleaned);
  if (vnNoPlus) return `+84${vnNoPlus[1]}`;
  if (/^\+[1-9][0-9]{7,14}$/.test(cleaned)) return cleaned;
  return null;
}

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  phone: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || normalizePhoneNumber(v) !== null, {
      message: 'Số điện thoại không hợp lệ (ví dụ: 0987165399 hoặc +84901234567).',
    })
    .transform((v) => (v ? (normalizePhoneNumber(v) ?? undefined) : undefined)),
  acceptTerms: z.boolean().optional(),
  termsVersion: z.string().trim().min(1).max(32).optional(),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Vui lòng nhập mật khẩu.').max(64),
});

export const verifyEmailSchema = z.object({
  token: z.string().min(32).max(128),
});

export const otpRequestSchema = z.object({
  email: emailSchema,
});

export const otpVerifySchema = z.object({
  email: emailSchema,
  code: z.string().regex(new RegExp(`^[0-9]{${AUTH_LIMITS.otpLength}}$`), 'Mã OTP gồm 6 chữ số.'),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().min(32).max(128),
  newPassword: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Vui lòng nhập mật khẩu hiện tại.').max(64),
  newPassword: passwordSchema,
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(20).max(4096),
});

export const logoutSchema = z.object({
  refreshToken: z.string().min(20).max(4096).optional(),
});

export const totpEnableSchema = z.object({
  code: z.string().regex(/^[0-9]{6}$/, 'Mã gồm 6 chữ số.'),
});

export const totpDisableSchema = z.object({
  password: z.string().min(1).max(64),
});

export const totpVerifySchema = z.object({
  pendingToken: z.string().min(20).max(4096),
  code: z.string().min(4).max(32), // 6-digit TOTP or a recovery code (has dash)
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type OtpRequestInput = z.infer<typeof otpRequestSchema>;
export type OtpVerifyInput = z.infer<typeof otpVerifySchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;
export type LogoutInput = z.infer<typeof logoutSchema>;
export type TotpEnableInput = z.infer<typeof totpEnableSchema>;
export type TotpDisableInput = z.infer<typeof totpDisableSchema>;
export type TotpVerifyInput = z.infer<typeof totpVerifySchema>;

export class RegisterDto {
  static schema = registerSchema;
  @ApiProperty({ example: 'user@example.com' }) email!: string;
  @ApiProperty({ example: 'my-strong-pass' }) password!: string;
  @ApiProperty({ required: false, example: '0987165399' }) phone?: string;
  @ApiProperty({ required: false, example: true }) acceptTerms?: boolean;
  @ApiProperty({ required: false, example: '2026.12.1' }) termsVersion?: string;
}

export class LoginDto {
  static schema = loginSchema;
  @ApiProperty({ example: 'user@example.com' }) email!: string;
  @ApiProperty() password!: string;
}

export class VerifyEmailDto {
  static schema = verifyEmailSchema;
  @ApiProperty() token!: string;
}

export class OtpRequestDto {
  static schema = otpRequestSchema;
  @ApiProperty({ example: 'user@example.com' }) email!: string;
}

export class OtpVerifyDto {
  static schema = otpVerifySchema;
  @ApiProperty({ example: 'user@example.com' }) email!: string;
  @ApiProperty({ example: '123456' }) code!: string;
}

export class ForgotPasswordDto {
  static schema = forgotPasswordSchema;
  @ApiProperty({ example: 'user@example.com' }) email!: string;
}

export class ResetPasswordDto {
  static schema = resetPasswordSchema;
  @ApiProperty() token!: string;
  @ApiProperty() newPassword!: string;
}

export class ChangePasswordDto {
  static schema = changePasswordSchema;
  @ApiProperty() currentPassword!: string;
  @ApiProperty() newPassword!: string;
}

export class RefreshDto {
  static schema = refreshSchema;
  @ApiProperty() refreshToken!: string;
}

export class LogoutDto {
  static schema = logoutSchema;
  @ApiProperty({ required: false }) refreshToken?: string;
}

export class TotpEnableDto {
  static schema = totpEnableSchema;
  @ApiProperty({ example: '123456' }) code!: string;
}

export class TotpDisableDto {
  static schema = totpDisableSchema;
  @ApiProperty() password!: string;
}

export class TotpVerifyDto {
  static schema = totpVerifySchema;
  @ApiProperty() pendingToken!: string;
  @ApiProperty({ example: '123456' }) code!: string;
}
