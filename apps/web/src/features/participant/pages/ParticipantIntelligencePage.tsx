import { Currency } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Button,
  Card,
  Chart,
  DatePicker,
  EmptyState,
  FormField,
  Input,
  Metric,
  Notice,
} from '@/components/ui';
import { formatMoney } from '@/lib/format';

import { participantApi } from '../api';

export default function ParticipantIntelligencePage() {
  const { t, i18n } = useTranslation();

  const [skuInput, setSkuInput] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [appliedFilters, setAppliedFilters] = useState<{
    sku?: string;
    from?: string;
    to?: string;
  }>({});

  const intelQuery = useQuery({
    queryKey: ['participant', 'intelligence', appliedFilters],
    queryFn: ({ signal }) =>
      participantApi.getMarketIntelligence(
        {
          sku: appliedFilters.sku,
          from: appliedFilters.from ? new Date(appliedFilters.from).toISOString() : undefined,
          to: appliedFilters.to ? new Date(appliedFilters.to).toISOString() : undefined,
        },
        signal,
      ),
  });

  const handleApply = () => {
    setAppliedFilters({
      sku: skuInput.trim() || undefined,
      from: fromDate || undefined,
      to: toDate || undefined,
    });
  };

  const report = intelQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('participant.intelligence.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('participant.intelligence.subtitle')}</p>
      </div>

      <Card className="p-4">
        <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-4">
          <FormField label={t('participant.intelligence.skuFilterLabel')}>
            {(props) => (
              <Input
                {...props}
                value={skuInput}
                placeholder={t('participant.intelligence.skuPlaceholder')}
                onChange={(e) => setSkuInput(e.target.value)}
              />
            )}
          </FormField>

          <FormField label={t('participant.intelligence.fromDateLabel')}>
            {(props) => (
              <DatePicker
                {...props}
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            )}
          </FormField>

          <FormField label={t('participant.intelligence.toDateLabel')}>
            {(props) => (
              <DatePicker {...props} value={toDate} onChange={(e) => setToDate(e.target.value)} />
            )}
          </FormField>

          <div>
            <Button className="w-full" onClick={handleApply}>
              {t('participant.intelligence.applyFilter')}
            </Button>
          </div>
        </div>
      </Card>

      <AsyncStateView
        isLoading={intelQuery.isLoading}
        error={intelQuery.error}
        onRetry={() => void intelQuery.refetch()}
      >
        {report ? (
          <div className="space-y-6">
            <Notice variant="info">{report.disclaimer}</Notice>

            {/* F37 DoD: Explicit empty state with ZERO invented numbers when hasData === false */}
            {!report.hasData || !report.totals ? (
              <EmptyState
                title={t('participant.intelligence.emptyDataTitle')}
                description={
                  report.emptyState?.message ?? t('participant.intelligence.emptyDataBody')
                }
              />
            ) : (
              <div className="space-y-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Metric
                    label={t('participant.intelligence.metricUnitsSold')}
                    value={report.totals.unitsSold.toLocaleString(i18n.language)}
                  />
                  <Metric
                    label={t('participant.intelligence.metricRevenue')}
                    value={formatMoney(report.totals.revenue, Currency.VND, i18n.language)}
                  />
                  <Metric
                    label={t('participant.intelligence.metricDailyVelocity')}
                    value={String(report.totals.dailyVelocity)}
                  />
                  <Metric
                    label={t('participant.intelligence.metricActiveStores')}
                    value={String(report.totals.storeCount)}
                  />
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                  {report.bySku.length > 0 ? (
                    <Card>
                      <Chart
                        title={t('participant.intelligence.chartBySkuTitle')}
                        data={report.bySku.slice(0, 8).map((r) => ({
                          label: r.sku,
                          value: r.unitsSold,
                        }))}
                      />
                    </Card>
                  ) : null}

                  {report.byRegion.length > 0 ? (
                    <Card>
                      <Chart
                        title={t('participant.intelligence.chartByRegionTitle')}
                        data={report.byRegion.slice(0, 8).map((r) => ({
                          label: r.region,
                          value: r.unitsSold,
                        }))}
                      />
                    </Card>
                  ) : null}

                  {report.byStore.length > 0 ? (
                    <Card>
                      <Chart
                        title={t('participant.intelligence.chartByStoreTitle')}
                        data={report.byStore.slice(0, 8).map((r) => ({
                          label: r.storeName,
                          value: r.unitsSold,
                        }))}
                      />
                    </Card>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}
