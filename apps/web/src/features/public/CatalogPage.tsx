import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { SeoHead } from '@/components/seo/SeoHead';
import {
  AsyncStateView,
  Button,
  Card,
  EmptyState,
  FormField,
  Input,
  Notice,
  Pagination,
  Skeleton,
  Tabs,
} from '@/components/ui';

import { publicApi } from './api';
import { CategoryRail } from './components/CategoryRail';
import { PartnerBannerStrip } from './components/PartnerBannerStrip';
import { SourcingProductGrid, SourcingProductTile } from './components/SourcingProductTile';
import { SupplierStoresExplorer } from './components/SupplierStoresExplorer';
import { buildRfqPrefillPath, RFQ_NEW_PATH } from './rfq-prefill';

const PAGE_SIZE = 24;

export default function CatalogPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab = searchParams.get('tab') === 'stores' ? 'stores' : 'products';
  const qParam = searchParams.get('q')?.trim() ?? '';
  const categoryParam = searchParams.get('category')?.trim() ?? '';
  const rawPage = Number(searchParams.get('page') ?? '1');
  const pageParam = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const [searchInput, setSearchInput] = useState(qParam);

  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  const updateParams = (patch: { tab?: string; q?: string; category?: string; page?: number }) => {
    const next = new URLSearchParams(searchParams);
    const merged = {
      tab: patch.tab ?? activeTab,
      q: patch.q !== undefined ? patch.q.trim() : qParam,
      category: patch.category !== undefined ? patch.category.trim() : categoryParam,
      page: patch.page ?? pageParam,
    };

    if (merged.tab === 'stores') next.set('tab', 'stores');
    else next.delete('tab');

    if (merged.q) next.set('q', merged.q);
    else next.delete('q');

    if (merged.category) next.set('category', merged.category);
    else next.delete('category');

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
    queryKey: ['public', 'partner-banners', 'catalog'],
    queryFn: ({ signal }) => publicApi.listPartnerBanners(undefined, signal),
  });

  const productsQuery = useQuery({
    queryKey: ['public', 'products', i18n.language, qParam, categoryParam, pageParam],
    queryFn: ({ signal }) =>
      publicApi.listProducts(
        {
          q: qParam || undefined,
          category: categoryParam || undefined,
          page: pageParam,
          limit: PAGE_SIZE,
        },
        signal,
      ),
    enabled: activeTab === 'products',
  });

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    updateParams({ q: searchInput, page: 1 });
  };

  const total = productsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const productsPanel = (
    <div className="space-y-6">
      {bannersQuery.data && bannersQuery.data.items.length > 0 ? (
        <PartnerBannerStrip banners={bannersQuery.data.items} />
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        <CategoryRail
          categories={Array.isArray(categoriesQuery.data) ? categoriesQuery.data : []}
          activeSlug={categoryParam}
          onSelect={(slug) => updateParams({ category: slug, page: 1 })}
          className="self-start lg:sticky lg:top-[84px]"
        />

        <div className="min-w-0 space-y-5">
          <Card>
            <form
              onSubmit={handleSearchSubmit}
              role="search"
              className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <FormField label={t('publicPages.catalog.searchLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    type="search"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={t('publicPages.catalog.searchPlaceholder')}
                  />
                )}
              </FormField>
              <Button type="submit" icon="search">
                {t('publicPages.catalog.searchAction')}
              </Button>
            </form>

            {qParam || categoryParam ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs">
                <span className="text-muted">
                  {t('publicPages.catalog.resultSummary', { total })}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearchInput('');
                    updateParams({ q: '', category: '', page: 1 });
                  }}
                >
                  {t('publicPages.catalog.clearFilters')}
                </Button>
              </div>
            ) : null}
          </Card>

          <Notice variant="info">{t('publicPages.catalog.privacyNote')}</Notice>

          <AsyncStateView
            isLoading={productsQuery.isLoading}
            error={productsQuery.error}
            onRetry={() => void productsQuery.refetch()}
            loadingFallback={
              <SourcingProductGrid>
                {Array.from({ length: 8 }).map((_, i) => (
                  <Skeleton key={i} className="aspect-[3/4]" />
                ))}
              </SourcingProductGrid>
            }
          >
            {productsQuery.data && productsQuery.data.items.length > 0 ? (
              <>
                <div className="text-xs font-medium text-muted">
                  {t('publicPages.catalog.resultSummary', { total })}
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4 2xl:grid-cols-5">
                  {productsQuery.data.items.map((item, index) => (
                    <SourcingProductTile key={item.id} product={item} priority={index < 2} />
                  ))}
                </div>
                <Pagination
                  page={pageParam}
                  totalPages={totalPages}
                  onPageChange={(nextPage) => updateParams({ page: nextPage })}
                />
              </>
            ) : (
              <EmptyState
                title={t('publicPages.catalog.emptyProductsTitle')}
                description={t('publicPages.catalog.emptyProductsBody')}
                action={
                  <Link to={buildRfqPrefillPath({ title: qParam })}>
                    <Button iconRight="arrow">{t('publicPages.catalog.requestSourcingCta')}</Button>
                  </Link>
                }
              />
            )}
          </AsyncStateView>
        </div>
      </div>
    </div>
  );

  // Customer addition (F14 / G9): "Gian hàng nhà cung cấp" live directory tab alongside "Sản phẩm CVC đã làm".
  const supplierStoresPanel = <SupplierStoresExplorer showBanners />;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <SeoHead
        title={t('publicPages.catalog.seoTitle')}
        description={t('publicPages.catalog.seoDesc')}
        canonicalPath="/market"
      />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
            {t('publicPages.catalog.eyebrow')}
          </div>
          <h1 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">
            {t('publicPages.catalog.title')}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {t('publicPages.catalog.subtitle')}
          </p>
        </div>

        <Link to={RFQ_NEW_PATH}>
          <Button iconRight="arrow">{t('publicPages.catalog.requestSourcingCta')}</Button>
        </Link>
      </div>

      <Tabs
        value={activeTab}
        onChange={(nextTab) => updateParams({ tab: nextTab, page: 1 })}
        ariaLabel={t('publicPages.catalog.title')}
        items={[
          {
            key: 'products',
            label: t('publicPages.catalog.tabProducts'),
            content: productsPanel,
          },
          {
            key: 'stores',
            label: t('publicPages.catalog.tabSupplierStores'),
            content: supplierStoresPanel,
          },
        ]}
      />
    </div>
  );
}
