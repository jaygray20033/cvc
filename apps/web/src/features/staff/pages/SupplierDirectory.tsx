import { CN_SOURCING_CHANNELS, Currency } from '@cvc/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { z } from 'zod';

import { AsyncStateView, Badge, Button, Card, Input, Select } from '@/components/ui';
import { formatMoney } from '@/lib/format';

import { sourcingWarehouseApi } from '../sourcing-warehouse-api';
import { QuoteSource } from './QuoteSource';
import { SupplierProfile } from './SupplierProfile';

const fields = [
  'q',
  'location',
  'category',
  'product',
  'spec',
  'author',
  'minPrice',
  'maxPrice',
  'maxMoq',
  'from',
  'to',
] as const;
const keyword = z.string().trim().max(120);
const price = z
  .string()
  .trim()
  .regex(/^(?:\d{1,14}(?:\.\d{1,4})?)?$/);
function comparable(value: string) {
  const [whole = '', fraction = ''] = value.split('.');
  return whole.padStart(14, '0') + fraction.padEnd(4, '0');
}
const schema = z
  .object({
    q: keyword,
    location: keyword,
    category: keyword,
    product: keyword,
    spec: keyword,
    author: keyword,
    minPrice: price,
    maxPrice: price,
    maxMoq: z
      .string()
      .regex(/^([1-9]\d{0,9})?$/)
      .refine((v) => Number(v) <= 2147483647),
    from: z.string().date().or(z.literal('')),
    to: z.string().date().or(z.literal('')),
    account: z.enum(['', 'linked', 'external']),
    source: z.enum(CN_SOURCING_CHANNELS).or(z.literal('')),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ['to'] })
  .refine((v) => !v.maxPrice || comparable(v.minPrice) <= comparable(v.maxPrice), {
    path: ['maxPrice'],
  });
type Filters = z.infer<typeof schema>;

export function SupplierDirectory() {
  const { t, i18n } = useTranslation();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<Filters>({ resolver: zodResolver(schema) });
  const [filters, setFilters] = useState<Partial<Filters>>({});
  const [active, setActive] = useState<string>();
  const closeProfile = useCallback(() => setActive(undefined), []);
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['warehouse-suppliers', filters, page],
    queryFn: ({ signal }) => sourcingWarehouseApi.suppliers({ ...filters, page }, signal),
  });
  const all = { value: '', label: t('supplierDirectory.all') };
  const data = query.data;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t('supplierDirectory.title')}</h1>
      <Card>
        <form
          className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4"
          onSubmit={handleSubmit((values) => {
            setFilters(values);
            setPage(1);
          })}
        >
          {fields.map((key) => (
            <label key={key} className="grid min-w-0 gap-1">
              {t(`supplierDirectory.${key}`)}
              <Input
                {...register(key)}
                readOnly={
                  data?.rights?.costs === false && (key === 'minPrice' || key === 'maxPrice')
                }
                type={key === 'from' || key === 'to' ? 'date' : 'text'}
                aria-invalid={!!errors[key]}
                maxLength={120}
              />
            </label>
          ))}
          <label className="grid min-w-0 gap-1">
            {t('cnSourcing.firstSource')}
            <Select
              {...register('source')}
              options={[
                all,
                ...CN_SOURCING_CHANNELS.map((value) => ({
                  value,
                  label: t(`cnSourcing.channel${value}`),
                })),
              ]}
            />
          </label>
          <label className="grid min-w-0 gap-1">
            {t('supplierDirectory.account')}
            <Select
              {...register('account')}
              options={[
                all,
                { value: 'linked', label: t('supplierDirectory.linked') },
                { value: 'external', label: t('supplierDirectory.external') },
              ]}
            />
          </label>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
            <Button type="submit" disabled={query.isFetching}>
              {t('sourcingWarehouse.searchAction')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                reset();
                setPage(1);
                setFilters({});
              }}
            >
              {t('supplierDirectory.reset')}
            </Button>
          </div>
          {Object.keys(errors).length > 0 && (
            <p role="alert" className="col-span-full text-red-700">
              {t('supplierDirectory.invalid')}
            </p>
          )}
        </form>
      </Card>
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        isEmpty={data?.items.length === 0}
        emptyTitle={t('supplierDirectory.empty')}
        onRetry={() => void query.refetch()}
      >
        <div className="space-y-3">
          <h2 className="font-semibold">
            {t('supplierDirectory.total', { count: data?.total ?? 0 })}
          </h2>
          {data?.items.map((row) => {
            const last = row.latestQuote;
            return (
              <Card key={row.id}>
                <div className="grid gap-3 break-words text-sm md:grid-cols-2">
                  <div className="min-w-0 space-y-1">
                    <h3 className="font-semibold">{row.legalNameZh}</h3>
                    {row.displayNameVi && <p>{row.displayNameVi}</p>}
                    <p>
                      {[row.province, row.city, row.industrialCluster].filter(Boolean).join(' · ')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Badge tone="blue">{t(`supplierDirectory.${row.account}`)}</Badge>
                      <Badge tone="gray">
                        {row.legalVerificationStatus === 'VERIFIED'
                          ? t('sourcingWarehouse.verifiedBadge')
                          : row.legalVerificationStatus === 'FLAGGED'
                            ? t('sourcingWarehouse.flaggedBadge')
                            : t('sourcingWarehouse.pendingBadge')}
                      </Badge>
                      {row.identityReviewRequired && (
                        <Badge tone="orange">{t('cnSourcing.reviewIdentity')}</Badge>
                      )}
                    </div>
                    <QuoteSource channel={row.firstSourceChannel} />
                    <Button size="sm" variant="secondary" onClick={() => setActive(row.id)}>
                      {t('supplierDirectory.open')}
                    </Button>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Badge tone="blue">
                      {t('sourcingWarehouse.quoteCountBadge', { count: row.quoteCount })}
                    </Badge>
                    {last && (
                      <>
                        <p>
                          {t('supplierDirectory.latest')} ·{' '}
                          {new Date(last.quotedAt).toLocaleDateString(i18n.language, {
                            timeZone: 'UTC',
                          })}
                        </p>
                        <Link
                          className="block font-semibold text-teal underline"
                          to={`/app/staff/sourcing-warehouse/${last.warehouseProduct.id}`}
                        >
                          {(i18n.language.startsWith('zh') && last.warehouseProduct.nameZh) ||
                            last.warehouseProduct.nameVi}
                        </Link>
                        <p>
                          {last.unitPriceCny != null &&
                            formatMoney(last.unitPriceCny, Currency.CNY, i18n.language)}{' '}
                          / {last.unit} · MOQ {last.moq}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
          {data && data.total > data.limit && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
                {t('common.previousPage')}
              </Button>
              <span>
                {page} / {Math.ceil(data.total / data.limit)}
              </span>
              <Button
                variant="secondary"
                disabled={page * data.limit >= data.total}
                onClick={() => setPage(page + 1)}
              >
                {t('common.nextPage')}
              </Button>
            </div>
          )}
        </div>
      </AsyncStateView>
      {active && <SupplierProfile id={active} onClose={closeProfile} />}
    </div>
  );
}
