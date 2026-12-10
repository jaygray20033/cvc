import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { Button, Card, Notice } from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { authApi } from '../api';
import { appendReturnTo } from '../post-login';

export default function VerifyEmailPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  // H1.2 — preserve the deep destination across verification → login.
  const loginHref = appendReturnTo('/login', searchParams.get('next'));

  const [state, setState] = useState<'loading' | 'success' | 'error'>(() =>
    token ? 'loading' : 'error',
  );
  const [message, setMessage] = useState<string>('');

  useEffect(() => {
    if (!token) {
      setMessage(t('auth.verifyEmailMissingToken'));
      return;
    }
    let active = true;
    authApi
      .verifyEmail(token)
      .then((res) => {
        if (!active) return;
        setState('success');
        setMessage(res.message);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setState('error');
        setMessage(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
      });
    return () => {
      active = false;
    };
  }, [t, token]);

  return (
    <Card>
      <h1 className="mb-4 text-xl font-extrabold">{t('auth.verifyEmailTitle')}</h1>
      {state === 'loading' ? (
        <p className="text-xs text-muted">{t('auth.verifyEmailLoading')}</p>
      ) : (
        <Notice variant={state === 'success' ? 'info' : 'danger'}>
          <p className="mb-3">{message}</p>
          <Link to={loginHref}>
            <Button size="sm" iconRight="arrow">
              {t('nav.login')}
            </Button>
          </Link>
        </Notice>
      )}
    </Card>
  );
}
