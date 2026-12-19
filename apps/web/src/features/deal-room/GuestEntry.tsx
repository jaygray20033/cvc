import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';

import { Button, Card, Input, Notice } from '@/components/ui';
import { ApiClientError, apiRequest } from '@/lib/api-client';

const sessionSchema = z.object({ roomId: z.string().cuid(), token: z.string().min(1) });
export const sessionKey = 'cvc:guest-room';
export function readSession() {
  try {
    return sessionSchema.parse(JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null'));
  } catch {
    return null;
  }
}

const failures: Record<string, string> = {
  GUEST_REVOKED: 'guestRevoked',
  GUEST_USED: 'guestUsed',
  GUEST_EXPIRED: 'guestExpired',
  GUEST_NAME: 'guestName',
  GUEST_CLOSED: 'guestClosed',
  GUEST_PIN: 'guestPin',
  GUEST_LIMIT: 'guestLimit',
};
export function GuestFailure({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t } = useTranslation(undefined, { lng: 'zh' });
  const reason =
    error instanceof ApiClientError
      ? (failures[error.code] ?? (error.status === 403 ? 'guestRevoked' : null))
      : error instanceof DOMException
        ? 'guestStorage'
        : null;
  return (
    <Notice variant="danger">
      {t('dealRoom.' + (reason ?? 'guestError'))}
      {!reason && retry && <Button onClick={retry}>{t('dealRoom.retryGuest')}</Button>}
    </Notice>
  );
}

const entry = z.object({
  name: z.string().trim().min(1).max(60),
  pin: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});

export function GuestEntry({ token }: { token: string }) {
  const { t } = useTranslation(undefined, { lng: 'zh' });
  const navigate = useNavigate();
  const key = useId();
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);
  const preview = useQuery({
    queryKey: ['guest-preview', key],
    enabled: valid,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      apiRequest<{ requiresPin: boolean; expiresAt: string }>('/api/v1/guest/deals/preview', {
        method: 'POST',
        body: { token },
        skipAuth: true,
        signal,
      }),
  });
  const form = useForm<z.infer<typeof entry>>({ resolver: zodResolver(entry) });
  const claim = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: async (input: z.infer<typeof entry>) => {
      // Check storage availability before consuming the one-time invitation.
      sessionStorage.setItem(sessionKey + ':probe', '1');
      sessionStorage.removeItem(sessionKey + ':probe');
      const session = sessionSchema.parse(
        await apiRequest('/api/v1/guest/deals/claim', {
          method: 'POST',
          body: { token, ...input },
          skipAuth: true,
          retries: 0,
        }),
      );
      sessionStorage.setItem(sessionKey, JSON.stringify(session));
    },
    onSuccess: () => navigate('/guest/deal/session', { replace: true }),
  });
  if (!valid) return <Notice variant="danger">{t('dealRoom.guestRevoked')}</Notice>;
  if (preview.error)
    return <GuestFailure error={preview.error} retry={() => void preview.refetch()} />;
  if (!preview.data) return <p role="status">{t('dealRoom.loadingGuest')}</p>;
  const blocked =
    claim.error instanceof ApiClientError &&
    ['GUEST_USED', 'GUEST_EXPIRED', 'GUEST_REVOKED', 'GUEST_CLOSED'].includes(claim.error.code);
  return (
    <Card className="space-y-4">
      <p>{t('dealRoom.preview')}</p>
      {claim.error && <GuestFailure error={claim.error} />}
      {!blocked && (
        <form
          className="grid gap-4"
          onSubmit={form.handleSubmit((input) => claim.mutateAsync(input).catch(() => undefined))}
        >
          <label className="grid gap-2">
            {t('dealRoom.name')}
            <Input required autoComplete="name" maxLength={60} {...form.register('name')} />
          </label>
          {form.formState.errors.name && (
            <Notice variant="danger">{t('dealRoom.guestName')}</Notice>
          )}
          {preview.data.requiresPin && (
            <label className="grid gap-2">
              {t('dealRoom.pin')}
              <Input
                required
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                pattern="[0-9]{6}"
                {...form.register('pin')}
              />
            </label>
          )}
          <Button type="submit" disabled={claim.isPending || form.formState.isSubmitting}>
            {t('dealRoom.enter')}
          </Button>
        </form>
      )}
    </Card>
  );
}
