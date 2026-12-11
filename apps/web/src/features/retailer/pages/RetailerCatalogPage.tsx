import { Currency } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  EmptyState,
  FormField,
  Input,
  Notice,
  Pagination,
  Select,
} from '@/components/ui';
import { publicApi, resolvePublicMediaUrl } from '@/features/public/api';
import { formatMoney } from '@/lib/format';

import { retailerApi, type RetailListingItem } from '../api';

const PAGE_SIZE = 12;

function ResaleCard({ item, lang }: { item: RetailListingItem; lang: string }) {
  const { t } = useTranslation();
  const maxQty = item.cooperationTerms.maxQuantity ?? item.cooperationTerms.maxQuantityAvailable;
  const imageSrc = resolvePublicMediaUrl(item.imageS3Key);

  return (
    <Card className="flex h-full flex-col justify-between space-y-4">
      <div className="space-y-3">
        {imageSrc ? (
          <img
            src={imageSrc}
            alt={item.product.name}
            loading="lazy"
            className="aspect-[16/9] w-full rounded-md border border-line bg-surface-alt object-cover"
          />
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-semibold text-muted">{item.product.sku}</span>
          {item.cooperationTerms.depositRequired === true &&
          item.cooperationTerms.depositRate !== null ? (
            <Badge tone="orange">
              {t('retailer.catalog.depositRequiredBadge', {
                rate: Math.round(item.cooperationTerms.depositRate * 100),
              })}
            </Badge>
          ) : item.cooperationTerms.depositRequired === false ? (
            <Badge tone="teal">{t('retailer.catalog.noDepositBadge')}</Badge>
          ) : null}
        </div>

        <div>
          <h2 className="text-base font-extrabold text-ink">{item.title ?? item.product.name}</h2>
          {item.product.category ? (
            <p className="mt-0.5 text-xs text-muted">{item.product.category.name}</p>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-3 rounded-md border border-line bg-surface-alt/50 p-3 text-xs">
          <div>
            <div className="text-[11px] text-muted">{t('retailer.catalog.shelfPriceLabel')}</div>
            <div className="mt-0.5 text-sm font-extrabold text-ink">
              {formatMoney(item.salePrice, item.currency || Currency.VND, lang)}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-muted">
              {t('retailer.catalog.earningPerUnitLabel')}
            </div>
            {item.economicsLocked || item.retailerEarning === null ? (
              <div className="mt-0.5 text-xs font-semibold text-amber-700">
                {t('retailer.catalog.earningLockedValue')}
              </div>
            ) : (
              <div className="mt-0.5 text-sm font-extrabold text-teal">
                {formatMoney(item.retailerEarning, item.currency || Currency.VND, lang)}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>
            {t('retailer.catalog.remainingQtyLabel')}:{' '}
            <strong className="text-ink">{item.quantityRemaining}</strong>
          </span>
          <span>
            {t('retailer.catalog.minMaxQtyLabel', {
              min: item.cooperationTerms.minQuantity,
              max: maxQty,
            })}
          </span>
        </div>
      </div>

      <div className="pt-2">
        <Link to={`/app/retailer/catalog/${encodeURIComponent(item.id)}`} className="block">
          <Button fullWidth iconRight="arrow">
            {t('retailer.catalog.viewDetailAction')}
          </Button>
        </Link>
      </div>
    </Card>
  );
}

export default function RetailerCatalogPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const qParam = searchParams.get('q') ?? '';
  const categoryParam = searchParams.get('category') ?? '';
  const pageParam = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);

  const [searchText, setSearchText] = useState(qParam);

  const categoriesQuery = useQuery({
    queryKey: ['public', 'categories'],
    queryFn: ({ signal }) => publicApi.listCategories(signal),
  });

  const listingsQuery = useQuery({
    queryKey: ['retailer', 'listings', qParam, categoryParam, pageParam],
    queryFn: ({ signal }) =>
      retailerApi.listListings(
        {
          q: qParam || undefined,
          category: categoryParam || undefined,
          page: pageParam,
          limit: PAGE_SIZE,
        },
        signal,
      ),
  });

  const items = listingsQuery.data?.items ?? [];
  const total = listingsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const anyEconomicsLocked = items.some((row) => row.economicsLocked);

  const updateFilter = (patch: { q?: string; category?: string; page?: number }) => {
    const next = new URLSearchParams(searchParams);
    const q = patch.q !== undefined ? patch.q.trim() : qParam;
    const cat = patch.category !== undefined ? patch.category : categoryParam;
    const pg = patch.page ?? 1;
    if (q) next.set('q', q);
    else next.delete('q');
    if (cat) next.set('category', cat);
    else next.delete('category');
    if (pg > 1) next.set('page', String(pg));
    else next.delete('page');
    setSearchParams(next);
  };

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    updateFilter({ q: searchText, page: 1 });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('retailer.catalog.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('retailer.catalog.subtitle')}</p>
      </div>

      {anyEconomicsLocked ? (
        <Notice variant="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('retailer.catalog.kycLockedNotice')}</span>
            <Link to="/app/account/kyc">
              <Button size="sm" variant="secondary">
                {t('kyc.goToKyc')}
              </Button>
            </Link>
          </div>
        </Notice>
      ) : null}

      <Card className="p-4">
        <form onSubmit={handleSearch} className="grid grid-cols-1 items-end gap-4 md:grid-cols-12">
          <div className="md:col-span-6">
            <FormField label={t('common.search')}>
              {(props) => (
                <Input
                  {...props}
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder={t('retailer.catalog.searchPlaceholder')}
                />
              )}
            </FormField>
          </div>

          <div className="md:col-span-4">
            <FormField label={t('supplier.products.colCategory')}>
              {(props) => (
                <Select
                  {...props}
                  value={categoryParam}
                  onChange={(e) => updateFilter({ category: e.target.value, page: 1 })}
                  options={[
                    { value: '', label: t('retailer.catalog.categoryAll') },
                    ...(categoriesQuery.data ?? []).map((c) => ({
                      value: c.slug,
                      label: c.name,
                    })),
                  ]}
                />
              )}
            </FormField>
          </div>

          <div className="md:col-span-2">
            <Button type="submit" fullWidth icon="search">
              {t('publicPages.catalog.searchAction')}
            </Button>
          </div>
        </form>
      </Card>

      <AsyncStateView
        isLoading={listingsQuery.isLoading}
        error={listingsQuery.error}
        isEmpty={items.length === 0}
        emptyTitle={t('retailer.catalog.emptyTitle')}
        onRetry={() => void listingsQuery.refetch()}
      >
        {items.length === 0 ? (
          <EmptyState
            title={t('retailer.catalog.emptyTitle')}
            description={t('retailer.catalog.emptyBody')}
          />
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <ResaleCard key={item.id} item={item} lang={i18n.language} />
              ))}
            </div>
            <Pagination
              page={pageParam}
              totalPages={totalPages}
              onPageChange={(pg) => updateFilter({ page: pg })}
            />
          </div>
        )}
      </AsyncStateView>
    </div>
  );
}
