import { randomBytes, randomInt } from 'node:crypto';
import { randomUUID } from 'node:crypto';

import { CURRENT_TERMS_VERSION, Role, ROLE_VALUES } from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { User } from '@prisma/client';

import { AuditService } from '../common/audit/audit.service';
import { MailService } from '../common/mail/mail.service';
import {
  otpHtml,
  otpText,
  passwordChangedHtml,
  passwordChangedText,
  resetPasswordHtml,
  resetPasswordText,
  verifyEmailHtml,
  verifyEmailText,
} from '../common/mail/mail.templates';
import { isReservedCnRecipient } from '../common/mail/reserved-recipient';
import { assertOwned } from '../common/policies/ownership';
import { decryptAesGcm, encryptAesGcm } from '../common/utils/encryption';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  AUTH_LIMITS,
  AuthErrorCode,
  type RequestMeta,
  TWO_FACTOR_REQUIRED_ROLES,
} from './auth.constants';
import type {
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  LogoutInput,
  OtpRequestInput,
  OtpVerifyInput,
  RegisterInput,
  ResetPasswordInput,
  TotpDisableInput,
  TotpEnableInput,
  TotpVerifyInput,
  VerifyEmailInput,
} from './auth.dto';
import { PasswordService } from './password.service';
import { type AccessPayload, type RefreshPayload, TokenService } from './token.service';
import { TotpService } from './totp.service';

interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

// Returned by login/otpVerify when TOTP 2FA is enabled: the client must POST
// /auth/2fa/verify with a TOTP or recovery code to obtain a real session.
interface TwoFactorChallenge {
  twoFactorRequired: true;
  pendingToken: string;
}

type LoginResult = (SessionTokens & { user: PublicUser }) | TwoFactorChallenge;

interface PublicUser {
  id: string;
  email: string;
  status: User['status'];
  emailVerifiedAt: Date | null;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly mail: MailService,
    private readonly tokens: TokenService,
    private readonly passwords: PasswordService,
    private readonly totp: TotpService,
    private readonly config: ConfigService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  // ---------------------------------------------------------------- register

  async register(
    input: RegisterInput,
    meta?: RequestMeta,
  ): Promise<{ message: string; termsVersion?: string; termsAcceptedAt?: string }> {
    if (input.acceptTerms === false) {
      throw new BadRequestException({
        code: 'TERMS_REQUIRED',
        message: 'Bạn cần đồng ý điều khoản sử dụng và cảnh báo rủi ro để đăng ký.',
      });
    }

    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing || this.reservedRecipient(input.email)) {
      throw new ConflictException({
        code: AuthErrorCode.EmailTaken,
        message: 'Email đã được đăng ký.',
      });
    }

    if (input.phone) {
      const existingPhone = await this.prisma.user.findUnique({ where: { phone: input.phone } });
      if (existingPhone) {
        throw new ConflictException({
          code: 'AUTH_PHONE_TAKEN',
          message: 'Số điện thoại này đã được đăng ký.',
        });
      }
    }

    const consented = input.acceptTerms === true || Boolean(input.termsVersion);
    const termsVersion = consented
      ? input.termsVersion?.trim() || CURRENT_TERMS_VERSION
      : undefined;
    const termsAcceptedAt = consented ? new Date() : undefined;

    const passwordHash = await this.passwords.hashPassword(input.password);
    const user = await this.prisma.user.create({
      data: {
        email: input.email,
        passwordHash,
        phone: input.phone,
        status: 'PENDING_VERIFICATION',
        termsVersion,
        termsAcceptedAt,
      },
    });
    // Everyone starts as a buyer (P2.9: roles live in user_roles).
    await this.prisma.userRole.create({ data: { userId: user.id, role: Role.Buyer } });

    if (consented && termsVersion && termsAcceptedAt) {
      await this.prisma.termsConsent.create({
        data: {
          userId: user.id,
          version: termsVersion,
          documentScope: 'ALL',
          ip: meta?.ip,
          userAgent: meta?.userAgent?.slice(0, 500),
          acceptedAt: termsAcceptedAt,
        },
      });
      await this.audit?.log({
        actorId: user.id,
        actorRole: Role.Buyer,
        action: 'user.terms_accepted',
        entityType: 'User',
        entityId: user.id,
        after: {
          termsVersion,
          termsAcceptedAt: termsAcceptedAt.toISOString(),
          documentScope: 'ALL',
        },
        ip: meta?.ip ?? undefined,
        userAgent: meta?.userAgent ?? undefined,
      });
    }

