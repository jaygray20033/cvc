import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { z } from 'zod';

import { Button, Card, FormField, Input, Notice, Tabs } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { authApi } from '../api';
import { useAuth } from '../AuthContext';
import { appendReturnTo, resolvePostLoginPath } from '../post-login';

const passwordLoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(64),
});
type PasswordLoginForm = z.infer<typeof passwordLoginSchema>;

const otpSchema = z.object({
  email: z.string().trim().email(),
  code: z.string().regex(/^[0-9]{6}$/),
});
type OtpLoginForm = z.infer<typeof otpSchema>;

const mfaSchema = z.object({
  code: z.string().trim().min(4).max(32),
});
type MfaForm = z.infer<typeof mfaSchema>;

export default function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { establishSession } = useAuth();

  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [pending2faToken, setPending2faToken] = useState<string | null>(null);
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [serverError, setServerError] = useState<ApiClientError | null>(null);

  const pwForm = useForm<PasswordLoginForm>({
    resolver: zodResolver(passwordLoginSchema),
    defaultValues: { email: '', password: '' },
  });

  const otpForm = useForm<OtpLoginForm>({
    resolver: zodResolver(otpSchema),
    defaultValues: { email: '', code: '' },
  });

  const mfaForm = useForm<MfaForm>({
    resolver: zodResolver(mfaSchema),
    defaultValues: { code: '' },
  });

  const finishLogin = async (accessToken: string, refreshToken: string) => {
    const me = await establishSession(accessToken, refreshToken);
    // H1.2 — honour a deep returnTo (e.g. product page or in-progress RFQ);
    // otherwise keep customer roles on the public home page like Alibaba/Taobao.
    navigate(resolvePostLoginPath({ role: me.activeRole, next: searchParams.get('next') }), {
      replace: true,
    });
  };

  const registerHref = appendReturnTo('/register', searchParams.get('next'));

  const onSubmitPassword = pwForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const res = await authApi.login(values);
      if ('twoFactorRequired' in res && res.twoFactorRequired) {
        setPending2faToken(res.pendingToken);
        return;
      }
      await finishLogin(res.accessToken, res.refreshToken);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'LOGIN_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    }
  });

  const handleSendOtp = async () => {
    const email = otpForm.getValues('email').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      otpForm.setError('email', { message: t('common.required') });
      return;
    }
    setServerError(null);
    setSendingOtp(true);
    try {
      await authApi.requestOtp(email);
      setOtpSent(true);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'OTP_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    } finally {
      setSendingOtp(false);
    }
  };

  const onSubmitOtp = otpForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const res = await authApi.verifyOtp(values);
      await finishLogin(res.accessToken, res.refreshToken);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'OTP_VERIFY_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    }
  });

  const onSubmit2fa = mfaForm.handleSubmit(async (values) => {
    if (!pending2faToken) return;
    setServerError(null);
    try {
      const res = await authApi.verify2fa({
        pendingToken: pending2faToken,
        code: values.code,
      });
      await finishLogin(res.accessToken, res.refreshToken);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'TWO_FACTOR_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    }
  });

  const isLockedError =
    serverError?.status === 429 ||
    (serverError?.code && /LOCK|THROTTLE|RATE_LIMIT/i.test(serverError.code));

  if (pending2faToken) {
    return (
      <Card>
        <h1 className="text-xl font-extrabold">{t('auth.twoFactorTitle')}</h1>
        <p className="mt-1 mb-5 text-xs text-muted">{t('auth.twoFactorSubtitle')}</p>

        {serverError ? (
          <Notice variant="danger" className="mb-4">
            {serverError.message}
          </Notice>
        ) : null}

        <form onSubmit={(e) => void onSubmit2fa(e)} className="space-y-4" noValidate>
          <FormField
            label={t('auth.twoFactorCodeLabel')}
            required
            error={mfaForm.formState.errors.code?.message}
          >
            {(props) => (
              <Input
                {...props}
                {...mfaForm.register('code')}
                icon="key"
                autoComplete="one-time-code"
              />
            )}
          </FormField>

          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setPending2faToken(null);
                setServerError(null);
              }}
            >
              {t('common.back')}
            </Button>
            <Button
              type="submit"
              fullWidth
              loading={mfaForm.formState.isSubmitting}
              iconRight="arrow"
            >
              {t('auth.twoFactorVerifyAction')}
            </Button>
          </div>
        </form>
      </Card>
    );
  }

  return (
    <Card>
      <h1 className="text-xl font-extrabold">{t('auth.loginTitle')}</h1>
      <p className="mt-1 mb-5 text-xs text-muted">{t('auth.loginSubtitle')}</p>

      <Tabs
        value={mode}
        onChange={(next) => {
          setMode(next as 'password' | 'otp');
          setServerError(null);
        }}
        ariaLabel={t('auth.loginTitle')}
        items={[
          { key: 'password', label: t('auth.tabPassword') },
          { key: 'otp', label: t('auth.tabOtp') },
        ]}
      />

      {serverError ? (
        <Notice variant="danger" className="mb-4" title={serverError.message}>
          {isLockedError ? <div>{t('auth.lockoutHint')}</div> : null}
          {serverError.requestId ? (
            <div className="mt-1 font-mono text-[11px]">
              {t('common.requestId')}: {serverError.requestId}
            </div>
          ) : null}
        </Notice>
      ) : null}

      {mode === 'password' ? (
        <form onSubmit={(e) => void onSubmitPassword(e)} className="space-y-4" noValidate>
          <FormField
            label={t('auth.emailLabel')}
            required
            error={pwForm.formState.errors.email ? t('common.required') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...pwForm.register('email')}
                type="email"
                autoComplete="email"
                placeholder={t('auth.emailPlaceholder')}
              />
            )}
          </FormField>

          <FormField
            label={t('auth.passwordLabel')}
            required
            error={pwForm.formState.errors.password ? t('common.required') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...pwForm.register('password')}
                type="password"
                passwordToggle
                autoComplete="current-password"
                placeholder={t('auth.passwordPlaceholder')}
              />
            )}
          </FormField>

          <div className="flex justify-end">
            <Link to="/forgot-password" className="text-xs font-semibold text-teal hover:underline">
              {t('auth.forgotLink')}
            </Link>
          </div>

          <Button type="submit" fullWidth loading={pwForm.formState.isSubmitting} iconRight="arrow">
            {t('auth.loginAction')}
          </Button>
        </form>
      ) : (
        <form onSubmit={(e) => void onSubmitOtp(e)} className="space-y-4" noValidate>
          <FormField
            label={t('auth.emailLabel')}
            required
            error={otpForm.formState.errors.email ? t('common.required') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...otpForm.register('email')}
                type="email"
                autoComplete="email"
                placeholder={t('auth.emailPlaceholder')}
              />
            )}
          </FormField>

          <Button
            type="button"
            variant="secondary"
            fullWidth
            loading={sendingOtp}
            onClick={() => void handleSendOtp()}
          >
            {t('auth.sendOtpAction')}
          </Button>

          {otpSent ? <Notice variant="info">{t('auth.otpSentNotice')}</Notice> : null}

          <FormField
            label={t('auth.otpCodeLabel')}
            required
            error={otpForm.formState.errors.code ? t('common.required') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...otpForm.register('code')}
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                placeholder={t('auth.otpCodePlaceholder')}
              />
            )}
          </FormField>

          <Button
            type="submit"
            fullWidth
            loading={otpForm.formState.isSubmitting}
            iconRight="arrow"
          >
            {t('auth.verifyOtpAction')}
          </Button>
        </form>
      )}

      <p className="mt-5 border-t border-line pt-4 text-center text-xs text-muted">
        {t('auth.noAccount')}{' '}
        <Link to={registerHref} className="font-bold text-teal hover:underline">
          {t('nav.register')}
        </Link>
      </p>
    </Card>
  );
}
