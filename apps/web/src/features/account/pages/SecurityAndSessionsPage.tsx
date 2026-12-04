import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  FormField,
  Input,
  Notice,
  useToast,
} from '@/components/ui';
import { authApi } from '@/features/auth/api';
import { useAuth } from '@/features/auth/AuthContext';
import { formatDateTime } from '@/lib/format';
import { renderQrSvg } from '@/lib/qr-svg';

const changePwSchema = z.object({
  currentPassword: z.string().min(1).max(64),
  newPassword: z.string().min(8).max(64),
});

const totpCodeSchema = z.object({
  code: z.string().regex(/^[0-9]{6}$/),
});

const disableTotpSchema = z.object({
  password: z.string().min(1).max(64),
});

export default function SecurityAndSessionsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { signOut } = useAuth();

  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: ({ signal }) => authApi.listSessions(signal),
  });

  const pwForm = useForm<z.infer<typeof changePwSchema>>({
    resolver: zodResolver(changePwSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  const enableForm = useForm<z.infer<typeof totpCodeSchema>>({
    resolver: zodResolver(totpCodeSchema),
    defaultValues: { code: '' },
  });

  const disableForm = useForm<z.infer<typeof disableTotpSchema>>({
    resolver: zodResolver(disableTotpSchema),
    defaultValues: { password: '' },
  });

  const changePwMutation = useMutation({
    mutationFn: (values: z.infer<typeof changePwSchema>) => authApi.changePassword(values),
    onSuccess: async () => {
      pushToast(t('account.changePasswordSuccess'));
      await signOut();
      navigate('/login', { replace: true });
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const startTotpMutation = useMutation({
    mutationFn: () => authApi.setup2fa(),
    onSuccess: (res) => {
      setTotpSetup(res);
      setRecoveryCodes(null);
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const enableTotpMutation = useMutation({
    mutationFn: (values: z.infer<typeof totpCodeSchema>) => authApi.enable2fa(values.code),
    onSuccess: (res) => {
      setTotpSetup(null);
      enableForm.reset({ code: '' });
      setRecoveryCodes(res.recoveryCodes);
      pushToast(res.message);
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const disableTotpMutation = useMutation({
    mutationFn: (values: z.infer<typeof disableTotpSchema>) => authApi.disable2fa(values.password),
    onSuccess: (res) => {
      disableForm.reset({ password: '' });
      setRecoveryCodes(null);
      pushToast(res.message);
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (sessionId: string) => authApi.revokeSession(sessionId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
      pushToast(t('account.sessionRevoked'));
    },
  });

  const qrSvgMarkup = useMemo(() => {
    if (!totpSetup?.otpauthUri) return null;
    try {
      const svg = renderQrSvg(totpSetup.otpauthUri, { border: 3 });
      return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    } catch {
      return null;
    }
  }, [totpSetup]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold">{t('account.securityTitle')}</h1>
        <p className="mt-1 text-xs text-muted">{t('account.securitySubtitle')}</p>
      </div>

      <Card>
        <CardHeader title={t('account.totpSection')} />

        {recoveryCodes ? (
          <Notice variant="warning" title={t('account.totpRecoveryTitle')} className="mb-4">
            <p className="mb-3">{t('account.totpRecoveryWarn')}</p>
            <div className="grid grid-cols-2 gap-2 rounded bg-surface p-3 font-mono text-xs text-ink sm:grid-cols-4">
              {recoveryCodes.map((code) => (
                <span key={code}>{code}</span>
              ))}
            </div>
            <div className="mt-3">
              <Button
                size="sm"
                variant="secondary"
                icon="copy"
                onClick={() => {
                  void navigator.clipboard?.writeText(recoveryCodes.join('\n'));
                  pushToast(t('common.copied'));
                }}
              >
                {t('common.copy')}
              </Button>
            </div>
          </Notice>
        ) : null}

        {!totpSetup ? (
          <div className="space-y-5">
            <Button
              variant="primary"
              icon="shield"
              loading={startTotpMutation.isPending}
              onClick={() => startTotpMutation.mutate()}
            >
              {t('account.totpStartSetup')}
            </Button>

            <form
              onSubmit={(e) =>
                void disableForm.handleSubmit((v) => disableTotpMutation.mutate(v))(e)
              }
              className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-end"
              noValidate
            >
              <div className="flex-1">
                <FormField label={`${t('account.totpDisableTitle')} — ${t('auth.passwordLabel')}`}>
                  {(props) => (
                    <Input
                      {...props}
                      {...disableForm.register('password')}
                      type="password"
                      passwordToggle
                    />
                  )}
                </FormField>
              </div>
              <Button type="submit" variant="danger" loading={disableTotpMutation.isPending}>
                {t('account.totpDisableAction')}
              </Button>
            </form>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-muted">{t('account.totpScanGuide')}</p>
            <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
              {qrSvgMarkup ? (
                <img
                  src={qrSvgMarkup}
                  alt="TOTP QR"
                  className="h-44 w-44 rounded-md border border-line bg-white p-2"
                />
              ) : null}
              <div className="space-y-2 text-xs">
                <div className="font-semibold text-muted">{t('account.totpSecretLabel')}</div>
                <div className="rounded border border-line bg-surface-alt px-3 py-2 font-mono font-bold text-ink">
                  {totpSetup.secret}
                </div>
              </div>
            </div>

            <form
              onSubmit={(e) => void enableForm.handleSubmit((v) => enableTotpMutation.mutate(v))(e)}
              className="flex flex-col gap-3 sm:max-w-sm"
              noValidate
            >
              <FormField
                label={t('auth.otpCodeLabel')}
                required
                error={enableForm.formState.errors.code ? t('common.required') : undefined}
              >
                {(props) => (
                  <Input
                    {...props}
                    {...enableForm.register('code')}
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="123456"
                  />
                )}
              </FormField>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setTotpSetup(null)}>
                  {t('common.cancel')}
                </Button>
                <Button type="submit" loading={enableTotpMutation.isPending} icon="check">
                  {t('account.totpEnableAction')}
                </Button>
              </div>
            </form>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title={t('account.changePasswordSection')} />
        <form
          onSubmit={(e) => void pwForm.handleSubmit((v) => changePwMutation.mutate(v))(e)}
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
          noValidate
        >
          <FormField
            label={t('account.currentPasswordLabel')}
            required
            error={pwForm.formState.errors.currentPassword ? t('common.required') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...pwForm.register('currentPassword')}
                type="password"
                passwordToggle
                autoComplete="current-password"
              />
            )}
          </FormField>
          <FormField
            label={t('auth.newPasswordLabel')}
            required
            error={pwForm.formState.errors.newPassword ? t('auth.passwordPlaceholder') : undefined}
          >
            {(props) => (
              <Input
                {...props}
                {...pwForm.register('newPassword')}
                type="password"
                passwordToggle
                autoComplete="new-password"
              />
            )}
          </FormField>
          <div className="col-span-full">
            <Button type="submit" loading={changePwMutation.isPending} icon="lock">
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader title={t('account.sessionsSection')} />
        <AsyncStateView
          isLoading={sessionsQuery.isLoading}
          error={sessionsQuery.error}
          isEmpty={(sessionsQuery.data?.length ?? 0) === 0}
          onRetry={() => void sessionsQuery.refetch()}
        >
          <ul className="divide-y divide-line rounded-md border border-line">
            {(sessionsQuery.data ?? []).map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2 font-bold text-ink">
                    <span>{s.userAgent || 'Browser'}</span>
                    {s.isCurrent ? <Badge tone="teal">{t('account.currentDevice')}</Badge> : null}
                  </div>
                  <div className="mt-0.5 text-muted">
                    IP: {s.ip ?? '—'} · {t('account.lastActive')}:{' '}
                    {formatDateTime(s.lastUsedAt, i18n.language)}
                  </div>
                </div>
                {!s.isCurrent ? (
                  <Button
                    variant="danger"
                    size="sm"
                    loading={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(s.id)}
                  >
                    {t('account.revokeSession')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </AsyncStateView>
      </Card>
    </div>
  );
}
