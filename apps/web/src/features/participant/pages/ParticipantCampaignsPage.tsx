import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { AsyncStateView, Card, FormField, Pagination, Select } from '@/components/ui';

import { participantApi } from '../api';
import { CampaignCard } from '../components/CampaignCard';

type StatusFilter = '' | 'OPEN' | 'FULL' | 'EXPIRED' | 'CLOSED';
type SortKey = 'deadline_asc' | 'created_desc' | 'progress_desc' | 'min_entry_asc';

export default function ParticipantCampaignsPage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialStatus = (searchParams.get('status') ?? '') as StatusFilter;
  const initialSort = (searchParams.get('sort') ?? 'deadline_asc') as SortKey;

  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialStatus);
  const [sortBy, setSortBy] = useState<SortKey>(initialSort);
  const [page, setPage] = useState(1);
  const limit = 12;

  const campaignsQuery = useQuery({
    queryKey: ['participant', 'campaigns', statusFilter, sortBy, page],
    queryFn: ({ signal }) =>
      participantApi.listCampaigns(
        {
          page,
          limit,
          status: statusFilter || undefined,
          sort: sortBy,
        },
        signal,
      ),
  });

  const handleStatusChange = (next: StatusFilter) => {
    setStatusFilter(next);
    setPage(1);
    const sp = new URLSearchParams(searchParams);
    if (next) sp.set('status', next);
    else sp.delete('status');
    setSearchParams(sp, { replace: true });
  };

  const handleSortChange = (next: SortKey) => {
    setSortBy(next);
    setPage(1);
    const sp = new URLSearchParams(searchParams);
    sp.set('sort', next);
    setSearchParams(sp, { replace: true });
  };

  const items = campaignsQuery.data?.items ?? [];
  const totalPages = Math.max(1, Math.ceil((campaignsQuery.data?.total ?? 0) / limit));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('participant.campaigns.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('participant.campaigns.subtitle')}</p>
        </div>
      </div>

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label={t('participant.campaigns.filterStatusLabel')}>
            {(props) => (
              <Select
                {...props}
                value={statusFilter}
                onChange={(e) => handleStatusChange(e.target.value as StatusFilter)}
                options={[
                  { value: '', label: t('participant.campaigns.filterAll') },
                  { value: 'OPEN', label: t('participant.campaigns.filterOpen') },
                  { value: 'FULL', label: t('participant.campaigns.filterFull') },
                  { value: 'EXPIRED', label: t('participant.campaigns.filterExpired') },
                  { value: 'CLOSED', label: t('participant.campaigns.filterClosed') },
                ]}
              />
            )}
          </FormField>

          <FormField label={t('participant.campaigns.sortLabel')}>
            {(props) => (
              <Select
                {...props}
                value={sortBy}
                onChange={(e) => handleSortChange(e.target.value as SortKey)}
                options={[
                  { value: 'deadline_asc', label: t('participant.campaigns.sortDeadlineAsc') },
                  { value: 'created_desc', label: t('participant.campaigns.sortCreatedDesc') },
                  { value: 'progress_desc', label: t('participant.campaigns.sortProgressDesc') },
                  { value: 'min_entry_asc', label: t('participant.campaigns.sortMinEntryAsc') },
                ]}
              />
            )}
          </FormField>
        </div>
      </Card>

      <AsyncStateView
        isLoading={campaignsQuery.isLoading}
        error={campaignsQuery.error}
        isEmpty={items.length === 0}
        emptyTitle={t('participant.campaigns.emptyTitle')}
        onRetry={() => void campaignsQuery.refetch()}
      >
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <CampaignCard key={item.id} campaign={item} />
          ))}
        </div>
        <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
      </AsyncStateView>
    </div>
  );
}
