import { Currency } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  AsyncStateView,
  Button,
  Card,
  EmptyState,
  Pagination,
  StatusBadge,
  Table,
} from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';

import { supplierApi } from '../api';

const PAGE_SIZE = 15;

export default function SupplierOrdersPage() {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(1);

  const ordersQuery = useQuery({
    queryKey: ['supplier', 'orders', page],
    queryFn: ({ signal }) => supplierApi.listOrders({ page, limit: PAGE_SIZE }, signal),
  });

  const items = ordersQuery.data?.items ?? [];
  const total = ordersQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('supplier.orders.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('supplier.orders.subtitle')}</p>
      </div>

      <Card>
        <AsyncStateView
          isLoading={ordersQuery.isLoading}
          error={ordersQuery.error}
          isEmpty={items.length === 0}
          emptyTitle={t('supplier.orders.emptyTitle')}
          onRetry={() => void ordersQuery.refetch()}
        >
          {items.length === 0 ? (
            <EmptyState title={t('supplier.orders.emptyTitle')} />
          ) : (
            <div className="space-y-4">
              <Table
                rowKey={(r) => r.id}
                rows={items}
                columns={[
                  {
                    key: 'no',
                    header: 'Order No.',
                    render: (r) => (
                      <span className="font-mono font-bold text-ink">{r.orderNo}</span>
                    ),
                  },
                  {
                    key: 'amount',
                    header: 'Total',
                    align: 'right',
                    render: (r) =>
                      formatMoney(
                        Number(r.totalAmount),
                        r.currency === 'CNY' ? Currency.CNY : Currency.VND,
                        i18n.language,
                      ),
                  },
                  {
                    key: 'status',
                    header: t('common.status'),
                    render: (r) => <StatusBadge status={r.status} />,
                  },
                  {
                    key: 'created',
                    header: 'Created',
                    render: (r) => formatDateTime(r.createdAt, i18n.language),
                  },
                  {
                    key: 'actions',
                    header: t('common.actions'),
                    align: 'right',
                    render: (r) => (
                      <Link to={`/app/supplier/orders/${encodeURIComponent(r.id)}`}>
                        <Button size="sm" iconRight="arrow">
                          {t('retailer.store.openActionDrawer')}
                        </Button>
                      </Link>
                    ),
                  },
                ]}
              />
              <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
            </div>
          )}
        </AsyncStateView>
      </Card>
    </div>
  );
}
