import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Badge, Button, Card, EmptyState } from '@/components/ui';
import { formatDateTime } from '@/lib/format';

import { buyerApi } from '../api';

export default function BuyerNotificationsPage() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();

  const notifQuery = useQuery({
    queryKey: ['buyer', 'notifications', 'all'],
    queryFn: ({ signal }) => buyerApi.listNotifications({ page: 1, limit: 50 }, signal),
  });

  const markOneMutation = useMutation({
    mutationFn: (id: string) => buyerApi.markNotificationRead(id),
    onSuccess: () => {
      void notifQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'notifications'] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => buyerApi.markAllNotificationsRead(),
    onSuccess: () => {
      void notifQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'notifications'] });
    },
  });

  const items = notifQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-extrabold text-ink">{t('buyer.notificationsPage.title')}</h1>
        {items.some((n) => !n.readAt) ? (
          <Button
            size="sm"
            variant="secondary"
            loading={markAllMutation.isPending}
            onClick={() => markAllMutation.mutate()}
          >
            {t('buyer.notificationsPage.markAllRead')}
          </Button>
        ) : null}
      </div>

      <AsyncStateView
        isLoading={notifQuery.isLoading}
        error={notifQuery.error}
        onRetry={() => void notifQuery.refetch()}
      >
        {items.length === 0 ? (
          <EmptyState title={t('buyer.notificationsPage.empty')} />
        ) : (
          <Card>
            <ul className="divide-y divide-line text-xs">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-ink">{item.title}</span>
                      {!item.readAt ? <Badge tone="teal">NEW</Badge> : null}
                    </div>
                    <p className="text-muted">{item.body}</p>
                    <div className="text-[11px] text-muted">
                      {formatDateTime(item.createdAt, i18n.language)}
                    </div>
                  </div>
                  {!item.readAt ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => markOneMutation.mutate(item.id)}
                    >
                      {t('buyer.notificationsPage.markRead')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </AsyncStateView>
    </div>
  );
}
