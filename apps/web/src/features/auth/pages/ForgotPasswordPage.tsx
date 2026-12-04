import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { z } from 'zod';

import { Button, Card, FormField, Input, Notice } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { authApi } from '../api';

const schema = z.object({
  email: z.string().trim().email(),
});

export default function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setErrorMessage(null);
    try {
      const res = await authApi.forgotPassword(values.email);
      setSentMessage(res.message);
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  });

  return (
    <Card>
      <h1 className="text-xl font-extrabold">{t('auth.forgotTitle')}</h1>
      <p className="mt-1 mb-5 text-xs text-muted">{t('auth.forgotSubtitle')}</p>

      {sentMessage ? (
        <Notice variant="info">
          <p className="mb-3">{sentMessage}</p>
          <Link to="/login">
            <Button size="sm" variant="secondary">
              {t('nav.login')}
            </Button>
          </Link>
        </Notice>
      ) : (
        <form onSubmit={(e) => void onSubmit(e)} className="space-y-4" noValidate>
          {errorMessage ? <Notice variant="danger">{errorMessage}</Notice> : null}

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
                placeholder={t('auth.emailPlaceholder')}
              />
            )}
          </FormField>

          <Button type="submit" fullWidth loading={form.formState.isSubmitting} iconRight="arrow">
            {t('auth.forgotAction')}
          </Button>

          <div className="text-center">
            <Link to="/login" className="text-xs font-semibold text-teal hover:underline">
              {t('nav.login')}
            </Link>
          </div>
        </form>
      )}
    </Card>
  );
}
