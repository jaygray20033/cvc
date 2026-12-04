import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Chart,
  DatePicker,
  EmptyState,
  FormField,
  Metric,
  Notice,
  StatusBadge,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import { buyerApi, type ReportExportRecord } from '../api';

export default function BuyerReportsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportError, setExportError] = useState<ApiClientError | null>(null);

  const reportQuery = useQuery({
    queryKey: ['buyer', 'report', fromDate, toDate],
    queryFn: ({ signal }) =>
      buyerApi.getBuyerReport(
        {
          from: fromDate || undefined,
          to: toDate || undefined,
        },
        signal,
      ),
  });

  const exportsQuery = useQuery({
    queryKey: ['buyer', 'report-exports'],
    queryFn: ({ signal }) => buyerApi.listReportExports(signal),
  });

  const exportMutation = useMutation({
    mutationFn: (format: 'xlsx' | 'pdf') =>
      buyerApi.createBuyerReportExport({
        format,
        from: fromDate || undefined,
        to: toDate || undefined,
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

  const exportsList: ReportExportRecord[] = Array.isArray(exportsQuery.data)
    ? exportsQuery.data
    : (exportsQuery.data?.items ?? []);

  const numericMetrics = useMemo(() => {
    const src = (reportQuery.data?.summary ??
      reportQuery.data?.totals ??
      reportQuery.data ??
      {}) as Record<string, unknown>;
    return Object.entries(src)
      .filter(([, v]) => typeof v === 'number' || typeof v === 'string')
      .filter(([k]) => k !== 'type')
      .slice(0, 4);
  }, [reportQuery.data]);

  const chartData = useMemo(() => {
    const byStatus = reportQuery.data?.ordersByStatus;
    if (byStatus && typeof byStatus === 'object') {
      return Object.entries(byStatus).map(([label, value]) => ({
        label,
        value: Number(value) || 0,
      }));
    }
    return numericMetrics.map(([label, value]) => ({
      label,
      value: Number(value) || 0,
    }));
  }, [numericMetrics, reportQuery.data?.ordersByStatus]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('buyer.reports.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('buyer.reports.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            loading={exportMutation.isPending}
            onClick={() => exportMutation.mutate('xlsx')}
          >
            {t('buyer.reports.exportXlsxAction')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={exportMutation.isPending}
            onClick={() => exportMutation.mutate('pdf')}
          >
            {t('buyer.reports.exportPdfAction')}
          </Button>
        </div>
      </div>

      {exportError ? <Notice variant="danger">{exportError.message}</Notice> : null}

      <Card className="flex flex-wrap items-end gap-4">
        <div className="w-44">
          <FormField label={t('buyer.reports.fromDateLabel')}>
            {(props) => (
              <DatePicker
                {...props}
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            )}
          </FormField>
        </div>
        <div className="w-44">
          <FormField label={t('buyer.reports.toDateLabel')}>
            {(props) => (
              <DatePicker {...props} value={toDate} onChange={(e) => setToDate(e.target.value)} />
            )}
          </FormField>
        </div>
        <Button variant="secondary" icon="refresh" onClick={() => void reportQuery.refetch()}>
          {t('buyer.reports.refreshAction')}
        </Button>
      </Card>

      <AsyncStateView
        isLoading={reportQuery.isLoading}
        error={reportQuery.error}
        onRetry={() => void reportQuery.refetch()}
      >
        {numericMetrics.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {numericMetrics.map(([key, val]) => (
              <Metric key={key} label={key} value={String(val)} icon="chart" />
            ))}
          </div>
        ) : null}

        {chartData.length > 0 ? (
          <Card>
            <Chart title={t('buyer.reports.title')} data={chartData} kind="bar" />
          </Card>
        ) : null}
      </AsyncStateView>

      <Card>
        <CardHeader
          title={t('buyer.reports.exportsHistoryHeading')}
          actions={
            <Button
              size="sm"
              variant="ghost"
              icon="refresh"
              onClick={() => void exportsQuery.refetch()}
            >
              {t('common.retry')}
            </Button>
          }
        />
        {exportsList.length === 0 ? (
          <EmptyState title={t('buyer.reports.exportsEmpty')} />
        ) : (
          <ul className="divide-y divide-line text-xs">
            {exportsList.map((exp) => (
              <li
                key={exp.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-ink">{exp.fileName}</span>
                    <Badge tone="gray">{exp.format.toUpperCase()}</Badge>
                    <StatusBadge status={exp.status} />
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">
                    {formatDateTime(exp.createdAt, i18n.language)}
                  </div>
                </div>
                {exp.status === 'READY' ? (
                  <a
                    href={buyerApi.getReportExportDownloadHref(exp.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Button size="sm" variant="secondary" icon="download">
                      {t('buyer.reports.downloadReadyFile')}
                    </Button>
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
