import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReportDownload } from '@/components/ReportDownload';
import {
  AsyncStateView,
  Button,
  Card,
  CardHeader,
  DatePicker,
  FormField,
  Metric,
  Notice,
  StatusBadge,
  useToast,
} from '@/components/ui';
import type { ReportExportItem } from '@/features/participant/api';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import { staffApi } from '../api';

export default function StaffReportsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportError, setExportError] = useState<ApiClientError | null>(null);

  const reportQuery = useQuery({
    queryKey: ['staff', 'sales-report', fromDate, toDate],
    queryFn: ({ signal }) =>
      staffApi.getSalesReport(
        {
          from: fromDate ? new Date(fromDate).toISOString() : undefined,
          to: toDate ? new Date(toDate).toISOString() : undefined,
        },
        signal,
      ),
  });

  const exportsQuery = useQuery({
    queryKey: ['staff', 'report-exports'],
    queryFn: ({ signal }) =>
      apiRequest<ReportExportItem[] | { items: ReportExportItem[] }>('/api/v1/reports/exports', {
        signal,
      }),
  });

  const exportMutation = useMutation({
    mutationFn: (format: 'xlsx' | 'pdf') =>
      staffApi.exportSalesReport({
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
      if (err instanceof ApiClientError) setExportError(err);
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
          <h1 className="text-2xl font-extrabold text-ink">{t('nav.reports')}</h1>
          <p className="mt-1 text-xs text-muted">{t('staff.sales.subtitle')}</p>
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

      {exportError ? <Notice variant="danger">{exportError.message}</Notice> : null}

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
                <Metric key={item.key} label={item.label} value={String(item.value ?? '0')} />
              ))}
            </div>

            {report.sections.map((sec) => (
              <Card key={sec.key} className="space-y-4">
                <CardHeader title={sec.title} />
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-line bg-surface-alt text-[11px] font-semibold text-muted">
                        {sec.columns.map((col) => (
                          <th key={col.key} className="px-3.5 py-2.5">
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sec.rows.map((row, idx) => (
                        <tr key={idx} className="border-b border-line/60">
                          {sec.columns.map((col) => (
                            <td key={col.key} className="px-3.5 py-2.5 text-ink">
                              {String(row[col.key] ?? '—')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ))}
          </div>
        ) : null}
      </AsyncStateView>

      {exportsList.length > 0 ? (
        <Card className="space-y-3">
          <CardHeader title={t('buyer.reports.exportsHistoryHeading')} />
          <div className="space-y-2 text-xs">
            {exportsList.slice(0, 8).map((ex) => (
              <div
                key={ex.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2.5 [overflow-wrap:anywhere]"
              >
                <span className="font-mono font-bold">{ex.fileName}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <span>{formatDateTime(ex.createdAt, i18n.language)}</span>
                  <StatusBadge status={ex.status} />
                  {ex.status === 'READY' && ex.downloadUrl ? <ReportDownload id={ex.id} /> : null}
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
