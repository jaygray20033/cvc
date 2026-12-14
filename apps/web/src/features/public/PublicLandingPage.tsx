import { COMPANY_CAPABILITIES } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { buildFaqJsonLd, buildOrganizationJsonLd, SeoHead } from '@/components/seo/SeoHead';
import { AsyncStateView, Button, Card, EmptyState, Notice, Skeleton } from '@/components/ui';

import { publicApi } from './api';
import { capabilityLabel } from './company-profile-ui';
import { CategoryRail } from './components/CategoryRail';
import { DiscoveryHighlights } from './components/DiscoveryHighlights';
import { type DiscoveryMode, DiscoverySearchBar } from './components/DiscoverySearchBar';
import { PartnerBannerStrip } from './components/PartnerBannerStrip';
import { ServiceBannerCarousel } from './components/ServiceBannerCarousel';
import { SourcingProductGrid, SourcingProductTile } from './components/SourcingProductTile';
import { SupplierStoreCard } from './components/SupplierStoresExplorer';
import { buildRfqPrefillPath, RFQ_NEW_PATH } from './rfq-prefill';

const GOODS_PAGE = 12;
const SUPPLIERS_PAGE = 9;

/**
 * F13 + H1.3 — Home page rebuilt from the client's 10/12/2026 design:
 *   1. CVC 3-service banner at the very top.
 *   2. Wide 2-tab search (Nguồn hàng / Nhà cung cấp).
 *   3. Category rail beside "Đã xem gần đây / Sản phẩm nổi bật".
 *   4. Full-width 6-column "Sản phẩm CVC đã tìm nguồn" grid (2 cols on phones).
 *   5. Partner ads, then services, process, FAQ and showroom.
 * The search state lives in the URL (?tab=&q=&category=) so results are shareable.
 */
