import { Currency } from '@cvc/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  AsyncStateView,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Metric,
  StatusBadge,
  Stepper,
} from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import { buyerApi, type OrderSummaryItem } from '../api';

interface ActionTaskItem {
  key: string;
  label: string;
  to: string;
  status: string;
}

export default function BuyerOverviewPage() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();

  const ordersQuery = useQuery({
    queryKey: ['buyer', 'orders', 'overview'],
    queryFn: ({ signal }) => buyerApi.listOrders({ page: 1, limit: 20 }, signal),
  });

  const rfqsQuery = useQuery({
    queryKey: ['buyer', 'rfqs', 'overview'],
    queryFn: ({ signal }) => buyerApi.listRfqs({ page: 1, limit: 20 }, signal),
  });

  const notificationsQuery = useQuery({
    queryKey: ['buyer', 'notifications', 'overview'],
    queryFn: ({ signal }) => buyerApi.listNotifications({ page: 1, limit: 5 }, signal),
  });

  useRealtimeSubscription({
    onEvent: (event) => {
      if (event === 'notification.new' || event === 'order.status' || event === 'payment.status') {
        void queryClient.invalidateQueries({ queryKey: ['buyer'] });
      }
    },
  });

  const activeOrders = useMemo(
    () =>
      (ordersQuery.data?.items ?? []).filter(
        (o) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED',
      ),
    [ordersQuery.data?.items],
  );

  const pendingRfqs = useMemo(
    () => (rfqsQuery.data?.items ?? []).filter((r) => r.status === 'OPEN' || r.status === 'QUOTED'),
    [rfqsQuery.data?.items],
  );

  const actionTasks = useMemo<ActionTaskItem[]>(() => {
    const tasks: ActionTaskItem[] = [];

    for (const rfq of rfqsQuery.data?.items ?? []) {
      if (rfq.status === 'QUOTED') {
        tasks.push({
          key: `rfq-${rfq.id}`,
          label: t('buyer.overview.taskSelectQuote', { code: rfq.requestNo }),
          to: `/app/buyer/rfqs/${encodeURIComponent(rfq.id)}`,
          status: rfq.status,
        });
      }
    }

    const orderTaskFor = (order: OrderSummaryItem): ActionTaskItem | null => {
      switch (order.status) {
        case 'NEGOTIATING':
          return {
            key: `ord-neg-${order.id}`,
            label: t('buyer.overview.taskNegotiate', { code: order.orderNo }),
            to: `/app/buyer/orders/${encodeURIComponent(order.id)}?tab=deal`,
            status: order.status,
          };
        case 'SAMPLING':
          return {
            key: `ord-smp-${order.id}`,
            label: t('buyer.overview.taskApproveSample', { code: order.orderNo }),
            to: `/app/buyer/orders/${encodeURIComponent(order.id)}?tab=samples`,
            status: order.status,
          };
        case 'CONTRACT':
          return {
            key: `ord-ctr-${order.id}`,
            label: t('buyer.overview.taskSignContract', { code: order.orderNo }),
            to: `/app/buyer/orders/${encodeURIComponent(order.id)}?tab=contract`,
            status: order.status,
          };
        case 'DEPOSIT':
          return {
            key: `ord-dep-${order.id}`,
            label: t('buyer.overview.taskPayDeposit', { code: order.orderNo }),
            to: `/app/buyer/orders/${encodeURIComponent(order.id)}?tab=payments`,
            status: order.status,
          };
        case 'FINAL_PAYMENT':
          return {
            key: `ord-fin-${order.id}`,
            label: t('buyer.overview.taskPayFinal', { code: order.orderNo }),
            to: `/app/buyer/orders/${encodeURIComponent(order.id)}?tab=payments`,
            status: order.status,
          };
        case 'SHIPPING':
          return {
            key: `ord-shp-${order.id}`,
            label: t('buyer.overview.taskConfirmReceipt', { code: order.orderNo }),
            to: `/app/buyer/orders/${encodeURIComponent(order.id)}?tab=shipping`,
            status: order.status,
          };
        default:
          return null;
      }
    };

    for (const order of activeOrders) {
      const task = orderTaskFor(order);
      if (task) tasks.push(task);
    }

    return tasks;
  }, [activeOrders, rfqsQuery.data?.items, t]);

  const unreadCount = useMemo(() => {
    if (typeof notificationsQuery.data?.unreadCount === 'number') {
      return notificationsQuery.data.unreadCount;
    }
    return (notificationsQuery.data?.items ?? []).filter((n) => !n.readAt).length;
  }, [notificationsQuery.data]);

  const isLoading = ordersQuery.isLoading || rfqsQuery.isLoading || notificationsQuery.isLoading;
  const combinedError = ordersQuery.error ?? rfqsQuery.error ?? notificationsQuery.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('buyer.overview.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('buyer.overview.subtitle')}</p>
        </div>
        <Link to="/app/buyer/rfqs/new">
          <Button icon="plus" iconRight="arrow">
            {t('buyer.overview.newRfqCta')}
          </Button>
        </Link>
      </div>

      <AsyncStateView
        isLoading={isLoading}
        error={combinedError}
        onRetry={() => {
          void ordersQuery.refetch();
          void rfqsQuery.refetch();
          void notificationsQuery.refetch();
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Link to="/app/buyer/orders" className="block">
            <Metric
              label={t('buyer.overview.metricActiveOrders')}
              value={activeOrders.length}
              icon="truck"
              className="transition hover:border-teal"
            />
          </Link>
          <Link to="/app/buyer/rfqs" className="block">
            <Metric
              label={t('buyer.overview.metricPendingRfqs')}
              value={pendingRfqs.length}
              icon="file"
              className="transition hover:border-teal"
            />
          </Link>
          <a href="#buyer-action-queue" className="block">
            <Metric
              label={t('buyer.overview.metricPendingTasks')}
              value={actionTasks.length}
              icon="check"
              className="transition hover:border-teal"
            />
          </a>
          <Link to="/app/buyer/notifications" className="block">
            <Metric
              label={t('buyer.overview.metricUnreadNotifications')}
              value={unreadCount}
              icon="bell"
              className="transition hover:border-teal"
            />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Action items */}
          <Card id="buyer-action-queue" className="lg:col-span-7">
            <CardHeader title={t('buyer.overview.tasksHeading')} />
            {actionTasks.length > 0 ? (
              <ul className="divide-y divide-line">
                {actionTasks.map((task) => (
                  <li
                    key={task.key}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex items-center gap-2.5">
                      <StatusBadge status={task.status} />
                      <span className="text-xs font-semibold text-ink">{task.label}</span>
                    </div>
                    <Link to={task.to}>
                      <Button size="sm" variant="secondary" iconRight="arrow">
                        {t('buyer.overview.openAction')}
                      </Button>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={t('buyer.overview.tasksEmpty')} />
            )}
          </Card>

          {/* Latest notifications */}
          <Card className="lg:col-span-5">
            <CardHeader
              title={t('buyer.overview.notificationsHeading')}
              actions={
                <Link
                  to="/app/buyer/notifications"
                  className="text-xs font-bold text-teal hover:underline"
                >
                  {t('buyer.overview.notificationsViewAll')} →
                </Link>
              }
            />
            {(notificationsQuery.data?.items.length ?? 0) > 0 ? (
              <ul className="divide-y divide-line text-xs">
                {(notificationsQuery.data?.items ?? []).slice(0, 5).map((notif) => (
                  <li key={notif.id} className="space-y-1 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-ink">{notif.title}</span>
                      <span className="text-[11px] text-muted">
                        {formatDateTime(notif.createdAt, i18n.language)}
                      </span>
                    </div>
                    <p className="text-muted">{notif.body}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">{t('buyer.notificationsPage.empty')}</p>
            )}
          </Card>
        </div>

        {/* Active orders with 8-stage stepper */}
        <Card>
          <CardHeader
            title={t('buyer.overview.stagesHeading')}
            actions={
              <Link to="/app/buyer/orders" className="text-xs font-bold text-teal hover:underline">
                {t('nav.orders')} →
              </Link>
            }
          />
          {activeOrders.length > 0 ? (
            <div className="space-y-4">
              {activeOrders.slice(0, 5).map((order) => {
                const currency =
                  String(order.currency).toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND;
                return (
                  <div
                    key={order.id}
                    className="rounded-lg border border-line bg-surface-alt/30 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-sm font-extrabold text-ink">
                          {order.orderNo}
                        </span>
                        <StatusBadge status={order.status} />
                        <span className="text-xs font-semibold text-muted">
                          {formatMoney(order.totalAmount, currency, i18n.language)}
                        </span>
                      </div>
                      <Link to={`/app/buyer/orders/${encodeURIComponent(order.id)}`}>
                        <Button size="sm" iconRight="arrow">
                          {t('buyer.orders.openDealRoom')}
                        </Button>
                      </Link>
                    </div>
                    <Stepper
                      steps={order.stepper}
                      ariaLabel={`${order.orderNo} — ${t('buyer.stepper.heading')}`}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState title={t('buyer.overview.stagesEmpty')} />
          )}
        </Card>

        {/* Recent RFQs */}
        <Card>
          <CardHeader
            title={t('buyer.overview.rfqsHeading')}
            actions={
              <Link to="/app/buyer/rfqs" className="text-xs font-bold text-teal hover:underline">
                {t('buyer.overview.rfqsViewAll')} →
              </Link>
            }
          />
          {(rfqsQuery.data?.items.length ?? 0) > 0 ? (
            <ul className="divide-y divide-line text-xs">
              {(rfqsQuery.data?.items ?? []).slice(0, 5).map((rfq) => (
                <li
                  key={rfq.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-ink">{rfq.requestNo}</span>
                      <StatusBadge status={rfq.status} />
                    </div>
                    <div className="mt-0.5 text-muted">
                      {rfq.title} · {rfq.quantity}
                    </div>
                  </div>
                  <Link to={`/app/buyer/rfqs/${encodeURIComponent(rfq.id)}`}>
                    <Button size="sm" variant="secondary">
                      {t('buyer.rfq.viewAndCompare')}
                    </Button>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={t('common.noResults')} />
          )}
        </Card>
      </AsyncStateView>
    </div>
  );
}