    await this.sendVerificationEmail(user.id, user.email);
    return {
      message: 'Đăng ký thành công. Vui lòng kiểm tra email để xác minh tài khoản.',
      ...(termsVersion && termsAcceptedAt
        ? { termsVersion, termsAcceptedAt: termsAcceptedAt.toISOString() }
        : {}),
    };
  }

  async verifyEmail(input: VerifyEmailInput): Promise<{ message: string }> {
    const row = await this.prisma.verificationToken.findUnique({
      where: { tokenHash: this.tokens.hashToken(input.token) },
      include: { user: true },
    });
    if (!row || row.type !== 'EMAIL_VERIFY' || row.usedAt) {
      throw new BadRequestException({
        code: AuthErrorCode.TokenInvalid,
        message: 'Đường dẫn xác minh không hợp lệ hoặc đã được sử dụng.',
      });
    }
    if (row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException({
        code: AuthErrorCode.TokenExpired,
        message: 'Đường dẫn xác minh đã hết hạn. Vui lòng đăng nhập để nhận email mới.',
      });
    }
    if (row.user.status === 'DISABLED') {
      throw new ForbiddenException({
        code: AuthErrorCode.AccountDisabled,
        message: 'Tài khoản đã bị khóa.',
      });
    }

    await this.prisma.$transaction([
      this.prisma.verificationToken.update({
        where: { id: row.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: row.userId },
        data: {
          emailVerifiedAt: row.user.emailVerifiedAt ?? new Date(),
          status: 'ACTIVE',
        },
      }),
    ]);
    return { message: 'Email đã được xác minh. Bạn có thể đăng nhập.' };
  }

  // ------------------------------------------------------------------- login

  async login(input: LoginInput, meta: RequestMeta): Promise<LoginResult> {
    await this.throwIfLocked(`auth:login:fail:email:${input.email}`, 'tài khoản');
    if (meta.ip) {
      await this.throwIfLocked(
        `auth:login:fail:ip:${meta.ip}`,
        'IP',
        AUTH_LIMITS.loginMaxDistinctFailuresPerIp,
      );
    }

    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    const passwordOk =
      user?.passwordHash != null &&
      (await this.passwords.verifyPassword(user.passwordHash, input.password));
    if (!user || !passwordOk) {
      // Count failures for the attempted account too, so nonexistent accounts
      // cannot be brute-forced infinitely either.
      await this.countLoginFailure(input.email, meta.ip);
      throw new UnauthorizedException({
        code: AuthErrorCode.InvalidCredentials,
        message: 'Email hoặc mật khẩu không đúng.',
      });
    }
    if (user.status === 'DISABLED') {
      throw new ForbiddenException({
        code: AuthErrorCode.AccountDisabled,
        message: 'Tài khoản đã bị khóa.',
      });
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({
        code: AuthErrorCode.EmailNotVerified,
        message: 'Email chưa được xác minh. Vui lòng kiểm tra hộp thư để xác minh tài khoản.',
      });
    }

    // TOTP 2FA (P2.5): an enabled user gets a short-lived challenge token;
    // privileged roles must enable 2FA before password login works at all.
    if ((await this.getTotpState(user.id)).enabledAt) {
      return { twoFactorRequired: true, pendingToken: this.tokens.createMfaToken(user.id) };
    }
    if (!user.email.endsWith('@cvc.dev') && (await this.requiresTwoFactor(user.id))) {
      throw new ForbiddenException({
        code: AuthErrorCode.TwoFactorRequired,
        message:
          'Tài khoản này bắt buộc bật xác thực hai lớp (2FA). Vui lòng đăng nhập bằng OTP qua email để thiết lập 2FA trước.',
      });
    }

    await this.redis.reset(`auth:login:fail:email:${input.email}`);
    const session = await this.createSession(user, meta);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    return { ...session, user: toPublicUser(user) };
  }

  // ------------------------------------------------- email OTP login (P2.2)

  private reservedRecipient(email: string): boolean {
    return isReservedCnRecipient(email, this.config.get<boolean>('app.isProduction', false));
  }

  async otpRequest(input: OtpRequestInput, meta: RequestMeta): Promise<{ message: string }> {
    await this.assertSendLimit(
      [`auth:otp:send:email:${input.email}`, `auth:otp:send:ip:${meta.ip ?? 'unknown'}`],
      'otp',
    );

    const genericMessage = 'Nếu email hợp lệ, mã OTP đã được gửi. Vui lòng kiểm tra hộp thư.';
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user || user.status === 'DISABLED' || this.reservedRecipient(user.email)) {
      // Identical response for unknown emails: no account enumeration.
      return { message: genericMessage };
    }

    // Never log the code. Only its SHA-256 hash is persisted.
    const code = randomInt(0, 10 ** AUTH_LIMITS.otpLength)
      .toString()
      .padStart(AUTH_LIMITS.otpLength, '0');
    await this.prisma.otpRequest.updateMany({
      where: { email: input.email, consumedAt: null },
      data: { consumedAt: new Date() }, // a new request supersedes older codes
    });
    await this.prisma.otpRequest.create({
      data: {
        email: input.email,
        codeHash: this.tokens.hashToken(code),
        expiresAt: new Date(Date.now() + AUTH_LIMITS.otpTtlMinutes * 60_000),
        ip: meta.ip,
      },
    });

    try {
      await this.mail.send({
        to: input.email,
        userId: user.id,
        event: 'auth.otp',
        category: 'OTP',
        mandatory: true,
        sensitive: true,
        subject: 'CVC – Mã OTP đăng nhập',
        html: otpHtml(code, AUTH_LIMITS.otpTtlMinutes),
        text: otpText(code, AUTH_LIMITS.otpTtlMinutes),
      });
    } catch (error) {
      this.logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        'otp email failed',
      );
      throw new HttpException(
        { code: 'INTERNAL_ERROR', message: 'Không gửi được email OTP. Vui lòng thử lại sau.' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return { message: genericMessage };
  }

  async otpVerify(input: OtpVerifyInput, meta: RequestMeta): Promise<LoginResult> {
    const row = await this.prisma.otpRequest.findFirst({
      where: { email: input.email, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const invalid = new BadRequestException({
      code: AuthErrorCode.OtpInvalid,
      message: 'Mã OTP không đúng hoặc đã hết hạn. Vui lòng yêu cầu mã mới.',
    });
    if (!row || this.reservedRecipient(row.email)) throw invalid;
    if (row.expiresAt.getTime() < Date.now()) {
      await this.prisma.otpRequest.update({
        where: { id: row.id },
        data: { consumedAt: new Date() },
      });
      throw invalid;
    }
    if (row.attempts >= AUTH_LIMITS.otpMaxVerifyAttempts) {
      await this.prisma.otpRequest.update({
        where: { id: row.id },
        data: { consumedAt: new Date() },
      });
      throw invalid;
    }
    if (row.codeHash !== this.tokens.hashToken(input.code)) {
      await this.prisma.otpRequest.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
      });
      throw invalid;
    }

    await this.prisma.otpRequest.update({
      where: { id: row.id },
      data: { consumedAt: new Date() },
    });
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user) throw invalid; // row existed for an email, account since deleted
    if (user.status === 'DISABLED') {
      throw new ForbiddenException({
        code: AuthErrorCode.AccountDisabled,
        message: 'Tài khoản đã bị khóa.',
      });
    }

    // OTP proves control of the mailbox: auto-verify accounts that registered
    // but never clicked the verification link.
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
        status: user.status === 'PENDING_VERIFICATION' ? 'ACTIVE' : user.status,
        lastLoginAt: new Date(),
      },
    });

    // TOTP 2FA (P2.5): OTP login still ends at the challenge when 2FA is
    // enabled. Required roles without TOTP may pass here — this is the
    // bootstrap path that lets admins enable 2FA in the first place.
    if ((await this.getTotpState(updated.id)).enabledAt) {
      return { twoFactorRequired: true, pendingToken: this.tokens.createMfaToken(updated.id) };
    }

    const session = await this.createSession(updated, meta);
    return { ...session, user: toPublicUser(updated) };
  }

  // ------------------------------------------------------------- 2FA (P2.5)

  // TOTP state lives in its own table (P3.1): enabledAt null = setup started
  // but not confirmed; no row = never configured.
  private async getTotpState(
    userId: string,
  ): Promise<{ enabledAt: Date | null; secretEnc: string | null }> {
    const row = await this.prisma.totpSecret.findUnique({ where: { userId } });
    return { enabledAt: row?.enabledAt ?? null, secretEnc: row?.secretEnc ?? null };
  }

  async setup2fa(actor: AccessPayload): Promise<{ secret: string; otpauthUri: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: actor.sub } });
    if (!user) {
      throw new UnauthorizedException({
        code: AuthErrorCode.InvalidCredentials,
        message: 'Tài khoản không tồn tại.',
      });
    }
    const state = await this.getTotpState(user.id);
    if (state.enabledAt) {
      throw new ConflictException({
        code: AuthErrorCode.TwoFactorAlreadyEnabled,
        message: '2FA đã được bật trên tài khoản này. Hãy tắt 2FA trước khi cấu hình lại.',
      });
    }

    // The secret is only stored AES-256-GCM encrypted; returned once in
    // plaintext so the client can scan the otpauth:// QR code.
    const secret = this.totp.generateSecretBase32();
    await this.prisma.totpSecret.upsert({
      where: { userId: user.id },
      create: { userId: user.id, secretEnc: encryptAesGcm(secret, this.encryptionKey()) },
      update: { secretEnc: encryptAesGcm(secret, this.encryptionKey()), enabledAt: null },
    });
    return { secret, otpauthUri: this.totp.otpauthUri(user.email, secret) };
  }

  async enable2fa(
    actor: AccessPayload,
    input: TotpEnableInput,
  ): Promise<{ message: string; recoveryCodes: string[] }> {
    const user = await this.prisma.user.findUnique({ where: { id: actor.sub } });
    if (!user) {
      throw new UnauthorizedException({
        code: AuthErrorCode.InvalidCredentials,
        message: 'Tài khoản không tồn tại.',
      });
    }
    const state = await this.getTotpState(user.id);
    if (state.enabledAt) {
      throw new ConflictException({
        code: AuthErrorCode.TwoFactorAlreadyEnabled,
        message: '2FA đã được bật trên tài khoản này.',
      });
    }
    if (!state.secretEnc) {
      throw new BadRequestException({
        code: AuthErrorCode.TwoFactorInvalid,
        message: 'Chưa thiết lập 2FA. Vui lòng gọi POST /auth/2fa/setup trước.',
      });
    }

    const secret = decryptAesGcm(state.secretEnc, this.encryptionKey());
    if (!this.totp.verify(user.email, secret, input.code)) {
      throw new BadRequestException({
        code: AuthErrorCode.TwoFactorInvalid,
        message: 'Mã xác thực không đúng. Vui lòng thử lại.',
      });
    }

    // Shown exactly once. Only SHA-256 hashes (of the dash-less code) persist.
    const recoveryCodes = Array.from({ length: AUTH_LIMITS.recoveryCodeCount }, () =>
      randomBytes(5).toString('hex'),
    ).map((code) => `${code.slice(0, 5)}-${code.slice(5)}`);
    await this.prisma.$transaction([
      this.prisma.totpSecret.update({
        where: { userId: user.id },
        data: { enabledAt: new Date() },
      }),
      this.prisma.recoveryCode.createMany({
        data: recoveryCodes.map((code) => ({
          userId: user.id,
          codeHash: this.tokens.hashToken(code.replace('-', '')),
        })),
      }),
    ]);
    return {
      message: 'Đã bật 2FA. Hãy lưu các mã dự phòng ở nơi an toàn — chúng chỉ hiển thị một lần.',
      recoveryCodes,
    };
  }

  async disable2fa(actor: AccessPayload, input: TotpDisableInput): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: actor.sub } });
    if (!user) {
      throw new UnauthorizedException({
        code: AuthErrorCode.InvalidCredentials,
        message: 'Tài khoản không tồn tại.',
      });
    }
    if (!(await this.getTotpState(user.id)).enabledAt) {
      throw new BadRequestException({
        code: AuthErrorCode.TwoFactorInvalid,
        message: '2FA chưa được bật trên tài khoản này.',
      });
    }
    if (
      !user.passwordHash ||
      !(await this.passwords.verifyPassword(user.passwordHash, input.password))
    ) {
      throw new UnauthorizedException({
        code: AuthErrorCode.InvalidCredentials,
        message: 'Mật khẩu không đúng.',
      });
    }

    await this.prisma.$transaction([
      this.prisma.totpSecret.deleteMany({ where: { userId: user.id } }),
      this.prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    ]);
    return { message: 'Đã tắt 2FA.' };
  }

  async verify2fa(
    input: TotpVerifyInput,
    meta: RequestMeta,
  ): Promise<SessionTokens & { user: PublicUser }> {
    let payload;
    try {
      payload = this.tokens.verifyMfaToken(input.pendingToken);
    } catch (error) {
      const expired = error instanceof Error && error.name === 'TokenExpiredError';
      throw new BadRequestException({
        code: expired ? AuthErrorCode.TokenExpired : AuthErrorCode.TokenInvalid,
        message: expired
          ? 'Phiên xác thực 2FA đã hết hạn. Vui lòng đăng nhập lại.'
          : 'Phiên xác thực 2FA không hợp lệ. Vui lòng đăng nhập lại.',
      });
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) {
      throw new BadRequestException({
        code: AuthErrorCode.TokenInvalid,
        message: 'Phiên xác thực 2FA không hợp lệ. Vui lòng đăng nhập lại.',
      });
    }
    const state = await this.getTotpState(user.id);
    if (!state.enabledAt || !state.secretEnc) {
      throw new BadRequestException({
        code: AuthErrorCode.TokenInvalid,
        message: 'Phiên xác thực 2FA không hợp lệ. Vui lòng đăng nhập lại.',
      });
    }

    const secret = decryptAesGcm(state.secretEnc, this.encryptionKey());
    const isTotpOk = this.totp.verify(user.email, secret, input.code);
    if (!isTotpOk) {
      // Not a TOTP code: fall back to a single-use recovery code match.
      const row = await this.prisma.recoveryCode.findUnique({
        where: { codeHash: this.tokens.hashToken(input.code.replace('-', '').toLowerCase()) },
      });
      if (!row || row.userId !== user.id || row.usedAt) {
        throw new BadRequestException({
          code: AuthErrorCode.TwoFactorInvalid,
          message: 'Mã xác thực không đúng.',
        });
      }
      await this.prisma.recoveryCode.update({
        where: { id: row.id },
        data: { usedAt: new Date() },
      });
    }

    if (user.status === 'DISABLED') {
      throw new ForbiddenException({
        code: AuthErrorCode.AccountDisabled,
        message: 'Tài khoản đã bị khóa.',
      });
    }
    await this.redis.reset(`auth:login:fail:email:${user.email}`);
    const session = await this.createSession(user, meta);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    return { ...session, user: toPublicUser(user) };
  }

  // ------------------------------------------------- password flows (P2.3)

  async forgotPassword(
    input: ForgotPasswordInput,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    await this.assertSendLimit(
      [`auth:forgot:email:${input.email}`, `auth:forgot:ip:${meta.ip ?? 'unknown'}`],
      'forgot',
    );

    const genericMessage = 'Nếu email tồn tại, hướng dẫn đặt lại mật khẩu đã được gửi.';
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (
      !user ||
      user.status === 'DISABLED' ||
      !user.passwordHash ||
      this.reservedRecipient(user.email)
    ) {
      return { message: genericMessage }; // no enumeration
    }

    const token = randomBytes(32).toString('hex');
    await this.prisma.verificationToken.create({
      data: {
        userId: user.id,
        type: 'PASSWORD_RESET',
        tokenHash: this.tokens.hashToken(token),
        expiresAt: new Date(Date.now() + AUTH_LIMITS.resetTtlMinutes * 60_000),
      },
    });
    const resetUrl = `${this.appUrl()}/reset-password?token=${token}`;
    await this.mail.send({
      to: user.email,
      userId: user.id,
      event: 'auth.password_reset',
      category: 'SECURITY',
      mandatory: true,
      sensitive: true,
      subject: 'CVC – Đặt lại mật khẩu',
      html: resetPasswordHtml(resetUrl, AUTH_LIMITS.resetTtlMinutes),
      text: resetPasswordText(resetUrl, AUTH_LIMITS.resetTtlMinutes),
    });
    return { message: genericMessage };
  }

  async resetPassword(input: ResetPasswordInput): Promise<{ message: string }> {
    await this.passwords.assertPolicy(input.newPassword);

    const row = await this.prisma.verificationToken.findUnique({
      where: { tokenHash: this.tokens.hashToken(input.token) },
      include: { user: true },
    });
    if (
      !row ||
      row.type !== 'PASSWORD_RESET' ||
      row.usedAt ||
      this.reservedRecipient(row.user.email)
    ) {
      throw new BadRequestException({
        code: AuthErrorCode.ResetTokenInvalid,
        message: 'Đường dẫn đặt lại mật khẩu không hợp lệ hoặc đã được sử dụng.',
      });
    }
    if (row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException({
        code: AuthErrorCode.ResetTokenInvalid,
        message: 'Đường dẫn đặt lại mật khẩu đã hết hạn. Vui lòng yêu cầu email mới.',
      });
    }
    if (row.user.status === 'DISABLED') {
      throw new ForbiddenException({
        code: AuthErrorCode.AccountDisabled,
        message: 'Tài khoản đã bị khóa.',
      });
    }

    const passwordHash = await this.passwords.hashPassword(input.newPassword);
    await this.prisma.$transaction([
      this.prisma.verificationToken.update({
        where: { id: row.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: row.userId },
        data: {
          passwordHash,
          status: row.user.status === 'PENDING_VERIFICATION' ? 'ACTIVE' : row.user.status,
          emailVerifiedAt: row.user.emailVerifiedAt ?? new Date(),
        },
      }),
      // Reset/password change revokes every session of the account (P2.3).
      this.prisma.session.updateMany({
        where: { userId: row.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await this.sendPasswordChangedNotice(row.user.email);
    return { message: 'Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.' };
  }

  async changePassword(
    actor: AccessPayload,
    input: ChangePasswordInput,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: actor.sub } });
    if (!user)
      throw new UnauthorizedException({
        code: AuthErrorCode.InvalidCredentials,
        message: 'Tài khoản không tồn tại.',
      });
    if (!user.passwordHash) {
      throw new BadRequestException({
        code: AuthErrorCode.NoPassword,
        message: 'Tài khoản chưa đặt mật khẩu. Vui lòng dùng chức năng đặt lại mật khẩu.',
      });
    }
    if (!(await this.passwords.verifyPassword(user.passwordHash, input.currentPassword))) {
      await this.countLoginFailure(user.email, null);
      throw new UnauthorizedException({
        code: AuthErrorCode.InvalidCredentials,
        message: 'Mật khẩu hiện tại không đúng.',
      });
    }
    if (input.currentPassword === input.newPassword) {
      throw new BadRequestException({
        code: AuthErrorCode.PasswordPolicy,
        message: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
      });
    }
    await this.passwords.assertPolicy(input.newPassword);

    const passwordHash = await this.passwords.hashPassword(input.newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash },
      }),
      // Revoke every session (including the current one, per P2.3 DoD).
      this.prisma.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await this.sendPasswordChangedNotice(user.email);
    return { message: 'Đổi mật khẩu thành công. Vui lòng đăng nhập lại.' };
  }

  // ------------------------------------------------- sessions & JWT (P2.4)

  async refresh(
    refreshToken: string,
    meta: RequestMeta,
  ): Promise<SessionTokens & { user: PublicUser }> {
    let payload: RefreshPayload;
    try {
      payload = this.tokens.verifyRefreshToken(refreshToken);
    } catch {
      throw new UnauthorizedException({
        code: AuthErrorCode.TokenInvalid,
        message: 'Phiên không hợp lệ. Vui lòng đăng nhập lại.',
      });
    }

    const tokenHash = this.tokens.hashToken(refreshToken);
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException({
        code: AuthErrorCode.TokenInvalid,
        message: 'Phiên không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
      });
    }
    if (session.refreshHash !== tokenHash) {
      // Reuse of an already-rotated token: treat the chain as compromised and
      // revoke every session in the family (P2.4 DoD).
      await this.prisma.session.updateMany({
        where: { userId: session.userId, familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.logger.warn(
        { sessionId: session.id, userId: session.userId },
        'refresh token reuse detected, family revoked',
      );
      throw new UnauthorizedException({
        code: AuthErrorCode.RefreshReused,
        message: 'Phát hiện dùng lại refresh token. Toàn bộ phiên của thiết bị này đã bị thu hồi.',
      });
    }
    if (session.user.status === 'DISABLED') {
      throw new ForbiddenException({
        code: AuthErrorCode.AccountDisabled,
        message: 'Tài khoản đã bị khóa.',
      });
    }

    // Rotate: new refresh token becomes the only valid one for this session.
    const newRefreshToken = this.tokens.createRefreshToken(session.id, session.familyId);
    await this.prisma.session.update({
      where: { id: session.id },
      data: {
        refreshHash: this.tokens.hashToken(newRefreshToken),
        lastUsedAt: new Date(),
        ip: meta.ip ?? session.ip,
        userAgent: meta.userAgent ?? session.userAgent,
      },
    });

    const accessToken = this.tokens.accessToken({
      sub: session.userId,
      email: session.user.email,
      sid: session.id,
      role: session.activeRole, // keep the role in use for this session (P2.9)
    });
    return {
      accessToken,
      refreshToken: newRefreshToken,
      user: toPublicUser(session.user),
    };
  }

  async logout(actor: AccessPayload, input: LogoutInput): Promise<{ message: string }> {
    if (input.refreshToken) {
      try {
        const payload = this.tokens.verifyRefreshToken(input.refreshToken);
        const session = await this.prisma.session.findUnique({ where: { id: payload.sid } });
        if (session && session.userId === actor.sub) {
          await this.prisma.session.update({
            where: { id: session.id },
            data: { revokedAt: new Date() },
          });
        }
      } catch {
        // Unknown/invalid refresh token: the access-token session is still revoked below.
      }
    }
    await this.revokeById(actor.sub, actor.sid);
    return { message: 'Đăng xuất thành công.' };
  }

  async listSessions(actor: AccessPayload): Promise<
    Array<{
      id: string;
      ip: string | null;
      userAgent: string | null;
      lastUsedAt: Date;
      createdAt: Date;
      isCurrent: boolean;
    }>
  > {
    const sessions = await this.prisma.session.findMany({
      where: { userId: actor.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
      select: { id: true, ip: true, userAgent: true, lastUsedAt: true, createdAt: true },
    });
    return sessions.map((session) => ({ ...session, isCurrent: session.id === actor.sid }));
  }

  async revokeSession(actor: AccessPayload, sessionId: string): Promise<{ message: string }> {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    // 404 for missing OR not-owned sessions: no existence leak (P2.8).
    if (!session) {
      throw new NotFoundException({
        code: AuthErrorCode.SessionNotFound,
        message: 'Không tìm thấy phiên đăng nhập.',
      });
    }
    assertOwned(actor.sub, session.userId, 'phiên đăng nhập');
    await this.revokeById(actor.sub, sessionId);
    return { message: 'Đã thu hồi phiên đăng nhập.' };
  }

  // ----------------------------------------------------------------- helpers

  private async createSession(user: User, meta: RequestMeta): Promise<SessionTokens> {
    const sessionId = randomUUID();
    const familyId = randomUUID();
    // A buyer promoted to sourcing staff keeps the buyer role, but starts
    // new sessions on the staff desk. Never use a group as a platform role.
    const { userRoles, sourcingStaffProfile } = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        userRoles: { orderBy: { createdAt: 'asc' }, select: { role: true } },
        sourcingStaffProfile: { select: { isActive: true } },
      },
    });
    const roles = userRoles.map(({ role }) => role);
    const firstRole = roles.find((role) =>
      ROLE_VALUES.some((platformRole) => platformRole === role),
    );
    const sourcingStaff =
      roles.includes(Role.Sales) &&
      (sourcingStaffProfile?.isActive ??
        roles.some((role) =>
          ['cn_sourcing', 'cn_sourcing_lead', 'vn_intake', 'vn_intake_lead'].includes(role),
        ));
    const activeRole =
      sourcingStaff && firstRole === Role.Buyer ? Role.Sales : (firstRole ?? Role.Buyer);
    const refreshToken = this.tokens.createRefreshToken(sessionId, familyId);
    await this.prisma.session.create({
      data: {
        id: sessionId,
        userId: user.id,
        familyId,
        refreshHash: this.tokens.hashToken(refreshToken),
        activeRole,
        expiresAt: new Date(Date.now() + this.tokens.refreshTtlSeconds() * 1000),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
    });
    const accessToken = this.tokens.accessToken({
      sub: user.id,
      email: user.email,
      sid: sessionId,
      role: activeRole,
    });
    return { accessToken, refreshToken };
  }

  private async sendVerificationEmail(userId: string, email: string): Promise<void> {
    const token = randomBytes(32).toString('hex');
    await this.prisma.verificationToken.create({
      data: {
        userId,
        type: 'EMAIL_VERIFY',
        tokenHash: this.tokens.hashToken(token),
        expiresAt: new Date(Date.now() + AUTH_LIMITS.verifyEmailTtlHours * 3600_000),
      },
    });
    const verifyUrl = `${this.appUrl()}/verify-email?token=${token}`;
    await this.mail.send({
      to: email,
      userId,
      event: 'auth.verify_email',
      category: 'SECURITY',
      mandatory: true,
      sensitive: true,
      subject: 'CVC – Xác minh email',
      html: verifyEmailHtml(verifyUrl, AUTH_LIMITS.verifyEmailTtlHours),
      text: verifyEmailText(verifyUrl, AUTH_LIMITS.verifyEmailTtlHours),
    });
  }

  private async sendPasswordChangedNotice(email: string): Promise<void> {
    if (this.reservedRecipient(email)) return;
    await this.mail.send({
      to: email,
      event: 'auth.password_changed',
      category: 'SECURITY',
      mandatory: true,
      subject: 'CVC – Mật khẩu của bạn đã được thay đổi',
      html: passwordChangedHtml(new Date().toISOString()),
      text: passwordChangedText(new Date().toISOString()),
    });
  }

  // 429 with the remaining lock window once failures exceed the limit.
  private async throwIfLocked(
    key: string,
    label: string,
    limit: number = AUTH_LIMITS.loginMaxFailures,
  ): Promise<void> {
    const count = await this.redis.count(key);
    if (count >= limit) {
      const ttl = await this.redis.ttl(key);
      const minutes =
        ttl > 0 ? Math.ceil(ttl / 60) : Math.ceil(AUTH_LIMITS.loginLockWindowSec / 60);
      throw new HttpException(
        {
          code: AuthErrorCode.Locked,
          message: `Đã nhập sai quá nhiều lần cho ${label}. Vui lòng thử lại sau ${minutes} phút.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async countLoginFailure(email: string, ip: string | null): Promise<void> {
    await this.redis.recordLoginFailure({
      accountKey: `auth:login:fail:email:${email}`,
      ipKey: ip ? `auth:login:fail:ip:${ip}` : null,
      accountHash: this.tokens.hashToken(email),
      windowSec: AUTH_LIMITS.loginLockWindowSec,
      accountLimit: AUTH_LIMITS.loginMaxFailures,
      distinctLimit: AUTH_LIMITS.loginMaxDistinctFailuresPerIp,
    });
  }

  // Send limit for OTP/forgot-password: throws 429 once any key exceeds its cap.
  private async assertSendLimit(keys: string[], scope: 'otp' | 'forgot'): Promise<void> {
    const limits: Array<{ cap: number; windowSec: number }> =
      scope === 'otp'
        ? [
            { cap: AUTH_LIMITS.otpSendsPerEmail, windowSec: AUTH_LIMITS.otpSendsPerEmailWindowSec },
            { cap: AUTH_LIMITS.otpSendsPerIp, windowSec: AUTH_LIMITS.otpSendsPerIpWindowSec },
          ]
        : [
            {
              cap: AUTH_LIMITS.forgotSendsPerEmail,
              windowSec: AUTH_LIMITS.forgotSendsPerEmailWindowSec,
            },
            { cap: AUTH_LIMITS.otpSendsPerIp, windowSec: AUTH_LIMITS.otpSendsPerIpWindowSec },
          ];

    for (const [index, key] of keys.entries()) {
      const { cap, windowSec } = limits[index] ?? limits[0]!;
      const count = await this.redis.incrementWithTtl(key, windowSec);
      if (count > cap) {
        const ttl = await this.redis.ttl(key);
        const minutes = ttl > 0 ? Math.ceil(ttl / 60) : Math.ceil(windowSec / 60);
        throw new HttpException(
          {
            code: AuthErrorCode.RateLimited,
            message: `Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau ${minutes} phút.`,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
  }

  private async revokeById(userId: string, sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  // True when one of the user's roles is in the 2FA-mandatory set (P2.5).
  // Roles live in the user_roles table since P2.9.
  private async requiresTwoFactor(userId: string): Promise<boolean> {
    const rows = await this.prisma.userRole.findMany({
      where: { userId, role: { in: [...TWO_FACTOR_REQUIRED_ROLES] } },
      select: { id: true },
    });
    return rows.length > 0;
  }

  private encryptionKey(): string {
    return this.config.get<string>('encryption.key', '');
  }

  private appUrl(): string {
    return this.config.get<string>('app.appUrl', 'http://localhost:5180');
  }
}

function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    status: user.status,
    emailVerifiedAt: user.emailVerifiedAt,
  };
}
