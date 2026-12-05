import { Currency } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Chart,
  DatePicker,
  FormField,
  Metric,
} from '@/components/ui';
import { formatMoney } from '@/lib/format';

import { adminApi } from '../api';

export default function AdminDashboardPage() {
  const { t, i18n } = useTranslation();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const dashboardQuery = useQuery({
    queryKey: ['admin', 'dashboard', fromDate, toDate],
    queryFn: ({ signal }) =>
      adminApi.getDashboard(
        {
          from: fromDate ? new Date(fromDate).toISOString() : undefined,
          to: toDate ? new Date(toDate).toISOString() : undefined,
        },
        signal,
      ),
  });

  const data = dashboardQuery.data;

  const alertLabelFor = (key: string): string => {
    switch (key) {
      case 'ledgerMismatch':
        return t('admin.dashboard.alertLedgerMismatch');
      case 'overdueProofs':
        return t('admin.dashboard.alertOverdueProofs');
      case 'deadLetterJobs':
        return t('admin.dashboard.alertDeadLetterJobs');
      case 'pendingKyc':
        return t('admin.dashboard.alertPendingKyc');
      case 'overdueOrders':
        return t('admin.dashboard.alertOverdueOrders');
      case 'inventoryDiscrepancy':
        return t('admin.dashboard.alertInventoryDiscrepancy');
      default:
        return key;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('admin.dashboard.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('admin.dashboard.subtitle')}</p>
        </div>

        <div className="flex flex-wrap gap-3">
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
        </div>
      </div>

      <AsyncStateView
        isLoading={dashboardQuery.isLoading}
        error={dashboardQuery.error}
        onRetry={() => void dashboardQuery.refetch()}
      >
        {data ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Metric
                label={t('admin.dashboard.kpiFeeRevenue')}
                value={formatMoney(data.kpis.feeRevenue, Currency.VND, i18n.language)}
              />
              <Metric
                label={t('admin.dashboard.kpiActiveCampaigns')}
                value={String(data.kpis.activeCampaigns)}
              />
              <Metric
                label={t('admin.dashboard.kpiPendingRfqs')}
                value={String(data.kpis.pendingRfqs)}
              />
              <Metric
                label={t('admin.dashboard.kpiOverdueOrders')}
                value={String(data.kpis.overdueOrders)}
              />
              <Metric
                label={t('admin.dashboard.kpiMoneyIn')}
                value={formatMoney(data.kpis.moneyIn, Currency.VND, i18n.language)}
              />
              <Metric
                label={t('admin.dashboard.kpiMoneyOut')}
                value={formatMoney(data.kpis.moneyOut, Currency.VND, i18n.language)}
              />
              <Metric
                label={t('admin.dashboard.kpiMoneyHeld')}
                value={formatMoney(data.kpis.moneyHeld, Currency.VND, i18n.language)}
              />
            </div>

            <Card className="space-y-4">
              <CardHeader title={t('admin.dashboard.alertsHeading')} />
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {data.alerts.map((alert) => {
                  const tone =
                    alert.severity === 'critical'
                      ? 'red'
                      : alert.severity === 'warning'
                        ? 'orange'
                        : 'teal';
                  return (
                    <div
                      key={alert.key}
                      data-testid={`dashboard-alert-${alert.key}`}
                      className="flex flex-col justify-between gap-3 rounded-md border border-line bg-surface-alt/40 p-3.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-bold text-ink">{alertLabelFor(alert.key)}</span>
                        <Badge tone={tone}>{String(alert.count)}</Badge>
                      </div>
                      <div>
                        <Link to={alert.targetPath}>
                          <Button size="sm" variant="secondary" iconRight="arrow">
                            {t('admin.dashboard.goToQueueAction')}
                          </Button>
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            {data.series.length > 0 ? (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <Card>
                  <Chart
                    title={t('admin.dashboard.chartRevenueTitle')}
                    kind="line"
                    data={data.series.slice(-10).map((s) => ({
                      label: s.bucket.slice(5),
                      value: Math.max(0, s.feeRevenue),
                    }))}
                  />
                </Card>
                <Card>
                  <Chart
                    title={t('admin.dashboard.chartOrdersTitle')}
                    kind="bar"
                    data={data.series.slice(-10).map((s) => ({
                      label: s.bucket.slice(5),
                      value: s.ordersCount,
                    }))}
                  />
                </Card>
              </div>
            ) : null}
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}
