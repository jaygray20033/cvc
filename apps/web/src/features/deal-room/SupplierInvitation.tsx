import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Notice } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';

export function SupplierInvitation({ roomId }: { roomId: string }) {
  const { t } = useTranslation();
  const [withPin, setPin] = useState(true);
  const [invitation, setInvitation] = useState('');
  const base = '/api/v1/deal-rooms/' + encodeURIComponent(roomId) + '/guest-invite';
  const issue = useMutation({
    mutationFn: () =>
      apiRequest<{ path: string; pin: string | null }>(base, { method: 'POST', body: { withPin } }),
    onSuccess: (data) =>
      setInvitation(
        [
          t('dealRoom.inviteMessage', { lng: 'zh' }),
          t('dealRoom.inviteMessage', { lng: 'vi' }),
          new URL(data.path, window.location.origin).href,
          ...(data.pin ? ['PIN: ' + data.pin] : []),
        ].join('\n'),
      ),
  });
  const revoke = useMutation({
    mutationFn: () => apiRequest(base + '/revoke', { method: 'POST' }),
    onSuccess: () => setInvitation(''),
  });
  return (
    <section className="space-y-2">
      <label>
        <input type="checkbox" checked={withPin} onChange={(e) => setPin(e.target.checked)} /> PIN
      </label>
      <Button onClick={() => issue.mutate()} disabled={issue.isPending}>
        {t('dealRoom.createInvite')}
      </Button>
      <Button variant="secondary" onClick={() => revoke.mutate()} disabled={revoke.isPending}>
        {t('dealRoom.revokeInvite')}
      </Button>
      {invitation && (
        <>
          <p className="text-sm text-muted">{t('dealRoom.guestInvitationDelivery')}</p>
          <textarea
            aria-label={t('dealRoom.invitation')}
            className="w-full"
            readOnly
            rows={4}
            value={invitation}
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      )}
      {(issue.error || revoke.error) && (
        <Notice variant="danger">{(issue.error || revoke.error)?.message}</Notice>
      )}
      {revoke.isSuccess && !invitation && <p>{t('dealRoom.revoked')}</p>}
    </section>
  );
}
