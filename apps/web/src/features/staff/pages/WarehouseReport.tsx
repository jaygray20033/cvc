import { Currency } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { AsyncStateView, Button, Card, Input, Select } from '@/components/ui';
import { apiDownloadBlob, apiRequest } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';

import type { WarehouseRights } from '../sourcing-warehouse-api';
import { QuoteSource } from './QuoteSource';

const dimensions = ['source', 'month', 'category', 'staff'] as const;
const metrics = ['suppliers', 'added', 'quotes', 'requests', 'won', 'rate'] as const;
const schema = z
  .object({ from: z.string().date(), to: z.string().date(), group: z.enum(dimensions) })
  .refine((q) => q.from <= q.to && Date.parse(q.to) - Date.parse(q.from) <= 365 * 86400000, {
    path: ['to'],
  });
type Stats = Record<(typeof metrics)[number], number | null> & { key?: string; label: string };
type Report = {
  total: Stats;
  groups: Stats[];
  rights: WarehouseRights;
  prices: Array<{
    product: string;
    quantity: number;
    unit: string;
    incoterms: string;
    taxIncluded: boolean;
    first: string;
    last: string;
    change: string;
    start: string;
    end: string;
  }>;
};
const day = (date: number) => new Date(date).toISOString().slice(0, 10);
export function WarehouseReport() {
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState<z.infer<typeof schema>>(() => ({
    from: day(Date.now() - 29 * 86400000),
    to: day(Date.now()),
    group: 'source',
  }));
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema), defaultValues: filters });
  const params = new URLSearchParams(filters).toString();
  const query = useQuery({
    queryKey: ['warehouse-report', params],
    gcTime: 0,
    queryFn: ({ signal }) =>
      apiRequest<Report>('/api/v1/staff/sourcing-warehouse/reports/summary?' + params, { signal }),
  });
  const data = query.data;
  const download = useMutation({
    mutationFn: () => apiDownloadBlob('/api/v1/staff/sourcing-warehouse/reports/export?' + params),
    onSuccess: ({ blob, filename }) => {
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    },
    onError: () => void query.refetch(),
  });
  const money = (value: string) => formatMoney(value, Currency.CNY, i18n.language);
  return (
    <section className="min-w-0 space-y-4">
      <h1 className="text-xl font-semibold">{t('supplierDirectory.report')}</h1>
      <Card>
        <form
          className="flex flex-wrap items-end gap-3 text-sm"
          onSubmit={handleSubmit((values) => setFilters(values))}
        >
          {(['from', 'to'] as const).map((field) => (
            <label key={field}>
              {t(`supplierDirectory.${field}`)}
              <Input type="date" {...register(field)} />
            </label>
          ))}
          <Select
            aria-label={t('supplierDirectory.report')}
            {...register('group')}
            options={dimensions.map((value) => ({ value, label: t(`supplierDirectory.${value}`) }))}
          />
          <Button type="submit" disabled={query.isFetching}>
            {t('supplierDirectory.show')}
          </Button>
          {data?.rights.exportExcel && (
            <Button
              type="button"
              variant="secondary"
              loading={download.isPending}
              disabled={query.isFetching || !data.groups.length}
              onClick={() => download.mutate()}
            >
              {t('supplierDirectory.excelRight')}
            </Button>
          )}
        </form>
        {download.isError && <p role="alert">{t('supplierDirectory.fileError')}</p>}
        {Object.keys(errors).length > 0 && <p role="alert">{t('supplierDirectory.rangeHint')}</p>}
      </Card>
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        isEmpty={data?.groups.length === 0}
        emptyTitle={t('supplierDirectory.noData')}
        onRetry={() => void query.refetch()}
      >
        {data && (
          <div className="space-y-4">
            <Card>
              <p className="mb-3 text-sm text-muted">
                {filters.from} – {filters.to} UTC · {t('supplierDirectory.countHint')}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-right text-sm">
                  <thead>
                    <tr>
                      <th className="p-2 text-left">{t(`supplierDirectory.${filters.group}`)}</th>
                      {metrics.map((k) => (
                        <th key={k} className="p-2">
                          {t(`supplierDirectory.${k}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[data.total, ...data.groups].map((row) => (
                      <tr
                        key={row.key ?? 'total'}
                        className="border-t border-line first:bg-mint first:font-semibold"
                      >
                        <th scope="row" className="p-2 text-left">
                          {!row.key ? (
                            t('supplierDirectory.totalLabel')
                          ) : filters.group === 'source' ? (
                            <QuoteSource channel={row.key} />
                          ) : row.label === 'UNKNOWN' ? (
                            '—'
                          ) : (
                            row.label
                          )}
                        </th>
                        {metrics.map((k) => (
                          <td key={k} className="p-2">
                            {row[k] == null ? '—' : k === 'rate' ? row[k] + '%' : row[k]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            {data.rights.costs && data.prices.length > 0 && (
              <Card>
                <h2 className="font-semibold">{t('supplierDirectory.changes')}</h2>
                {data.prices.map((p, i) => (
                  <div key={i} className="border-b border-line py-3 text-sm">
                    <p>
                      {p.product} · {p.quantity} {p.unit} · {p.incoterms} ·{' '}
                      {t(p.taxIncluded ? 'supplierDirectory.tax' : 'supplierDirectory.noTax')}
                    </p>
                    <p>
                      {p.start.slice(0, 10)} · {money(p.first)} → {p.end.slice(0, 10)} ·{' '}
                      {money(p.last)} <strong>({money(p.change)})</strong>
                    </p>
                  </div>
                ))}
              </Card>
            )}
          </div>
        )}
      </AsyncStateView>
    </section>
  );
}
