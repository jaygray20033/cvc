import { Currency, ORDER_STATUSES, type OrderStatusCode } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  AsyncStateView,
  Button,
  Card,
  FormField,
  Pagination,
  Select,
  StatusBadge,
  Table,
} from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';

import { buyerApi, type OrderSummaryItem } from '../api';

const PAGE_SIZE = 15;

export default function BuyerOrdersListPage() {
  const { t, i18n } = useTranslation();
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [page, setPage] = useState(1);

  const ordersQuery = useQuery({
    queryKey: ['buyer', 'orders', statusFilter, page],
    queryFn: ({ signal }) =>
      buyerApi.listOrders(
        {
          status: statusFilter ? (statusFilter as OrderStatusCode) : undefined,
          page,
          limit: PAGE_SIZE,
        },
        signal,
      ),
  });

  const totalPages = Math.max(1, Math.ceil((ordersQuery.data?.total ?? 0) / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('buyer.orders.listTitle')}</h1>
          <p className="mt-1 text-xs text-muted">{t('buyer.orders.listSubtitle')}</p>
        </div>
        <Link to="/app/buyer/rfqs/new">
          <Button icon="plus">{t('buyer.rfq.createCta')}</Button>
        </Link>
      </div>

      <Card className="max-w-xs">
        <FormField label={t('buyer.rfq.filterStatus')}>
          {(props) => (
            <Select
              {...props}
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              options={[
                { value: '', label: t('common.all') },
                ...ORDER_STATUSES.map((st) => ({ value: st, label: st })),
              ]}
            />
          )}
        </FormField>
      </Card>

      <AsyncStateView
        isLoading={ordersQuery.isLoading}
        error={ordersQuery.error}
        isEmpty={(ordersQuery.data?.items.length ?? 0) === 0}
        onRetry={() => void ordersQuery.refetch()}
      >
        <Table<OrderSummaryItem>
          rows={ordersQuery.data?.items ?? []}
          rowKey={(r) => r.id}
          pageSize={PAGE_SIZE}
          columns={[
            {
              key: 'orderNo',
              header: t('buyer.orders.colOrderNo'),
              sortValue: (r) => r.orderNo,
              render: (r) => <span className="font-mono font-bold">{r.orderNo}</span>,
            },
            {
              key: 'stage',
              header: t('buyer.orders.colStage'),
              render: (r) => (
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={r.status} />
                  {r.displayStage ? (
                    <span className="text-[11px] text-muted">
                      ({r.displayStage.index}/8 · {r.displayStage.label})
                    </span>
                  ) : null}
                </div>
              ),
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
              key: 'deposit',
              header: t('buyer.orders.colDeposit'),
              align: 'right',
              render: (r) => {
                const curr =
                  String(r.currency).toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND;
                return formatMoney(r.depositAmount, curr, i18n.language);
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
                <Link to={`/app/buyer/orders/${encodeURIComponent(r.id)}`}>
                  <Button size="sm" iconRight="arrow">
                    {t('buyer.orders.openDealRoom')}
                  </Button>
                </Link>
              ),
            },
          ]}
        />
        <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
      </AsyncStateView>
    </div>
  );
}
