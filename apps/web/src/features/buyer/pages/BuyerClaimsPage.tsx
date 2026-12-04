import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Card, FormField, Pagination, Select } from '@/components/ui';

import { buyerApi } from '../api';
import { ClaimItemCard } from '../components/OrderClaimsPanel';

const PAGE_SIZE = 10;

const CLAIM_STATUS_OPTIONS = [
  'OPEN',
  'PROPOSED',
  'RESOLUTION_CHOSEN',
  'TOPUP_PENDING',
  'TOPUP_CONFIRMED',
  'RETURN_SENT',
  'RETURN_RECEIVED',
  'REFUND_EXECUTED',
  'REFUND_CONFIRMED',
  'CLOSED',
  'REJECTED',
  'WITHDRAWN',
] as const;

export default function BuyerClaimsPage() {
  const { t } = useTranslation();
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  const claimsQuery = useQuery({
    queryKey: ['buyer', 'claims', statusFilter, page],
    queryFn: ({ signal }) =>
      buyerApi.listMyClaims(
        {
          status: statusFilter || undefined,
          page,
          limit: PAGE_SIZE,
        },
        signal,
      ),
  });

  const totalPages = Math.max(1, Math.ceil((claimsQuery.data?.total ?? 0) / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('buyer.claims.pageTitle')}</h1>
        <p className="mt-1 text-xs text-muted">{t('buyer.claims.pageSubtitle')}</p>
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
                ...CLAIM_STATUS_OPTIONS.map((st) => ({ value: st, label: st })),
              ]}
            />
          )}
        </FormField>
      </Card>

      <AsyncStateView
        isLoading={claimsQuery.isLoading}
        error={claimsQuery.error}
        isEmpty={(claimsQuery.data?.items.length ?? 0) === 0}
        emptyTitle={t('buyer.claims.emptyClaims')}
        onRetry={() => void claimsQuery.refetch()}
      >
        <div className="space-y-4">
          {(claimsQuery.data?.items ?? []).map((claim) => (
            <ClaimItemCard key={claim.id} claim={claim} showOrderLink />
          ))}
        </div>
        <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
      </AsyncStateView>
    </div>
  );
}
