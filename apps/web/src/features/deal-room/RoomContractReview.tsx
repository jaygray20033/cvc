import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Notice, StatusBadge } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';

import { downloadGuestFile } from './guest-download';

export interface RoomContract {
  id: string;
  status: string;
  documentVersion: number;
  versions: Array<{ version: number; content: string }>;
}
export function RoomContractReview({
  contract,
  roomId,
  guestToken,
  locale,
  coordinator = false,
  readonly = false,
  refresh,
}: {
  contract: RoomContract;
  roomId: string;
  guestToken?: string;
  locale: string;
  coordinator?: boolean;
  readonly?: boolean;
  refresh: () => void;
}) {
  const { t } = useTranslation(undefined, { lng: locale });
  const [clause, setClause] = useState('');
  const draft = contract.versions[0];
  const options = guestToken
    ? { skipAuth: true, headers: { Authorization: 'Bearer ' + guestToken } }
    : {};
  const room =
    (guestToken ? '/api/v1/guest/deals/' : '/api/v1/deal-rooms/') +
    roomId +
    '/contracts/' +
    contract.id;
  const save = useMutation({
    mutationFn: () =>
      apiRequest(room + '/clauses', {
        ...options,
        method: 'POST',
        body: { clause, version: draft?.version },
      }),
    onSuccess: () => {
      setClause('');
      refresh();
    },
    onError: refresh,
  });
  const finalize = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/admin/contracts/' + contract.id + '/render', {
        method: 'POST',
        body: { locale: 'vi-en', reviewVersion: draft?.version },
      }),
    onSettled: refresh,
  });
  const download = useMutation({
    mutationFn: async () => {
      if (guestToken) return downloadGuestFile(room + '/document', guestToken);
      const data = await apiRequest<{ url: string }>(
        '/api/v1/contracts/' + contract.id + '/document',
      );
      window.location.assign(data.url);
    },
  });
  const error = save.error || finalize.error || download.error;
  return (
    <section className="space-y-3">
      <StatusBadge status={contract.status} />
      <details>
        <summary>{t('dealRoom.review')}</summary>
        <p className="whitespace-pre-wrap">{draft?.content}</p>
      </details>
      {contract.documentVersion > 0 && (
        <Button onClick={() => download.mutate()}>{t('dealRoom.download')}</Button>
      )}
      {!readonly && draft && contract.status === 'DRAFT' && !contract.documentVersion && (
        <>
          <label className="grid gap-2">
            {t('dealRoom.additionalConditions')}
            <textarea value={clause} maxLength={2000} onChange={(e) => setClause(e.target.value)} />
          </label>
          <Button disabled={!clause.trim() || save.isPending} onClick={() => save.mutate()}>
            {t('dealRoom.addClause')}
          </Button>
          {coordinator && (
            <Button
              disabled={!!clause.trim() || finalize.isPending}
              onClick={() => finalize.mutate()}
            >
              {t('dealRoom.finalize')}
            </Button>
          )}
        </>
      )}
      {error && <Notice variant="danger">{error.message}</Notice>}
    </section>
  );
}
