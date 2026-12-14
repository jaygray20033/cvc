import { COMPANY_CAPABILITIES } from '@cvc/shared';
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
import { useCatalogLanguage } from '../catalog-language';
import { capabilityLabel } from '../company-profile-ui';
import { buildRfqPrefillPath } from '../rfq-prefill';
import { PartnerBannerStrip } from './PartnerBannerStrip';

const PAGE_SIZE = 12;

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

/**
 * H2 — Supplier directory card (client design page 5): logo/initials, name,
 * "province · industry", short intro, capability chips, up to 3 showcase
 * products, a factory photo and the two CTAs. No contact data is ever shown.
 */
export function SupplierStoreCard({ store: source }: { store: PublicStoreSummary }) {
  const { t } = useTranslation();
  const { value: store, notice } = useCatalogLanguage(source);
  const detailPath = `/gian-hang/${encodeURIComponent(store.slug)}`;
  const logoSrc = resolvePublicMediaUrl(store.logoS3Key);
  const coverSrc =
    resolvePublicMediaUrl(store.coverS3Key) ??
    resolvePublicMediaUrl(null, store.coverFileObjectId) ??
    resolvePublicMediaUrl(store.bannerS3Key);
  const capabilities = store.capabilities ?? [];
  const previews = store.previewProducts ?? [];
  const intro = store.introText ?? store.tagline;
  const meta = [store.province, store.industrySummary].filter(Boolean).join(' · ');

  return (
    <article
      data-testid="supplier-directory-card"
      className="flex h-full flex-col overflow-hidden rounded-lg border border-line bg-surface transition-shadow hover:shadow-elevated"
    >
      <header className="flex items-start gap-3 p-4 pb-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-mint text-sm font-extrabold text-teal">
          {logoSrc ? (
            <img src={logoSrc} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            initials(store.name)
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-sm font-extrabold text-ink">
              <Link to={detailPath} className="hover:text-teal">
                {store.name}
              </Link>
            </h3>
            {store.verifiedBadge ? (
              <Badge tone="teal">{t('publicStores.verifiedBadge')}</Badge>
            ) : null}
            {store.isSponsored ? (
              <Badge tone="orange">
                {store.sponsoredLabel ?? t('publicStores.sponsoredBadge')}
              </Badge>
            ) : null}
          </div>
          {meta ? <p className="mt-0.5 truncate text-[11px] text-muted">{meta}</p> : null}
        </div>
      </header>
      <div className="px-4">{notice}</div>

      <div className="grid flex-1 grid-cols-1 gap-3 px-4 sm:grid-cols-[minmax(0,1fr)_132px]">
        <div className="min-w-0 space-y-2.5">
          {intro ? <p className="line-clamp-3 text-xs leading-relaxed text-ink">{intro}</p> : null}
          {capabilities.length ? (
            <div className="flex flex-wrap gap-1.5" data-testid="supplier-capability-chips">
              {capabilities.map((cap) => (
                <span
                  key={cap}
                  className="rounded-full border border-teal/30 bg-mint px-2 py-0.5 text-[10.5px] font-semibold text-teal"
                >
                  {capabilityLabel(t, cap)}
                </span>
              ))}
            </div>
          ) : null}
          {previews.length ? (
            <Link
              to={detailPath}
              aria-label={t('companyProfile.directory.sampleProductsAria', { name: store.name })}
              className="grid grid-cols-3 gap-2"
            >
              {previews.map((item) => {
                const src =
                  resolvePublicMediaUrl(item.imageS3Key) ??
                  resolvePublicMediaUrl(null, item.imageFileObjectId);
                return (
                  <div key={item.sku} className="min-w-0">
                    <div className="aspect-square overflow-hidden rounded-md border border-line bg-surface-alt">
                      {src ? (
                        <img
                          src={src}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-muted">
                          <Icon name="box" size={18} />
                        </div>
                      )}
                    </div>
                    <small className="mt-1 line-clamp-2 block text-[10.5px] leading-tight text-muted">
                      {item.name}
                    </small>
                  </div>
                );
              })}
            </Link>
          ) : null}
        </div>
        <Link
          to={detailPath}
          aria-label={`${t('companyProfile.directory.viewProfile')} — ${store.name}`}
          className="hidden overflow-hidden rounded-md border border-line bg-surface-alt sm:block"
        >
          {coverSrc ? (
            <img
              src={coverSrc}
              alt=""
              loading="lazy"
              className="h-full max-h-40 w-full object-cover"
            />
          ) : (
            <div className="flex h-full min-h-28 flex-col items-center justify-center gap-1 text-muted">
              <Icon name="factory" size={22} />
              <span className="text-[10px]">{t('companyProfile.directory.noFactoryPhoto')}</span>
            </div>
          )}
        </Link>
      </div>

      <footer className="mt-3 flex items-center justify-between gap-2 border-t border-line px-4 py-3">
        <Link to={detailPath}>
          <Button size="sm" variant="secondary">
            {t('companyProfile.directory.viewProfile')}
          </Button>
        </Link>
        <Link to={buildRfqPrefillPath({ title: '', storeSlug: store.slug, storeName: store.name })}>
          <Button size="sm">{t('companyProfile.directory.requestViaCvc')}</Button>
        </Link>
      </footer>
    </article>
  );
}

export function SupplierStoresExplorer({ showBanners = true }: { showBanners?: boolean }) {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const qParam = searchParams.get('q')?.trim() ?? '';
  const categoryParam = searchParams.get('category')?.trim() ?? '';
  const provinceParam = searchParams.get('province')?.trim() ?? '';
  const capabilityParam = searchParams.get('capability')?.trim() ?? '';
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
    capability?: string;
    page?: number;
  }) => {
    const next = new URLSearchParams(searchParams);
    const merged = {
      q: patch.q !== undefined ? patch.q.trim() : qParam,
      category: patch.category !== undefined ? patch.category.trim() : categoryParam,
      province: patch.province !== undefined ? patch.province.trim() : provinceParam,
      capability: patch.capability !== undefined ? patch.capability : capabilityParam,
      page: patch.page ?? pageParam,
    };
    for (const key of ['q', 'category', 'province', 'capability'] as const) {
      if (merged[key]) next.set(key, merged[key]);
      else next.delete(key);
    }
    if (merged.page > 1) next.set('page', String(merged.page));
    else next.delete('page');
    setSearchParams(next);
  };

  const categoriesQuery = useQuery({
    queryKey: ['public', 'categories'],
    queryFn: ({ signal }) => publicApi.listCategories(signal),
    staleTime: 5 * 60_000,
  });

  const bannersQuery = useQuery({
    queryKey: ['public', 'partner-banners', 'stores'],
    queryFn: ({ signal }) => publicApi.listPartnerBanners({ partnerType: 'SUPPLIER' }, signal),
    enabled: showBanners,
  });

  const storesQuery = useQuery({
    queryKey: [
      'public',
      'stores',
      i18n.language,
      { qParam, categoryParam, provinceParam, capabilityParam, pageParam },
    ],
    queryFn: ({ signal }) =>
      publicApi.listStores(
        {
          q: qParam || undefined,
          category: categoryParam || undefined,
          province: provinceParam || undefined,
          capability: capabilityParam || undefined,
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
  const categories = Array.isArray(categoriesQuery.data) ? categoriesQuery.data : [];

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
          <div className="md:col-span-3">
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
                    ...categories.map((cat) => ({ value: cat.slug, label: cat.name })),
                  ]}
                />
              )}
            </FormField>
          </div>

          <div className="md:col-span-2">
            <FormField label={t('companyProfile.directory.capabilityLabel')}>
              {(props) => (
                <Select
                  {...props}
                  value={capabilityParam}
                  onChange={(e) => updateParams({ capability: e.target.value, page: 1 })}
                  options={[
                    { value: '', label: t('companyProfile.directory.capabilityAll') },
                    ...COMPANY_CAPABILITIES.map((cap) => ({
                      value: cap,
                      label: capabilityLabel(t, cap),
                    })),
                  ]}
                />
              )}
            </FormField>
          </div>

          <div className="md:col-span-2">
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

        {qParam || categoryParam || provinceParam || capabilityParam ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs">
            <span className="text-muted">{t('publicStores.resultSummary', { total })}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setQInput('');
                setProvinceInput('');
                updateParams({ q: '', category: '', province: '', capability: '', page: 1 });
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
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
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
