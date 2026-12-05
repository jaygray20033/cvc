import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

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
  useToast,
} from '@/components/ui';
import type { HubReportPayload, ReportExportItem } from '@/features/participant/api';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

export default function SupplierReportsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportError, setExportError] = useState<ApiClientError | null>(null);

  const reportQuery = useQuery({
    queryKey: ['supplier', 'report-hub', fromDate, toDate],
    queryFn: ({ signal }) => {
      const sp = new URLSearchParams();
      if (fromDate) sp.set('from', new Date(fromDate).toISOString());
      if (toDate) sp.set('to', new Date(toDate).toISOString());
      const q = sp.toString();
      return apiRequest<HubReportPayload>(`/api/v1/reports/supplier${q ? `?${q}` : ''}`, {
        signal,
      });
    },
  });

  const exportsQuery = useQuery({
    queryKey: ['supplier', 'report-exports'],
    queryFn: ({ signal }) =>
      apiRequest<ReportExportItem[] | { items: ReportExportItem[] }>('/api/v1/reports/exports', {
        signal,
      }),
  });

  const exportMutation = useMutation({
    mutationFn: (format: 'xlsx' | 'pdf') =>
      apiRequest<ReportExportItem>('/api/v1/reports/supplier/export', {
        method: 'POST',
        body: {
          format,
          ...(fromDate ? { from: new Date(fromDate).toISOString() } : {}),
          ...(toDate ? { to: new Date(toDate).toISOString() } : {}),
        },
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
          <h1 className="text-2xl font-extrabold text-ink">{t('supplier.reports.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('supplier.reports.subtitle')}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            loading={exportMutation.isPending}
            onClick={() => exportMutation.mutate('xlsx')}
          >
            {t('supplier.reports.exportXlsx')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={exportMutation.isPending}
            onClick={() => exportMutation.mutate('pdf')}
          >
            {t('supplier.reports.exportPdf')}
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
                                  : '—'}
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
                <div className="flex items-center gap-2">
                  <StatusBadge status={ex.status} />
                  {ex.downloadUrl ? (
                    <a
                      href={ex.downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-teal hover:underline"
                    >
                      {t('common.download')}
                    </a>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
