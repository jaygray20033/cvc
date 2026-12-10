import { CURRENT_TERMS_VERSION } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';

import { Button, Card, Checkbox, FormField, Input, Notice } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { authApi } from '../api';
import { appendReturnTo } from '../post-login';

function normalizePhoneInput(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s.()-]/g, '');
  if (!cleaned) return null;
  const vnDomestic = /^0([1-9][0-9]{7,9})$/.exec(cleaned);
  if (vnDomestic) return `+84${vnDomestic[1]}`;
  const vnNoPlus = /^84([1-9][0-9]{7,9})$/.exec(cleaned);
  if (vnNoPlus) return `+84${vnNoPlus[1]}`;
  if (/^\+[1-9][0-9]{7,14}$/.test(cleaned)) return cleaned;
  return null;
}

const registerFormSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(64),
  phone: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || normalizePhoneInput(v) !== null),
  acceptTerms: z.literal(true),
});

type RegisterFormValues = z.infer<typeof registerFormSchema>;

export default function RegisterPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [serverError, setServerError] = useState<ApiClientError | null>(null);

  // H1.2 — carry the deep returnTo through register → verify-email → login.
  const returnTo = searchParams.get('next');
  const loginHref = appendReturnTo('/login', returnTo);

  const form = useForm<RegisterFormValues>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: {
      email: '',
      password: '',
      phone: '',
      acceptTerms: undefined as unknown as true,
    },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const res = await authApi.register({
        email: values.email,
        password: values.password,
        phone: values.phone?.trim() ? (normalizePhoneInput(values.phone) ?? undefined) : undefined,
        acceptTerms: true,
        termsVersion: CURRENT_TERMS_VERSION,
      });
      setDoneMessage(res.message);
    } catch (err) {
      setServerError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'REGISTER_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    }
  });

  if (doneMessage) {
    return (
      <Card>
        <Notice variant="info" title={t('auth.registerSuccessTitle')}>
          <p className="mb-3">{doneMessage}</p>
          <Link to={loginHref}>
            <Button size="sm" iconRight="arrow">
              {t('nav.login')}
            </Button>
          </Link>
        </Notice>
      </Card>
    );
  }

  return (
    <Card>
      <h1 className="text-xl font-extrabold">{t('auth.registerTitle')}</h1>
      <p className="mt-1 mb-5 text-xs text-muted">{t('auth.registerSubtitle')}</p>

      {serverError ? (
        <Notice variant="danger" className="mb-4">
          {serverError.message}
        </Notice>
      ) : null}

      <form onSubmit={(e) => void onSubmit(e)} className="space-y-4" noValidate>
        <FormField
          label={t('auth.emailLabel')}
          required
          error={form.formState.errors.email ? t('common.required') : undefined}
        >
          {(props) => (
            <Input
              {...props}
              {...form.register('email')}
              type="email"
              autoComplete="email"
              placeholder={t('auth.emailPlaceholder')}
            />
          )}
        </FormField>

        <FormField
          label={t('auth.passwordLabel')}
          required
          error={form.formState.errors.password ? t('auth.passwordPlaceholder') : undefined}
        >
          {(props) => (
            <Input
              {...props}
              {...form.register('password')}
              type="password"
              passwordToggle
              autoComplete="new-password"
              placeholder={t('auth.passwordPlaceholder')}
            />
          )}
        </FormField>

        <FormField
          label={t('auth.phoneLabel')}
          error={form.formState.errors.phone ? t('auth.phoneInvalid') : undefined}
        >
          {(props) => (
            <Input
              {...props}
              {...form.register('phone')}
              type="tel"
              placeholder={t('auth.phonePlaceholder')}
            />
          )}
        </FormField>

        <div className="space-y-1.5">
          <Checkbox
            {...form.register('acceptTerms')}
            label={
              <span>
                {t('publicPages.registerConsent.prefix')}{' '}
                <Link to="/legal/terms" className="font-semibold text-teal hover:underline">
                  {t('publicPages.registerConsent.termsLink')}
                </Link>
                {', '}
                <Link to="/legal/privacy" className="font-semibold text-teal hover:underline">
                  {t('publicPages.registerConsent.privacyLink')}
                </Link>{' '}
                {t('publicPages.registerConsent.andWord')}{' '}
                <Link
                  to="/legal/purchasing-risk"
                  className="font-semibold text-teal hover:underline"
                >
                  {t('publicPages.registerConsent.riskLink')}
                </Link>{' '}
                {t('publicPages.registerConsent.versionSuffix', {
                  version: CURRENT_TERMS_VERSION,
                })}
              </span>
            }
          />
          {form.formState.errors.acceptTerms ? (
            <p role="alert" className="mt-1 text-xs font-medium text-danger">
              {t('auth.acceptTermsError')}
            </p>
          ) : null}
        </div>

        <Button type="submit" fullWidth loading={form.formState.isSubmitting} iconRight="arrow">
          {t('auth.registerAction')}
        </Button>
      </form>

      <p className="mt-5 border-t border-line pt-4 text-center text-xs text-muted">
        {t('auth.haveAccount')}{' '}
        <Link to="/login" className="font-bold text-teal hover:underline">
          {t('nav.login')}
        </Link>
      </p>
    </Card>
  );
}
