import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';

import { Button, Card, FormField, Input, Notice } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { authApi } from '../api';

const schema = z
  .object({
    newPassword: z.string().min(8).max(64),
    confirmPassword: z.string().min(8).max(64),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
  });

export default function ResetPasswordPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { newPassword: '', confirmPassword: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setErrorMessage(null);
    try {
      const res = await authApi.resetPassword({
        token,
        newPassword: values.newPassword,
      });
      setDoneMessage(res.message);
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  });

  if (!token) {
    return (
      <Card>
        <Notice variant="danger">{t('auth.verifyEmailMissingToken')}</Notice>
      </Card>
    );
  }

  return (
    <Card>
      <h1 className="text-xl font-extrabold">{t('auth.resetTitle')}</h1>
      <p className="mt-1 mb-5 text-xs text-muted">{t('auth.resetSubtitle')}</p>

      {doneMessage ? (
        <Notice variant="info">
          <p className="mb-3">{doneMessage}</p>
          <Link to="/login">
            <Button size="sm" iconRight="arrow">
              {t('nav.login')}
            </Button>
          </Link>
        </Notice>
      ) : (
        <form onSubmit={(e) => void onSubmit(e)} className="space-y-4" noValidate>
          {errorMessage ? <Notice variant="danger">{errorMessage}</Notice> : null}

          <FormField
            label={t('auth.newPasswordLabel')}
            required
            error={form.formState.errors.newPassword ? t('auth.passwordPlaceholder') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...form.register('newPassword')}
                type="password"
                passwordToggle
                autoComplete="new-password"
              />
            )}
          </FormField>

          <FormField
            label={t('auth.confirmPasswordLabel')}
            required
            error={form.formState.errors.confirmPassword ? t('auth.passwordMismatch') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...form.register('confirmPassword')}
                type="password"
                passwordToggle
                autoComplete="new-password"
              />
            )}
          </FormField>

          <Button type="submit" fullWidth loading={form.formState.isSubmitting} iconRight="arrow">
            {t('auth.resetAction')}
          </Button>
        </form>
      )}
    </Card>
  );
}
