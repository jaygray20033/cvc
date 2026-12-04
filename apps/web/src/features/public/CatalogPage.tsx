import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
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
  Select,
  Tabs,
} from '@/components/ui';

import { publicApi } from './api';
import { PartnerBannerStrip } from './components/PartnerBannerStrip';
import { ProductCard } from './components/ProductCard';

const PAGE_SIZE = 12;

export default function CatalogPage() {
  const { t } = useTranslation();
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
  });

  const bannersQuery = useQuery({
    queryKey: ['public', 'partner-banners', 'catalog'],
    queryFn: ({ signal }) => publicApi.listPartnerBanners(undefined, signal),
  });

  const productsQuery = useQuery({
    queryKey: ['public', 'products', qParam, categoryParam, pageParam],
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

      <Card>
        <form
          onSubmit={handleSearchSubmit}
          className="grid grid-cols-1 items-end gap-4 md:grid-cols-12"
        >
          <div className="md:col-span-6">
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
          </div>

          <div className="md:col-span-4">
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
                      label: `${cat.name} (${cat.productCount})`,
                    })),
                  ]}
                />
              )}
            </FormField>
          </div>

          <div className="flex items-center gap-2 md:col-span-2">
            <Button type="submit" icon="search" fullWidth>
              {t('publicPages.catalog.searchAction')}
            </Button>
          </div>
        </form>

        {qParam || categoryParam ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs">
            <span className="text-muted">{t('publicPages.catalog.resultSummary', { total })}</span>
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
        isEmpty={(productsQuery.data?.items.length ?? 0) === 0}
        emptyTitle={t('publicPages.catalog.emptyProductsTitle')}
        onRetry={() => void productsQuery.refetch()}
      >
        {productsQuery.data && productsQuery.data.items.length > 0 ? (
          <>
            <div className="text-xs font-medium text-muted">
              {t('publicPages.catalog.resultSummary', { total })}
            </div>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {productsQuery.data.items.map((item) => (
                <ProductCard key={item.id} product={item} />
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
              <Link to="/app/buyer/rfqs">
                <Button iconRight="arrow">{t('publicPages.catalog.requestSourcingCta')}</Button>
              </Link>
            }
          />
        )}
      </AsyncStateView>
    </div>
  );

  // Customer addition (F14 / G9): "Gian hàng nhà cung cấp" tab alongside "Sản phẩm CVC đã làm".
  const supplierStoresPanel = (
    <div className="space-y-6">
      <Card className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-mint text-teal">
            <Icon name="store" size={22} />
          </span>
          <div>
            <h2 className="text-lg font-extrabold text-ink">
              {t('publicPages.catalog.storesTabTitle')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {t('publicPages.catalog.storesTabBody')}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-md border border-line bg-surface-alt/50 p-4">
            <h3 className="text-sm font-bold text-ink">
              {t('publicPages.catalog.storesFeature1Title')}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {t('publicPages.catalog.storesFeature1Desc')}
            </p>
          </div>
          <div className="rounded-md border border-line bg-surface-alt/50 p-4">
            <h3 className="text-sm font-bold text-ink">
              {t('publicPages.catalog.storesFeature2Title')}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {t('publicPages.catalog.storesFeature2Desc')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <Link to="/register?intent=supplier">
            <Button iconRight="arrow">{t('publicPages.catalog.storesBecomeSupplierCta')}</Button>
          </Link>
          <Button variant="secondary" onClick={() => updateParams({ tab: 'products' })}>
            {t('publicPages.catalog.tabProducts')}
          </Button>
        </div>
      </Card>
    </div>
  );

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

        <Link to="/app/buyer/rfqs">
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
