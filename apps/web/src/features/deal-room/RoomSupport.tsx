import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';

import { Button, Card, Notice } from '@/components/ui';
import { ApiClientError, apiRequest } from '@/lib/api-client';

type Support = {
  state: 'waiting' | 'idle' | 'active' | 'closed';
  callId?: string;
  canRequest: boolean;
  canJoin: boolean;
  canLeave: boolean;
  canAssign: boolean;
  choices: { id: string; label: string }[];
  assigneeId?: string;
  orderNo?: string;
  product?: string;
};
type Action = 'request' | 'join' | 'leave' | 'assign';

export function useRoomSupport(roomId: string, guestToken?: string) {
  const client = useQueryClient();
  const instance = useId();
  const base =
    '/api/v1/' +
    (guestToken ? 'guest/deals/' : 'deal-rooms/') +
    encodeURIComponent(roomId) +
    '/support';
  const options = guestToken
    ? { skipAuth: true, headers: { Authorization: 'Bearer ' + guestToken } }
    : {};
  const key = ['room-support', roomId, instance];
  const state = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => apiRequest<Support>(base, { ...options, signal }),
    gcTime: 0,
    refetchInterval: (q) =>
      q.state.data?.state === 'closed' ||
      (q.state.error instanceof ApiClientError && [403, 404].includes(q.state.error.status))
        ? false
        : 10000,
    retry: false,
  });
  const requestKey = useRef<{ roomId: string; id: string }>();
  const action = useMutation({
    mutationFn: async ({ kind, assigneeId }: { kind: Action; assigneeId?: string }) => {
      if (kind === 'request' && requestKey.current?.roomId !== roomId)
        requestKey.current = { roomId, id: crypto.randomUUID() };
      const suffix =
        kind === 'request' ? '' : '/' + encodeURIComponent(state.data!.callId!) + '/' + kind;
      const body =
        kind === 'request'
          ? { requestKey: requestKey.current?.id }
          : kind === 'assign'
            ? { assigneeId }
            : {};
      return apiRequest<Support>(base + suffix, { ...options, method: 'POST', body, retries: 0 });
    },
    onSuccess: async (data) => {
      requestKey.current = undefined;
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, data);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['room-support', roomId] });
      void client.invalidateQueries({ queryKey: ['buyer', 'deal-room', roomId, 'members'] });
    },
  });
  return { state, action, guest: !!guestToken };
}

export function RoomSupport({ support }: { support: ReturnType<typeof useRoomSupport> }) {
  const { state, action, guest } = support;
  const { t } = useTranslation(undefined, guest ? { lng: 'zh' } : undefined);
  const [assigned, setAssigned] = useState('');
  const data = state.data;
  if (state.isPending) return <p role="status">{t('dealRoom.loading')}</p>;
  if (state.error || !data) {
    if (state.error instanceof ApiClientError && [403, 404].includes(state.error.status))
      return <Notice variant="danger">{t('dealRoom.forbidden')}</Notice>;
    return (
      <Notice variant="warning">
        {t('dealRoom.loadFailed')}{' '}
        <Button onClick={() => void state.refetch()}>{t('dealRoom.retry')}</Button>
      </Notice>
    );
  }
  const kind = data.canRequest
    ? 'request'
    : data.canJoin
      ? 'join'
      : data.canLeave
        ? 'leave'
        : data.canAssign
          ? 'assign'
          : null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3 text-sm">
      <span role="status" className="min-w-0 flex-1 basis-44 font-medium">
        {t('dealRoom.assistance.' + data.state)}
      </span>
      {data.canAssign && (
        <select
          className="max-w-full rounded border border-line bg-surface p-2"
          aria-label={t('dealRoom.assistance.choose')}
          value={assigned}
          onChange={(e) => setAssigned(e.target.value)}
        >
          <option value="">{t('dealRoom.assistance.choose')}</option>
          {data.choices
            .filter((c) => c.id !== data.assigneeId)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
        </select>
      )}
      {kind && (
        <Button
          loading={action.isPending}
          disabled={
            action.isPending || (kind === 'assign' && (!assigned || assigned === data.assigneeId))
          }
          onClick={() => action.mutate({ kind, assigneeId: assigned })}
        >
          {t('dealRoom.assistance.' + kind)}
        </Button>
      )}
      {action.isError && <Notice variant="danger">{t('dealRoom.assistance.error')}</Notice>}
    </div>
  );
}

export default function SupportAssignmentPage() {
  const { roomId = '' } = useParams();
  const support = useRoomSupport(roomId);
  const { t } = useTranslation();
  return (
    <Card className="space-y-4">
      <h1 className="text-xl font-bold">{t('dealRoom.assistance.assign')}</h1>
      <p className="break-words">
        {support.state.data?.orderNo} {support.state.data?.product}
      </p>
      <RoomSupport support={support} />
    </Card>
  );
}
