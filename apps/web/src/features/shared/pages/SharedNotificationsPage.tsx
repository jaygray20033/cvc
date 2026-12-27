import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  Notice,
  Pagination,
  Select,
  Switch,
  Tabs,
  useToast,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import {
  broadcastNotificationSync,
  inboxApi,
  type NotificationCategoryFilter,
  resolveNotificationTargetPath,
  type SharedNotificationItem,
  useNotificationsSyncSubscription,
} from '../inbox-api';

const PAGE_SIZE = 15;

export default function SharedNotificationsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { activeRole, me } = useAuth();

  const [tab, setTab] = useState<'list' | 'preferences'>('list');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [category, setCategory] = useState<NotificationCategoryFilter>('');
  const [page, setPage] = useState(1);
  const [pageError, setPageError] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: [
      'shared',
      'notifications',
      'list',
      me?.id,
      activeRole,
      { page, unreadOnly, category },
    ],
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
    gcTime: 0,
    queryFn: ({ signal }) =>
      inboxApi.listNotifications(
        {
          page,
          limit: PAGE_SIZE,
          unreadOnly,
          category,
        },
        signal,
      ),
  });

  const prefsQuery = useQuery({
    queryKey: ['shared', 'notification-preferences'],
    queryFn: ({ signal }) => inboxApi.getPreferences(signal),
    enabled: tab === 'preferences',
  });

  const invalidateAllNotifs = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['shared', 'notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['buyer', 'notifications'] });
  }, [queryClient]);

  useRealtimeSubscription({
    enabled: Boolean(me),
    onEvent: (event) => {
      if (event === 'notification.new' || event === 'notification.read') {
        invalidateAllNotifs();
      }
    },
  });

  useNotificationsSyncSubscription(invalidateAllNotifs);

  const markReadMutation = useMutation({
    mutationFn: (id: string) => inboxApi.markRead(id),
    onSuccess: (_res, id) => {
      broadcastNotificationSync({ type: 'read', notificationId: id });
      invalidateAllNotifs();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => inboxApi.markAllRead(),
    onSuccess: () => {
      broadcastNotificationSync({ type: 'read-all' });
      invalidateAllNotifs();
      pushToast(t('sharedInbox.notifications.markedAllToast'));
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const updatePrefsMutation = useMutation({
    mutationFn: (patch: { inApp?: boolean; email?: boolean }) => inboxApi.updatePreferences(patch),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('sharedInbox.notifications.prefsSavedToast'));
      void prefsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleOpenNotification = async (item: SharedNotificationItem) => {
    if (markReadMutation.isPending) return;
    if (!item.readAt) {
      try {
        await markReadMutation.mutateAsync(item.id);
      } catch {
        invalidateAllNotifs();
        return;
      }
    }
    const target = resolveNotificationTargetPath(activeRole, item.event, item.data);
    if (target) {
      navigate(target);
    }
  };

  const items = listQuery.isError ? [] : (listQuery.data?.items ?? []);
  const total = listQuery.data?.total ?? 0;
  const unreadCount = listQuery.data?.unreadCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const listPanel = (
    <div className="space-y-5">
      <Card className="grid grid-cols-1 items-end gap-4 sm:grid-cols-12">
        <div className="sm:col-span-5">
          <FormField label={t('sharedInbox.notifications.categoryLabel')}>
            {(props) => (
              <Select
                {...props}
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value as NotificationCategoryFilter);
                  setPage(1);
                }}
                options={[
                  { value: '', label: t('sharedInbox.notifications.categoryAll') },
                  { value: 'order', label: t('sharedInbox.notifications.categoryOrder') },
                  { value: 'campaign', label: t('sharedInbox.notifications.categoryCampaign') },
                  { value: 'finance', label: t('sharedInbox.notifications.categoryFinance') },
                  { value: 'retail', label: t('sharedInbox.notifications.categoryRetail') },
                  { value: 'store', label: t('sharedInbox.notifications.categoryStore') },
                  { value: 'support', label: t('sharedInbox.notifications.categorySupport') },
                  { value: 'security', label: t('sharedInbox.notifications.categorySecurity') },
                ]}
              />
            )}
          </FormField>
        </div>

        <div className="flex items-center gap-3 pb-1 sm:col-span-4">
          <Switch
            checked={unreadOnly}
            onChange={(checked) => {
              setUnreadOnly(checked);
              setPage(1);
            }}
            label={t('sharedInbox.notifications.unreadOnlyLabel')}
          />
        </div>

        <div className="flex justify-end sm:col-span-3">
          <Button
            size="sm"
            variant="secondary"
            icon="check"
            disabled={unreadCount === 0}
            loading={markAllMutation.isPending}
            onClick={() => markAllMutation.mutate()}
          >
            {t('sharedInbox.notifications.markAllRead')}
          </Button>
        </div>
      </Card>

      <AsyncStateView
        isLoading={listQuery.isLoading}
        error={listQuery.error}
        onRetry={() => void listQuery.refetch()}
      >
        {items.length === 0 ? (
          <EmptyState
            title={t('sharedInbox.notifications.emptyTitle')}
            description={t('sharedInbox.notifications.emptyDesc')}
          />
        ) : (
          <div className="space-y-4">
            <Card className="p-0 overflow-hidden">
              <ul className="divide-y divide-line text-xs">
                {items.map((item) => {
                  const target = resolveNotificationTargetPath(activeRole, item.event, item.data);
                  const isUnread = !item.readAt;
                  return (
                    <li
                      key={item.id}
                      className={
                        isUnread
                          ? 'bg-mint/25 transition-colors hover:bg-mint/45'
                          : 'bg-surface transition-colors hover:bg-surface-alt/60'
                      }
                    >
                      <div className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-start">
                        <button
                          type="button"
                          onClick={() => handleOpenNotification(item)}
                          className="min-w-0 flex-1 space-y-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal rounded"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            {isUnread ? (
                              <span
                                aria-hidden="true"
                                className="inline-block h-2 w-2 rounded-full bg-teal"
                              />
                            ) : null}
                            <span className="font-bold text-ink">{item.title}</span>
                            {isUnread ? (
                              <Badge tone="teal">
                                {t('sharedInbox.notifications.unreadBadge')}
                              </Badge>
                            ) : null}
                            {item.isMandatory ? (
                              <Badge tone="orange">
                                {t('sharedInbox.notifications.mandatoryBadge')}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="leading-relaxed text-muted">{item.body}</p>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
                            <span>{formatDateTime(item.createdAt, i18n.language)}</span>
                            <span className="font-mono text-[10px] opacity-75">{item.event}</span>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-2">
                          {target ? (
                            <Button
                              size="sm"
                              variant="soft"
                              iconRight="arrow"
                              onClick={() => handleOpenNotification(item)}
                            >
                              {t('sharedInbox.notifications.openTargetAction')}
                            </Button>
                          ) : null}
                          {isUnread ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              loading={markReadMutation.isPending}
                              onClick={() => markReadMutation.mutate(item.id)}
                            >
                              {t('sharedInbox.notifications.markReadAction')}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>

            <Pagination
              page={page}
              totalPages={totalPages}
              onPageChange={(nextPage) => setPage(nextPage)}
            />
          </div>
        )}
      </AsyncStateView>
    </div>
  );

  const preferencesPanel = (
    <AsyncStateView
      isLoading={prefsQuery.isLoading}
      error={prefsQuery.error}
      onRetry={() => void prefsQuery.refetch()}
    >
      {prefsQuery.data ? (
        <div className="space-y-5">
          <Notice variant="warning">
            <div className="space-y-1">
              <div className="font-bold">{t('sharedInbox.notifications.mandatoryNoticeTitle')}</div>
              <p>{t('sharedInbox.notifications.mandatoryNoticeBody')}</p>
            </div>
          </Notice>

          <Card className="space-y-5">
            <CardHeader
              title={t('sharedInbox.notifications.channelsHeading')}
              subtitle={t('sharedInbox.notifications.channelsSubtitle')}
            />

            <div className="divide-y divide-line">
              <div className="flex items-center justify-between gap-4 py-4 first:pt-0">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-ink">
                    <Icon name="bell" size={16} className="text-teal" />
                    <span>{t('sharedInbox.notifications.channelInAppTitle')}</span>
                  </div>
                  <p className="text-xs text-muted">
                    {t('sharedInbox.notifications.channelInAppDesc')}
                  </p>
                </div>
                <Switch
                  checked={prefsQuery.data.inApp}
                  disabled={updatePrefsMutation.isPending}
                  onChange={(checked) => updatePrefsMutation.mutate({ inApp: checked })}
                  label={t('sharedInbox.notifications.channelInAppTitle')}
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-4 last:pb-0">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-ink">
                    <Icon name="message" size={16} className="text-teal" />
                    <span>{t('sharedInbox.notifications.channelEmailTitle')}</span>
                  </div>
                  <p className="text-xs text-muted">
                    {t('sharedInbox.notifications.channelEmailDesc')}
                  </p>
                </div>
                <Switch
                  checked={prefsQuery.data.email}
                  disabled={updatePrefsMutation.isPending}
                  onChange={(checked) => updatePrefsMutation.mutate({ email: checked })}
                  label={t('sharedInbox.notifications.channelEmailTitle')}
                />
              </div>
            </div>
          </Card>

          <Card className="space-y-3 bg-surface-alt/50">
            <h3 className="text-sm font-bold text-ink">
              {t('sharedInbox.notifications.lockedCategoriesHeading')}
            </h3>
            <div className="flex flex-wrap gap-2">
              <Badge tone="orange">{t('sharedInbox.notifications.lockedSecurity')}</Badge>
              <Badge tone="orange">{t('sharedInbox.notifications.lockedPayments')}</Badge>
              <Badge tone="orange">{t('sharedInbox.notifications.lockedContracts')}</Badge>
              <Badge tone="orange">{t('sharedInbox.notifications.lockedClaimsReturns')}</Badge>
            </div>
          </Card>
        </div>
      ) : null}
    </AsyncStateView>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">
            {t('sharedInbox.notifications.title')}
          </h1>
          <p className="mt-1 text-xs text-muted">{t('sharedInbox.notifications.subtitle')}</p>
        </div>
        <Badge tone={unreadCount > 0 ? 'teal' : 'gray'}>
          {t('sharedInbox.notifications.unreadSummary', { count: unreadCount })}
        </Badge>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={(next) => setTab(next as 'list' | 'preferences')}
        ariaLabel={t('sharedInbox.notifications.title')}
        items={[
          {
            key: 'list',
            label: t('sharedInbox.notifications.tabList'),
            content: listPanel,
          },
          {
            key: 'preferences',
            label: t('sharedInbox.notifications.tabPreferences'),
            content: preferencesPanel,
          },
        ]}
      />
    </div>
  );
}
