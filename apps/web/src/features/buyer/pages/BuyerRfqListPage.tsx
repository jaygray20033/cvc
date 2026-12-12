import { Currency } from '@cvc/shared';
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
import { formatDate, formatMoney } from '@/lib/format';

import { buyerApi, type SourcingRequestItem, type SourcingRequestStatus } from '../api';

const PAGE_SIZE = 15;

export default function BuyerRfqListPage() {
  const { t, i18n } = useTranslation();
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [page, setPage] = useState(1);

  const rfqsQuery = useQuery({
    queryKey: ['buyer', 'rfqs', statusFilter, page],
    queryFn: ({ signal }) =>
      buyerApi.listRfqs(
        {
          status: statusFilter ? (statusFilter as SourcingRequestStatus) : undefined,
          page,
          limit: PAGE_SIZE,
        },
        signal,
      ),
  });

  const totalPages = Math.max(1, Math.ceil((rfqsQuery.data?.total ?? 0) / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('buyer.rfq.listTitle')}</h1>
          <p className="mt-1 text-xs text-muted">{t('buyer.rfq.listSubtitle')}</p>
        </div>
        <Link to="/app/buyer/rfqs/new">
          <Button icon="plus" iconRight="arrow">
            {t('buyer.rfq.createCta')}
          </Button>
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
                { value: 'OPEN', label: 'OPEN' },
                { value: 'QUOTED', label: 'QUOTED' },
                { value: 'SELECTED', label: 'SELECTED' },
                { value: 'CONVERTED', label: 'CONVERTED' },
                { value: 'EXPIRED', label: 'EXPIRED' },
                { value: 'CANCELLED', label: 'CANCELLED' },
              ]}
            />
          )}
        </FormField>
      </Card>

      <AsyncStateView
        isLoading={rfqsQuery.isLoading}
        error={rfqsQuery.error}
        isEmpty={(rfqsQuery.data?.items.length ?? 0) === 0}
        onRetry={() => void rfqsQuery.refetch()}
      >
        <Table<SourcingRequestItem>
          rows={rfqsQuery.data?.items ?? []}
          rowKey={(row) => row.id}
          pageSize={PAGE_SIZE}
          columns={[
            {
              key: 'requestNo',
              header: t('buyer.rfq.colRequestNo'),
              sortValue: (r) => r.requestNo,
              render: (r) => <span className="font-mono font-bold">{r.requestNo}</span>,
            },
            {
              key: 'title',
              header: t('buyer.rfq.colTitle'),
              sortValue: (r) => r.title,
              render: (r) => <span className="font-semibold">{r.title}</span>,
            },
            {
              key: 'quantity',
              header: t('buyer.rfq.colQuantity'),
              align: 'right',
              sortValue: (r) => r.quantity ?? 0,
              render: (r) => {
                if (r.quantity === null || r.quantity === undefined) {
                  return (
                    <span className="text-muted">
                      {r.quantityUndetermined
                        ? t('buyer.rfq.form4.quantityUndeterminedShort')
                        : '—'}
                    </span>
                  );
                }
                return (
                  <span>
                    {r.quantity.toLocaleString(i18n.language)}
                    {r.quantityUnit ? ` ${r.quantityUnit}` : ''}
                  </span>
                );
              },
            },
            {
              key: 'targetPrice',
              header: t('buyer.rfq.colTargetPrice'),
              align: 'right',
              render: (r) => {
                if (r.targetPrice === null || r.targetPrice === undefined) return '—';
                const curr =
                  String(r.currency).toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND;
                return formatMoney(r.targetPrice, curr, i18n.language);
              },
            },
            {
              key: 'expiresAt',
              header: t('buyer.rfq.colDeadline'),
              render: (r) => (r.expiresAt ? formatDate(r.expiresAt, i18n.language) : '—'),
            },
            {
              key: 'status',
              header: t('buyer.rfq.colStatus'),
              render: (r) => <StatusBadge status={r.status} />,
            },
            {
              key: 'actions',
              header: t('common.actions'),
              align: 'right',
              render: (r) => (
                <Link to={`/app/buyer/rfqs/${encodeURIComponent(r.id)}`}>
                  <Button size="sm" variant="secondary">
                    {t('buyer.rfq.viewAndCompare')}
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
