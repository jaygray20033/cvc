import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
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

import { publicApi, type PublicStoreSummary, resolvePublicMediaUrl } from '../api';
import { PartnerBannerStrip } from './PartnerBannerStrip';

const PAGE_SIZE = 12;

export function SupplierStoreCard({ store }: { store: PublicStoreSummary }) {
  const { t } = useTranslation();
  const detailPath = `/gian-hang/${encodeURIComponent(store.slug)}`;
  const bannerSrc = resolvePublicMediaUrl(store.bannerS3Key);
  const logoSrc = resolvePublicMediaUrl(store.logoS3Key);

  return (
    <Card className="flex h-full flex-col justify-between overflow-hidden p-0">
      <div>
        <Link
          to={detailPath}
          aria-label={store.name}
          className="relative block h-28 w-full bg-gradient-to-r from-teal/25 via-mint to-surface-alt"
        >
          {bannerSrc ? (
            <img
              src={bannerSrc}
              alt={store.name}
              loading="lazy"
              className="h-full w-full object-cover"
            />
          ) : null}
          {store.isSponsored ? (
            <span className="absolute top-2.5 right-2.5">
              <Badge tone="orange">
                {store.sponsoredLabel ?? t('publicStores.sponsoredBadge')}
              </Badge>
            </span>
          ) : null}
        </Link>

        <div className="space-y-3 p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface shadow-sm">
              {logoSrc ? (
                <img
                  src={logoSrc}
                  alt={store.name}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <Icon name="factory" size={22} className="text-teal" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Link
                  to={detailPath}
                  className="truncate text-sm font-extrabold text-ink hover:text-teal"
                >
                  {store.name}
                </Link>
                {store.verifiedBadge ? (
                  <Badge tone="teal">{t('publicStores.verifiedBadge')}</Badge>
                ) : null}
              </div>
              {store.tagline ? (
                <p className="mt-0.5 line-clamp-2 text-xs text-muted">{store.tagline}</p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {store.province || store.country ? (
              <Badge tone="gray">
                {[store.province, store.country].filter(Boolean).join(', ')}
              </Badge>
            ) : null}
            {store.establishedYear ? <Badge tone="gray">Est. {store.establishedYear}</Badge> : null}
            <Badge tone="blue">
              {t('publicStores.productCountBadge', { count: store.productCount })}
            </Badge>
          </div>

          {store.factoryScale || store.moqSummary ? (
            <div className="space-y-1 rounded-md bg-surface-alt/60 p-2.5 text-[11px] text-muted">
              {store.factoryScale ? (
                <div className="truncate">
                  <strong className="text-ink">{t('publicStores.scaleLabel')}:</strong>{' '}
                  {store.factoryScale}
                </div>
              ) : null}
              {store.moqSummary ? (
                <div className="truncate">
                  <strong className="text-ink">MOQ:</strong> {store.moqSummary}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
        <Link to={detailPath} className="text-xs font-bold text-teal hover:underline">
          {t('publicStores.viewStoreAction')} →
        </Link>
        <Link
          to={`/app/buyer/rfqs/new?store=${encodeURIComponent(store.slug)}&storeName=${encodeURIComponent(store.name)}`}
        >
          <Button size="sm" variant="secondary">
            {t('publicStores.requestQuoteShort')}
          </Button>
        </Link>
      </div>
    </Card>
  );
}

export function SupplierStoresExplorer({ showBanners = true }: { showBanners?: boolean }) {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const qParam = searchParams.get('q')?.trim() ?? '';
  const categoryParam = searchParams.get('category')?.trim() ?? '';
  const provinceParam = searchParams.get('province')?.trim() ?? '';
  const rawPage = Number(searchParams.get('page') ?? '1');
  const pageParam = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const [qInput, setQInput] = useState(qParam);
  const [provinceInput, setProvinceInput] = useState(provinceParam);

  useEffect(() => {
    setQInput(qParam);
    setProvinceInput(provinceParam);
  }, [qParam, provinceParam]);

  const updateParams = (patch: {
    q?: string;
    category?: string;
    province?: string;
    page?: number;
  }) => {
    const next = new URLSearchParams(searchParams);
    const merged = {
      q: patch.q !== undefined ? patch.q.trim() : qParam,
      category: patch.category !== undefined ? patch.category.trim() : categoryParam,
      province: patch.province !== undefined ? patch.province.trim() : provinceParam,
      page: patch.page ?? pageParam,
    };
    if (merged.q) next.set('q', merged.q);
    else next.delete('q');
    if (merged.category) next.set('category', merged.category);
    else next.delete('category');
    if (merged.province) next.set('province', merged.province);
    else next.delete('province');
    if (merged.page > 1) next.set('page', String(merged.page));
    else next.delete('page');
    setSearchParams(next);
  };

  const categoriesQuery = useQuery({
    queryKey: ['public', 'categories'],
    queryFn: ({ signal }) => publicApi.listCategories(signal),
  });

  const bannersQuery = useQuery({
    queryKey: ['public', 'partner-banners', 'stores'],
    queryFn: ({ signal }) => publicApi.listPartnerBanners({ partnerType: 'SUPPLIER' }, signal),
    enabled: showBanners,
  });

  const storesQuery = useQuery({
    queryKey: ['public', 'stores', { qParam, categoryParam, provinceParam, pageParam }],
    queryFn: ({ signal }) =>
      publicApi.listStores(
        {
          q: qParam || undefined,
          category: categoryParam || undefined,
          province: provinceParam || undefined,
          page: pageParam,
          limit: PAGE_SIZE,
        },
        signal,
      ),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    updateParams({ q: qInput, province: provinceInput, page: 1 });
  };

  const total = storesQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-lg font-extrabold text-ink">
          {t('publicPages.catalog.storesTabTitle')}
        </h2>
        <p className="text-xs leading-relaxed text-muted">
          {t('publicPages.catalog.storesTabBody')}
        </p>
      </div>

      {showBanners && bannersQuery.data && (bannersQuery.data.items?.length ?? 0) > 0 ? (
        <PartnerBannerStrip banners={bannersQuery.data.items} />
      ) : null}

      <Card>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 items-end gap-4 md:grid-cols-12">
          <div className="md:col-span-4">
            <FormField label={t('publicStores.searchLabel')}>
              {(props) => (
                <Input
                  {...props}
                  type="search"
                  value={qInput}
                  onChange={(e) => setQInput(e.target.value)}
                  placeholder={t('publicStores.searchPlaceholder')}
                />
              )}
            </FormField>
          </div>

          <div className="md:col-span-3">
            <FormField label={t('publicPages.catalog.detailCategoryLabel')}>
              {(props) => (
                <Select
                  {...props}
                  value={categoryParam}
                  onChange={(e) => updateParams({ category: e.target.value, page: 1 })}
                  options={[
                    { value: '', label: t('publicPages.catalog.categoryAll') },
                    ...(categoriesQuery.data ?? []).map((cat) => ({
                      value: cat.slug,
                      label: cat.name,
                    })),
                  ]}
                />
              )}
            </FormField>
          </div>

          <div className="md:col-span-3">
            <FormField label={t('publicStores.provinceLabel')}>
              {(props) => (
                <Input
                  {...props}
                  value={provinceInput}
                  onChange={(e) => setProvinceInput(e.target.value)}
                  placeholder={t('publicStores.provincePlaceholder')}
                />
              )}
            </FormField>
          </div>

          <div className="md:col-span-2">
            <Button type="submit" icon="search" fullWidth>
              {t('publicPages.catalog.searchAction')}
            </Button>
          </div>
        </form>

        {qParam || categoryParam || provinceParam ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs">
            <span className="text-muted">{t('publicStores.resultSummary', { total })}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setQInput('');
                setProvinceInput('');
                updateParams({ q: '', category: '', province: '', page: 1 });
              }}
            >
              {t('publicPages.catalog.clearFilters')}
            </Button>
          </div>
        ) : null}
      </Card>

      <Notice variant="info">{t('publicStores.intermediationNote')}</Notice>

      <AsyncStateView
        isLoading={storesQuery.isLoading}
        error={storesQuery.error}
        onRetry={() => void storesQuery.refetch()}
      >
        {storesQuery.data && (storesQuery.data.items?.length ?? 0) > 0 ? (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {(storesQuery.data.items ?? []).map((st) => (
                <SupplierStoreCard key={st.id} store={st} />
              ))}
            </div>
            <Pagination
              page={pageParam}
              totalPages={totalPages}
              onPageChange={(nextPage) => updateParams({ page: nextPage })}
            />
          </div>
        ) : (
          <EmptyState
            title={t('publicStores.emptyTitle')}
            description={t('publicStores.emptyDesc')}
            action={
              <Link to="/register?intent=supplier">
                <Button iconRight="arrow">
                  {t('publicPages.catalog.storesBecomeSupplierCta')}
                </Button>
              </Link>
            }
          />
        )}
      </AsyncStateView>
    </div>
  );
}
