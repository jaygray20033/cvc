import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Button,
  Card,
  CardHeader,
  DatePicker,
  EmptyState,
  FormField,
  Metric,
  Notice,
  StatusBadge,
  Tabs,
  useToast,
} from '@/components/ui';
import type { ReportExportItem } from '@/features/participant/api';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import { adminApi } from '../api';

type AdminReportTab = 'admin-overview' | 'admin-finance' | 'admin-operations' | 'admin-sales';

export default function AdminReportsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab = (searchParams.get('tab') as AdminReportTab) ?? 'admin-overview';
  const setTab = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);

  const reportQuery = useQuery({
    queryKey: ['admin', 'report-hub', tab, fromDate, toDate],
    queryFn: ({ signal }) =>
      adminApi.getAdminReport(
        tab,
        {
          from: fromDate ? new Date(fromDate).toISOString() : undefined,
          to: toDate ? new Date(toDate).toISOString() : undefined,
        },
        signal,
      ),
  });

  const exportsQuery = useQuery({
    queryKey: ['admin', 'report-exports'],
    queryFn: ({ signal }) =>
      apiRequest<ReportExportItem[] | { items: ReportExportItem[] }>('/api/v1/reports/exports', {
        signal,
      }),
  });

  const exportMutation = useMutation({
    mutationFn: (format: 'xlsx' | 'pdf') =>
      adminApi.exportAdminReport(tab, {
        format,
        from: fromDate ? new Date(fromDate).toISOString() : undefined,
        to: toDate ? new Date(toDate).toISOString() : undefined,
      }),
    onSuccess: () => {
      setExportError(null);
      pushToast(t('buyer.reports.exportQueuedToast'));
      void exportsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setExportError(err.message);
    },
  });

  const exportsList: ReportExportItem[] = Array.isArray(exportsQuery.data)
    ? exportsQuery.data
    : (exportsQuery.data?.items ?? []);

  const report = reportQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('admin.reports.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('admin.reports.subtitle')}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            loading={exportMutation.isPending}
            onClick={() => exportMutation.mutate('xlsx')}
          >
            {t('retailer.reports.exportXlsx')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={exportMutation.isPending}
            onClick={() => exportMutation.mutate('pdf')}
          >
            {t('retailer.reports.exportPdf')}
          </Button>
        </div>
      </div>

      {exportError ? <Notice variant="danger">{exportError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'admin-overview', label: t('admin.reports.tabOverview') },
          { key: 'admin-finance', label: t('admin.reports.tabFinance') },
          { key: 'admin-operations', label: t('admin.reports.tabOperations') },
          { key: 'admin-sales', label: t('admin.reports.tabSales') },
        ]}
      />

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
      </Card>

      <AsyncStateView
        isLoading={reportQuery.isLoading}
        error={reportQuery.error}
        onRetry={() => void reportQuery.refetch()}
      >
        {report ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {report.summary.map((item) => (
                <Metric
                  key={item.key}
                  label={item.label}
                  value={item.value !== null ? String(item.value) : '0'}
                />
              ))}
            </div>

            {report.sections.map((sec) => (
              <Card key={sec.key} className="space-y-4">
                <CardHeader title={sec.title} />
                {sec.rows.length === 0 ? (
                  <EmptyState title={t('common.noResults')} />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-line text-[11px] font-semibold text-muted">
                          {sec.columns.map((col) => (
                            <th key={col.key} className="py-2 pr-3">
                              {col.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sec.rows.map((row, idx) => (
                          <tr key={idx} className="border-t border-line/60">
                            {sec.columns.map((col) => (
                              <td key={col.key} className="py-2.5 pr-3 text-ink">
                                {row[col.key] !== null && row[col.key] !== undefined
                                  ? String(row[col.key])
                                  : '-'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            ))}
          </div>
        ) : null}
      </AsyncStateView>

      <Card className="space-y-4">
        <CardHeader title={t('buyer.reports.exportsHeading')} />
        {exportsList.length === 0 ? (
          <p className="text-xs text-muted">{t('buyer.reports.exportsEmpty')}</p>
        ) : (
          <div className="space-y-2 text-xs">
            {exportsList.map((ex) => (
              <div
                key={ex.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-3"
              >
                <div>
                  <div className="font-bold text-ink">{ex.fileName}</div>
                  <div className="text-[11px] text-muted">
                    {formatDateTime(ex.createdAt, i18n.language)}
                  </div>
                </div>
                <StatusBadge status={ex.status} />
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
