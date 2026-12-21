import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Notice } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';

export function SupplierInvitation({ roomId }: { roomId: string }) {
  const { t } = useTranslation();
  const [withPin, setPin] = useState(true);
  const [invitation, setInvitation] = useState<{
    link: string;
    pin: string | null;
    supplierName: string;
  } | null>(null);
  const [feedback, setFeedback] = useState('');
  const help = ['zh', 'vi'].map((lng) => t('dealRoom.help', { lng })).join('\n');
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(t('dealRoom.copied'));
    } catch {
      setFeedback(t('dealRoom.copyFailed'));
    }
  };
  const base = '/api/v1/deal-rooms/' + encodeURIComponent(roomId) + '/guest-invite';
  const issue = useMutation({
    mutationFn: async () => {
      const data = await apiRequest<{ path: string; pin: string | null; supplierName: string }>(
        base,
        { method: 'POST', body: { withPin }, retries: 0 },
      );
      if (!/^\/guest\/deal\/[A-Za-z0-9_-]{43}$/.test(data.path))
        throw new Error('Invalid invitation');
      return {
        link: new URL(data.path, window.location.origin).href,
        pin: data.pin,
        supplierName: data.supplierName,
      };
    },
    onSuccess: setInvitation,
  });
  const revoke = useMutation({
    mutationFn: () => apiRequest(base + '/revoke', { method: 'POST' }),
    onSuccess: () => setInvitation(null),
  });
  const pending = issue.isPending || revoke.isPending;
  return (
    <section className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            disabled={pending}
            checked={withPin}
            onChange={(e) => setPin(e.target.checked)}
          />
          PIN
        </label>
        <Button
          onClick={() => {
            revoke.reset();
            setFeedback('');
            issue.mutate();
          }}
          disabled={pending}
        >
          {t('dealRoom.createInvite')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            issue.reset();
            setFeedback('');
            revoke.mutate();
          }}
          disabled={pending}
        >
          {t('dealRoom.revokeInvite')}
        </Button>
      </div>
      {invitation && (
        <>
          <strong className="block break-words">{invitation.supplierName}</strong>
          <p className="text-sm text-muted">{t('dealRoom.delivery')}</p>
          <input
            className="w-full rounded-md border border-line p-2"
            aria-label={t('dealRoom.copyLink')}
            readOnly
            value={invitation.link}
            onFocus={(e) => e.target.select()}
          />
          <Button variant="secondary" disabled={pending} onClick={() => void copy(invitation.link)}>
            {t('dealRoom.copyLink')}
          </Button>
          {invitation.pin && (
            <p>
              PIN <code>{invitation.pin}</code>
            </p>
          )}
          <textarea
            aria-label={t('dealRoom.invitation')}
            className="w-full"
            readOnly
            rows={4}
            value={help}
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button variant="secondary" disabled={pending} onClick={() => void copy(help)}>
            {t('dealRoom.copyHelp')}
          </Button>
          <p role="status">{feedback}</p>
        </>
      )}
      {(issue.error || revoke.error) && (
        <Notice variant="danger">
          {t(issue.error ? 'dealRoom.issueFailed' : 'dealRoom.revokeFailed')}
        </Notice>
      )}
      {revoke.isSuccess && !invitation && <p>{t('dealRoom.revoked')}</p>}
    </section>
  );
}
