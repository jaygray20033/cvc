import { Currency } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { AsyncStateView, Button, EmptyState, StatusBadge, Table } from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';

import { buyerApi, type OrderSummaryItem } from '../api';

export default function BuyerInventoryPage() {
  const { t, i18n } = useTranslation();

  const ordersQuery = useQuery({
    queryKey: ['buyer', 'orders', 'inventory'],
    queryFn: ({ signal }) => buyerApi.listOrders({ page: 1, limit: 50 }, signal),
  });

  const deliveredLots = useMemo(
    () =>
      (ordersQuery.data?.items ?? []).filter(
        (o) => o.status === 'RECEIVED' || o.status === 'COMPLETED',
      ),
    [ordersQuery.data?.items],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('buyer.inventory.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('buyer.inventory.subtitle')}</p>
        </div>
        <Link to="/app/buyer/rfqs/new">
          <Button icon="plus">{t('buyer.rfq.createCta')}</Button>
        </Link>
      </div>

      <AsyncStateView
        isLoading={ordersQuery.isLoading}
        error={ordersQuery.error}
        onRetry={() => void ordersQuery.refetch()}
      >
        {deliveredLots.length === 0 ? (
          <EmptyState
            title={t('buyer.inventory.emptyTitle')}
            description={t('buyer.inventory.emptyBody')}
            action={
              <Link to="/app/buyer/rfqs/new">
                <Button iconRight="arrow">{t('buyer.rfq.createCta')}</Button>
              </Link>
            }
          />
        ) : (
          <Table<OrderSummaryItem>
            rows={deliveredLots}
            rowKey={(r) => r.id}
            columns={[
              {
                key: 'orderNo',
                header: t('buyer.orders.colOrderNo'),
                sortValue: (r) => r.orderNo,
                render: (r) => <span className="font-mono font-bold">{r.orderNo}</span>,
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => <StatusBadge status={r.status} />,
              },
              {
                key: 'total',
                header: t('buyer.orders.colTotal'),
                align: 'right',
                render: (r) => {
                  const curr =
                    String(r.currency).toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND;
                  return formatMoney(r.totalAmount, curr, i18n.language);
                },
              },
              {
                key: 'updatedAt',
                header: t('buyer.orders.colUpdated'),
                render: (r) => formatDateTime(r.updatedAt, i18n.language),
              },
              {
                key: 'actions',
                header: t('common.actions'),
                align: 'right',
                render: (r) => (
                  <div className="inline-flex flex-wrap gap-2">
                    <Link
                      to={`/app/buyer/rfqs/new?title=${encodeURIComponent(`Reorder ${r.orderNo}`)}`}
                    >
                      <Button size="sm">{t('buyer.inventory.reorderAction')}</Button>
                    </Link>
                    <Link to={`/app/buyer/orders/${encodeURIComponent(r.id)}`}>
                      <Button size="sm" variant="secondary">
                        {t('buyer.inventory.viewOrderAction')}
                      </Button>
                    </Link>
                  </div>
                ),
              },
            ]}
          />
        )}
      </AsyncStateView>
    </div>
  );
}