export default function PublicLandingPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const mode: DiscoveryMode = searchParams.get('tab') === 'suppliers' ? 'suppliers' : 'goods';
  const q = searchParams.get('q')?.trim() ?? '';
  const category = searchParams.get('category')?.trim() ?? '';
  const capability = searchParams.get('capability')?.trim() ?? '';
  const [limit, setLimit] = useState(GOODS_PAGE);

  const updateParams = (patch: {
    tab?: DiscoveryMode;
    q?: string;
    category?: string;
    capability?: string;
  }) => {
    const next = new URLSearchParams(searchParams);
    const merged = {
      tab: patch.tab ?? mode,
      q: patch.q ?? q,
      category: patch.category ?? category,
      capability: patch.capability ?? capability,
    };
    if (merged.tab === 'suppliers') next.set('tab', 'suppliers');
    else next.delete('tab');
    if (merged.q) next.set('q', merged.q);
    else next.delete('q');
    if (merged.category) next.set('category', merged.category);
    else next.delete('category');
    if (merged.tab === 'suppliers' && merged.capability) next.set('capability', merged.capability);
    else next.delete('capability');
    setLimit(merged.tab === 'suppliers' ? SUPPLIERS_PAGE : GOODS_PAGE);
    setSearchParams(next, { replace: true, preventScrollReset: true });
  };

  const categoriesQuery = useQuery({
    queryKey: ['public', 'categories'],
    queryFn: ({ signal }) => publicApi.listCategories(signal),
    staleTime: 5 * 60_000,
  });

  const productsQuery = useQuery({
    queryKey: ['public', 'products', i18n.language, 'home', q, category, limit],
    queryFn: ({ signal }) =>
      publicApi.listProducts({ q: q || undefined, category: category || undefined, limit }, signal),
    enabled: mode === 'goods',
    placeholderData: (prev) => prev,
  });

  const featuredQuery = useQuery({
    queryKey: ['public', 'products', i18n.language, 'featured'],
    queryFn: ({ signal }) => publicApi.listProducts({ limit: 6, page: 1 }, signal),
    staleTime: 5 * 60_000,
  });

  const storesQuery = useQuery({
    queryKey: ['public', 'stores', i18n.language, 'home', q, category, capability, limit],
    queryFn: ({ signal }) =>
      publicApi.listStores(
        {
          q: q || undefined,
          category: category || undefined,
          capability: capability || undefined,
          limit,
        },
        signal,
      ),
    enabled: mode === 'suppliers',
    placeholderData: (prev) => prev,
  });

  const bannersQuery = useQuery({
    queryKey: ['public', 'partner-banners', 'home'],
    queryFn: ({ signal }) => publicApi.listPartnerBanners(undefined, signal),
    staleTime: 5 * 60_000,
  });

  const faqItems = useMemo(
    () => [
      { question: t('publicPages.home.faq1Q'), answer: t('publicPages.home.faq1A') },
      { question: t('publicPages.home.faq2Q'), answer: t('publicPages.home.faq2A') },
      { question: t('publicPages.home.faq3Q'), answer: t('publicPages.home.faq3A') },
      { question: t('publicPages.home.faq4Q'), answer: t('publicPages.home.faq4A') },
    ],
    [t],
  );

  const jsonLd = useMemo(
    () => [
      buildOrganizationJsonLd({
        name: t('brand.name'),
        legalName: t('brand.companyLegal'),
        description: t('publicPages.home.seoDesc'),
        email: 'support@cvc.vn',
        telephone: '19006868',
      }),
      buildFaqJsonLd(faqItems),
    ],
    [faqItems, t],
  );

  const categories = Array.isArray(categoriesQuery.data) ? categoriesQuery.data : [];
  const activeCategoryName = categories.find((c) => c.slug === category)?.name;
  const goods = productsQuery.data;
  const stores = storesQuery.data;

  const goodsSubtitle = q
    ? t('publicPages.discovery.resultsFor', { count: goods?.total ?? 0, query: q })
    : t('publicPages.discovery.goodsSubtitle');

  return (
    <div className="space-y-10 pb-12 pt-4 sm:pt-6">
      <SeoHead
        title={t('publicPages.home.seoTitle')}
        description={t('publicPages.home.seoDesc')}
        canonicalPath="/"
        jsonLd={jsonLd}
      />

      {/* 1 — CVC 3-service banner (PDF page 1) */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <h1 className="sr-only">{t('publicPages.home.seoTitle')}</h1>
        <ServiceBannerCarousel />
      </section>

      {/* 2–4 — Discovery hub (PDF pages 2–4, 9) */}
      <section
        aria-label={t('publicPages.discovery.hubAria')}
        className="mx-auto max-w-7xl space-y-5 px-4 sm:px-6"
      >
        <DiscoverySearchBar
          mode={mode}
          query={q}
          onModeChange={(tab) => updateParams({ tab, q: '', category: '', capability: '' })}
          onSearch={(nextQ) => updateParams({ q: nextQ })}
        />

        {mode === 'goods' ? (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
              <CategoryRail
                categories={categories}
                activeSlug={category}
                onSelect={(slug) => updateParams({ category: slug })}
              />
              <DiscoveryHighlights
                featured={featuredQuery.data?.items ?? []}
                loading={featuredQuery.isLoading}
              />
            </div>

            <div id="sourcing-products" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-xl font-extrabold text-ink sm:text-2xl">
                    {activeCategoryName ?? t('publicPages.discovery.goodsTitle')}
                  </h2>
                  <p className="mt-1 text-xs text-muted">{goodsSubtitle}</p>
                </div>
                <Link to={buildRfqPrefillPath({ title: q })}>
                  <Button variant="secondary" size="sm" icon="search">
                    {t('publicPages.discovery.sendRequest')}
                  </Button>
                </Link>
              </div>

              <AsyncStateView
                isLoading={productsQuery.isLoading}
                error={productsQuery.error}
                onRetry={() => void productsQuery.refetch()}
                loadingFallback={
                  <SourcingProductGrid>
                    {Array.from({ length: 6 }).map((_, i) => (
                      <Skeleton key={i} className="aspect-[3/4]" />
                    ))}
                  </SourcingProductGrid>
                }
              >
                {goods && goods.items.length > 0 ? (
                  <>
                    <SourcingProductGrid>
                      {goods.items.map((product, index) => (
                        <SourcingProductTile
                          key={product.id}
                          product={product}
                          priority={index < 2}
                        />
                      ))}
                    </SourcingProductGrid>
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      {goods.total > goods.items.length ? (
                        <Button
                          variant="secondary"
                          loading={productsQuery.isFetching}
                          onClick={() => setLimit((prev) => Math.min(prev + GOODS_PAGE, 48))}
                          disabled={limit >= 48}
                        >
                          {t('publicPages.discovery.loadMore')}
                        </Button>
                      ) : null}
                      <Link
                        to={`/market${category ? `?category=${encodeURIComponent(category)}` : ''}`}
                        className="text-sm font-bold text-teal hover:underline"
                      >
                        {t('publicPages.discovery.goToMarket')} →
                      </Link>
                    </div>
                  </>
                ) : (
                  <EmptyState
                    title={t('publicPages.discovery.emptyGoodsTitle')}
                    description={t('publicPages.discovery.emptyGoodsBody')}
                    action={
                      <Link to={buildRfqPrefillPath({ title: q })}>
                        <Button iconRight="arrow">{t('publicPages.discovery.askCvcToFind')}</Button>
                      </Link>
                    }
                  />
                )}
              </AsyncStateView>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
            <div className="space-y-3 self-start">
              <CategoryRail
                categories={categories}
                activeSlug={category}
                onSelect={(slug) => updateParams({ category: slug })}
              />
              <label className="block rounded-lg border border-line bg-surface p-3 text-xs font-bold text-ink">
                {t('companyProfile.directory.capabilityLabel')}
                <select
                  value={capability}
                  onChange={(e) => updateParams({ capability: e.target.value })}
                  data-testid="home-capability-filter"
                  className="mt-1.5 block w-full rounded-md border border-line bg-surface px-2.5 py-2 text-sm font-normal text-ink"
                >
                  <option value="">{t('companyProfile.directory.capabilityAll')}</option>
                  {COMPANY_CAPABILITIES.map((cap) => (
                    <option key={cap} value={cap}>
                      {capabilityLabel(t, cap)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-xl font-extrabold text-ink sm:text-2xl">
                    {t('publicPages.discovery.suppliersTitle')}
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    {q
                      ? t('publicPages.discovery.resultsFor', {
                          count: stores?.total ?? 0,
                          query: q,
                        })
                      : t('publicPages.discovery.suppliersSubtitle')}
                  </p>
                </div>
                <Link to="/gian-hang" className="text-sm font-bold text-teal hover:underline">
                  {t('publicPages.discovery.viewDirectory')} →
                </Link>
              </div>
              <AsyncStateView
                isLoading={storesQuery.isLoading}
                error={storesQuery.error}
                onRetry={() => void storesQuery.refetch()}
              >
                {stores && stores.items.length > 0 ? (
                  <>
                    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                      {stores.items.map((store) => (
                        <SupplierStoreCard key={store.id} store={store} />
                      ))}
                    </div>
                    {stores.total > stores.items.length ? (
                      <div className="flex justify-center pt-2">
                        <Button
                          variant="secondary"
                          loading={storesQuery.isFetching}
                          onClick={() => setLimit((prev) => Math.min(prev + SUPPLIERS_PAGE, 45))}
                          disabled={limit >= 45}
                        >
                          {t('publicPages.discovery.loadMore')}
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <EmptyState
                    title={t('publicPages.discovery.emptySuppliersTitle')}
                    description={t('publicPages.discovery.emptySuppliersBody')}
                    action={
                      <Link to={RFQ_NEW_PATH}>
                        <Button iconRight="arrow">{t('publicPages.discovery.askCvcToFind')}</Button>
                      </Link>
                    }
                  />
                )}
              </AsyncStateView>
            </div>
          </div>
        )}

        {/* Partner ads under the grid */}
        {bannersQuery.data && bannersQuery.data.items.length > 0 ? (
          <PartnerBannerStrip banners={bannersQuery.data.items} />
        ) : null}

        <p className="text-center text-[11px] text-muted">{t('publicPages.catalog.privacyNote')}</p>
      </section>

      {/* 3 core services + prominent risk disclosure */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {[
            {
              icon: 'globe' as const,
              title: t('services.sourcing'),
              desc: t('services.sourcingDesc'),
              cta: t('publicPages.home.serviceCtaSourcing'),
              to: '/market',
            },
            {
              icon: 'box' as const,
              title: t('services.purchasing'),
              desc: t('services.purchasingDesc'),
              cta: t('publicPages.home.serviceCtaPurchasing'),
              to: '/services?tab=purchasing',
            },
            {
              icon: 'store' as const,
              title: t('services.consignment'),
              desc: t('services.consignmentDesc'),
              cta: t('publicPages.home.serviceCtaConsignment'),
              to: '/services?tab=consignment',
            },
          ].map((card) => (
            <Card key={card.to} className="flex flex-col justify-between gap-4">
              <div>
                <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-lg bg-mint text-teal">
                  <Icon name={card.icon} size={22} />
                </div>
                <h2 className="text-lg font-bold text-ink">{card.title}</h2>
                <p className="mt-2 text-xs leading-relaxed text-muted">{card.desc}</p>
              </div>
              <Link to={card.to} className="text-xs font-bold text-teal hover:underline">
                {card.cta} →
              </Link>
            </Card>
          ))}
        </div>

        <Notice variant="warning" title={t('home.riskBannerTitle')} className="mt-8">
          {t('home.riskBannerBody')}
        </Notice>
      </section>

      {/* 4-step end-to-end process */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mb-6 max-w-2xl">
          <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
            {t('publicPages.home.howEyebrow')}
          </div>
          <h2 className="mt-1 text-2xl font-extrabold text-ink">
            {t('publicPages.home.howTitle')}
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {t('publicPages.home.howSubtitle')}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { title: t('publicPages.home.step1Title'), desc: t('publicPages.home.step1Desc') },
            { title: t('publicPages.home.step2Title'), desc: t('publicPages.home.step2Desc') },
            { title: t('publicPages.home.step3Title'), desc: t('publicPages.home.step3Desc') },
            { title: t('publicPages.home.step4Title'), desc: t('publicPages.home.step4Desc') },
          ].map((step) => (
            <Card key={step.title} className="space-y-2">
              <h3 className="text-sm font-bold text-ink">{step.title}</h3>
              <p className="text-xs leading-relaxed text-muted">{step.desc}</p>
            </Card>
          ))}
        </div>
      </section>

      {/* Concise FAQ + Showroom callout */}
      <section className="mx-auto max-w-7xl space-y-8 px-4 sm:px-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-extrabold text-ink">{t('publicPages.home.faqTitle')}</h2>
              <Link to="/contact#faq" className="text-xs font-bold text-teal hover:underline">
                {t('publicPages.home.faqViewAll')} →
              </Link>
            </div>
            <div className="space-y-2.5">
              {faqItems.map((item) => (
                <details
                  key={item.question}
                  className="rounded-lg border border-line bg-surface p-4 text-xs"
                >
                  <summary className="cursor-pointer font-bold text-ink">{item.question}</summary>
                  <p className="mt-2 leading-relaxed text-muted">{item.answer}</p>
                </details>
              ))}
            </div>
          </div>

          <Card className="flex flex-col justify-between gap-4 bg-mint/40 lg:col-span-5">
            <div className="space-y-2">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-teal text-white">
                <Icon name="store" size={20} />
              </div>
              <h2 className="text-lg font-extrabold text-ink">
                {t('publicPages.home.showroomBannerTitle')}
              </h2>
              <p className="text-xs leading-relaxed text-muted">
                {t('publicPages.home.showroomBannerBody')}
              </p>
            </div>
            <div>
              <Link to="/showroom">
                <Button iconRight="arrow">{t('publicPages.home.showroomBannerCta')}</Button>
              </Link>
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
}
