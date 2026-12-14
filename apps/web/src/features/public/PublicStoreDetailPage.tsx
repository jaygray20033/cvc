import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { SeoHead } from '@/components/seo/SeoHead';
import {
  AsyncStateView,
  Badge,
  Breadcrumb,
  Button,
  Drawer,
  EmptyState,
  FormField,
  Input,
  Notice,
  Pagination,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/cn';

import {
  publicApi,
  type PublicProductItem,
  type PublicStoreReportReason,
  resolvePublicMediaUrl,
} from './api';
import { useCatalogLanguage } from './catalog-language';
import { capabilityLabel, fieldLabel, sectionTitle } from './company-profile-ui';
import { type GalleryImage, ProductGallery } from './components/ProductGallery';
import { SourcingProductGrid, SourcingProductTile } from './components/SourcingProductTile';
import { buildRfqPrefillPath } from './rfq-prefill';

const PRODUCTS_PAGE_SIZE = 12;

function toSafeEmbedUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      return id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}` : null;
    }
    if (host.includes('youtube.com')) {
      if (parsed.pathname.startsWith('/embed/')) return parsed.toString();
      const v = parsed.searchParams.get('v');
      return v ? `https://www.youtube.com/embed/${encodeURIComponent(v)}` : null;
    }
    if (host === 'player.vimeo.com') return parsed.toString();
    if (host.includes('vimeo.com')) {
      const id = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      return id && /^\d+$/.test(id) ? `https://player.vimeo.com/video/${id}` : null;
    }
    return null;
  } catch {
    return null;
  }
}

function safeHttps(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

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
 * G9 + H2 — Public company profile (client design page 5):
 *  hero (identity, intro, capability chips | factory gallery + video/360 links),
 *  featured products, section nav, dynamic "Hồ sơ công ty" groups (empty ones
 *  hidden), reviews, filterable products, and a sticky "Trao đổi qua CVC" box.
 * Never shows contacts, addresses, legal identifiers or prices.
 */
export default function PublicStoreDetailPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const params = useParams<{ slug: string }>();
  const slug = params.slug ?? '';

  const [photoIndex, setPhotoIndex] = useState(0);
  const [prodQ, setProdQ] = useState('');
  const [prodCategory, setProdCategory] = useState('');
  const [prodPage, setProdPage] = useState(1);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<PublicStoreReportReason>('DIRECT_CONTACT');
  const [reportDetails, setReportDetails] = useState('');
  const [reportEmail, setReportEmail] = useState('');
  const [reportError, setReportError] = useState<string | null>(null);

  const storeQuery = useQuery({
    queryKey: ['public', 'store-detail', i18n.language, slug],
    queryFn: ({ signal }) => publicApi.getStoreBySlug(slug, signal),
    enabled: Boolean(slug),
    retry: (count, err) => {
      if (err instanceof ApiClientError && err.status === 404) return false;
      return count < 1;
    },
  });

  const featuredQuery = useQuery({
    queryKey: ['public', 'store-products', i18n.language, slug, 'featured'],
    queryFn: ({ signal }) => publicApi.listStoreProducts(slug, { page: 1, limit: 6 }, signal),
    enabled: Boolean(slug) && Boolean(storeQuery.data),
  });

  const productsQuery = useQuery({
    queryKey: ['public', 'store-products', i18n.language, slug, { prodQ, prodCategory, prodPage }],
    queryFn: ({ signal }) =>
      publicApi.listStoreProducts(
        slug,
        {
          q: prodQ.trim() || undefined,
          category: prodCategory || undefined,
          page: prodPage,
          limit: PRODUCTS_PAGE_SIZE,
        },
        signal,
      ),
    enabled: Boolean(slug) && Boolean(storeQuery.data),
  });

  const reportMutation = useMutation({
    mutationFn: () =>
      publicApi.reportStore(slug, {
        reason: reportReason,
        details: reportDetails.trim(),
        reporterEmail: reportEmail.trim() || undefined,
      }),
    onSuccess: (res) => {
      setReportOpen(false);
      setReportDetails('');
      setReportError(null);
      pushToast(res.message);
    },
    onError: (err) => {
      setReportError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const { value: store, notice } = useCatalogLanguage(storeQuery.data);
  const isNotFound = storeQuery.error instanceof ApiClientError && storeQuery.error.status === 404;

  const factoryPhotos = useMemo<GalleryImage[]>(() => {
    if (!store) return [];
    return store.media
      .filter((m) => m.type === 'GALLERY')
      .map((m, i) => {
        const src = resolvePublicMediaUrl(m.s3Key, m.fileObjectId);
        return src
          ? { src, alt: m.caption ?? t('companyProfile.profile.factoryPhotoAlt', { n: i + 1 }) }
          : null;
      })
      .filter((item): item is GalleryImage => item !== null);
  }, [store, t]);

  const certificateDocs = useMemo(
    () => (store ? store.media.filter((m) => m.type === 'CERTIFICATE') : []),
    [store],
  );

  const videoEmbeds = useMemo(
    () =>
      store
        ? store.media
            .filter((m) => m.type === 'VIDEO')
            .map((m) => ({ id: m.id, caption: m.caption, embedUrl: toSafeEmbedUrl(m.videoUrl) }))
            .filter((v): v is { id: string; caption: string | null; embedUrl: string } =>
              Boolean(v.embedUrl),
            )
        : [],
    [store],
  );

  const storeJsonLd = useMemo(() => {
    if (!store) return undefined;
    return {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: store.name,
      description: store.tagline ?? store.description ?? store.name,
      foundingDate: store.establishedYear ? String(store.establishedYear) : undefined,
      address: {
        '@type': 'PostalAddress',
        addressRegion: store.province ?? undefined,
        addressCountry: store.country,
      },
    };
  }, [store]);

  const requestHref = (product?: PublicProductItem) =>
    buildRfqPrefillPath({
      title: product?.name ?? '',
      sku: product?.sku,
      storeSlug: store?.slug,
      storeName: store?.name,
      referenceProductId: product?.id,
      categoryId: product?.category?.id,
      categoryName: product?.category?.name,
      categorySlug: product?.category?.slug,
    });

  const handleReportSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (reportDetails.trim().length < 5) return;
    reportMutation.mutate();
  };

  const jump = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const totalProducts = productsQuery.data?.total ?? 0;
  const totalProductPages = Math.max(1, Math.ceil(totalProducts / PRODUCTS_PAGE_SIZE));
  const featured = featuredQuery.data?.items ?? [];
  const profileGroups = store?.profileGroups ?? [];
  const capabilities = store?.capabilities ?? [];
  const videoLink = safeHttps(store?.videoUrl);
  const tourLink = safeHttps(store?.tour360Url);
  const meta = store ? [store.province, store.industrySummary].filter(Boolean).join(' · ') : '';
  const basics = store
    ? (
        [
          [t('companyProfile.profile.establishedYear'), store.establishedYear?.toString()],
          [t('companyProfile.profile.scale'), store.factoryScale],
          ['MOQ', store.moqSummary],
          [t('publicStores.leadTimeLabel'), store.leadTimeSummary],
          [t('publicStores.certificatesHeading'), store.certificatesSummary],
        ] as Array<[string, string | null | undefined]>
      ).filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()))
    : [];

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 pt-6 pb-28 sm:px-6 lg:pb-12">
      <SeoHead
        title={store ? `${store.name} | CVC` : t('publicStores.seoTitle')}
        description={store?.tagline ?? store?.description ?? t('publicStores.seoDesc')}
        canonicalPath={`/gian-hang/${encodeURIComponent(slug)}`}
        jsonLd={storeJsonLd}
      />

      <Breadcrumb
        items={[
          { label: t('nav.home'), to: '/' },
          { label: t('publicStores.title'), to: '/gian-hang' },
          { label: store?.name ?? slug },
        ]}
      />

      {isNotFound ? (
        <EmptyState
          title={t('publicStores.notFoundTitle')}
          description={t('publicStores.notFoundDesc')}
          action={
            <Link to="/gian-hang">
              <Button variant="secondary" icon="chevronLeft">
                {t('publicStores.backToStores')}
              </Button>
            </Link>
          }
        />
      ) : (
        <AsyncStateView
          isLoading={storeQuery.isLoading}
          error={storeQuery.error}
          onRetry={() => void storeQuery.refetch()}
        >
          {store ? (
            <article className="space-y-5" data-testid="company-profile">
              {/* Hero: identity + gallery */}
              <section className="grid grid-cols-1 gap-6 rounded-lg border border-line bg-surface p-4 sm:p-6 lg:grid-cols-2">
                <div className="space-y-4">
                  <div className="flex items-start gap-4">
                    <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-mint text-lg font-extrabold text-teal">
                      {resolvePublicMediaUrl(store.logoS3Key) ? (
                        <img
                          src={resolvePublicMediaUrl(store.logoS3Key)!}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        initials(store.name)
                      )}
                    </span>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-xl font-extrabold text-ink sm:text-2xl">
                          {store.name}
                        </h1>
                        {notice}
                        {store.verifiedBadge ? (
                          <Badge tone="teal">{t('publicStores.verifiedBadge')}</Badge>
                        ) : null}
                        {store.isSponsored ? (
                          <Badge tone="orange">
                            {store.sponsoredLabel ?? t('publicStores.sponsoredBadge')}
                          </Badge>
                        ) : null}
                      </div>
                      {meta ? <p className="text-xs text-muted">{meta}</p> : null}
                      {store.tagline ? (
                        <p className="text-sm font-medium text-teal">{store.tagline}</p>
                      ) : null}
                    </div>
                  </div>

                  {store.description ? (
                    <p className="whitespace-pre-line text-sm leading-relaxed text-ink">
                      {store.description}
                    </p>
                  ) : null}

                  {capabilities.length ? (
                    <div className="flex flex-wrap gap-1.5" data-testid="profile-capabilities">
                      {capabilities.map((cap) => (
                        <span
                          key={cap}
                          className="rounded-full border border-teal/30 bg-mint px-2.5 py-1 text-xs font-semibold text-teal"
                        >
                          {capabilityLabel(t, cap)}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Link to={requestHref()}>
                      <Button iconRight="arrow">
                        {t('companyProfile.directory.requestViaCvc')}
                      </Button>
                    </Link>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="alert"
                      onClick={() => setReportOpen(true)}
                    >
                      {t('publicStores.reportViolationAction')}
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  {factoryPhotos.length ? (
                    <ProductGallery
                      images={factoryPhotos}
                      index={photoIndex}
                      onIndexChange={setPhotoIndex}
                    />
                  ) : (
                    <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-lg border border-line bg-surface-alt text-muted">
                      <Icon name="factory" size={32} />
                      <span className="text-xs">{t('companyProfile.profile.noFactoryPhoto')}</span>
                    </div>
                  )}
                  {videoLink || tourLink ? (
                    <div className="flex flex-wrap gap-3 text-xs font-bold">
                      {videoLink ? (
                        <a
                          href={videoLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-teal hover:underline"
                        >
                          {t('companyProfile.profile.watchVideo')} ↗
                        </a>
                      ) : null}
                      {tourLink ? (
                        <a
                          href={tourLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-teal hover:underline"
                        >
                          {t('companyProfile.profile.tour360')} ↗
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </section>

              <Notice variant="info">{t('publicStores.intermediationNote')}</Notice>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
                <div className="min-w-0 space-y-5">
                  {/* Featured products */}
                  {featuredQuery.isLoading ? (
                    <Skeleton className="h-48" />
                  ) : featured.length ? (
                    <section className="space-y-3 rounded-lg border border-line bg-surface p-4 sm:p-5">
                      <div className="flex items-center justify-between gap-3">
                        <h2 className="text-lg font-extrabold text-ink">
                          {t('companyProfile.profile.featuredProducts')}
                        </h2>
                        <button
                          type="button"
                          onClick={() => jump('profile-products')}
                          className="text-xs font-bold text-teal hover:underline"
                        >
                          {t('companyProfile.profile.viewAllProducts')}
                        </button>
                      </div>
                      <SourcingProductGrid>
                        {featured.map((item) => (
                          <SourcingProductTile key={item.id} product={item} />
                        ))}
                      </SourcingProductGrid>
                    </section>
                  ) : null}

                  <nav
                    aria-label={t('companyProfile.profile.navAria')}
                    className="sticky top-[108px] z-10 flex gap-1 overflow-x-auto rounded-lg border border-line bg-surface/95 p-1 backdrop-blur lg:top-[68px]"
                  >
                    {(
                      [
                        ['profile-details', t('companyProfile.profile.navProfile')],
                        ['profile-reviews', t('companyProfile.profile.navReviews')],
                        ['profile-products', t('companyProfile.profile.navProducts')],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => jump(id)}
                        className="shrink-0 rounded-md px-3 py-1.5 text-xs font-bold text-muted hover:bg-surface-alt hover:text-teal"
                      >
                        {label}
                      </button>
                    ))}
                  </nav>

                  {/* Dynamic company profile */}
                  <section
                    id="profile-details"
                    className="scroll-mt-40 space-y-5 rounded-lg border border-line bg-surface p-4 sm:p-5"
                  >
                    <h2 className="text-lg font-extrabold text-ink">
                      {t('companyProfile.profile.profileHeading')}
                    </h2>

                    {basics.length ? (
                      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
                        {basics.map(([label, value]) => (
                          <div key={label} className="flex gap-2 border-b border-line/60 pb-1.5">
                            <dt className="w-2/5 shrink-0 font-semibold text-muted">{label}</dt>
                            <dd className="text-ink">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}

                    {profileGroups.map((group, gi) => (
                      <div
                        key={`${group.key ?? group.title}-${gi}`}
                        className="space-y-2"
                        data-testid="profile-group"
                      >
                        <h3 className="text-sm font-extrabold text-ink">
                          {sectionTitle(t, group)}
                        </h3>
                        {group.fields.length ? (
                          <dl className="divide-y divide-line rounded-md border border-line text-[13px]">
                            {group.fields.map((field, fi) => (
                              <div
                                key={`${field.key ?? field.label}-${fi}`}
                                className="grid grid-cols-1 gap-1 px-3 py-2 sm:grid-cols-3"
                              >
                                <dt className="font-semibold text-muted">{fieldLabel(t, field)}</dt>
                                <dd className="whitespace-pre-line text-ink sm:col-span-2">
                                  {field.value}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        ) : null}
                        {group.attachments.length ? (
                          <div className="flex flex-wrap gap-2">
                            {group.attachments.map((file, ai) => {
                              const href = resolvePublicMediaUrl(file.s3Key, file.fileObjectId);
                              if (!href) return null;
                              const isImage = file.mime.startsWith('image/');
                              return (
                                <a
                                  key={file.fileObjectId}
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={cn(
                                    'inline-flex items-center gap-2 overflow-hidden rounded-md border border-line bg-surface-alt text-xs font-semibold text-ink hover:border-teal',
                                    isImage ? 'p-0' : 'px-3 py-2',
                                  )}
                                >
                                  {isImage ? (
                                    <img
                                      src={href}
                                      alt={t('companyProfile.profile.attachment', { n: ai + 1 })}
                                      loading="lazy"
                                      className="h-20 w-20 object-cover"
                                    />
                                  ) : (
                                    <>
                                      <Icon name="file" size={14} />
                                      {t('companyProfile.profile.attachment', { n: ai + 1 })}
                                    </>
                                  )}
                                </a>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    ))}

                    {certificateDocs.length ? (
                      <div className="space-y-2">
                        <h3 className="text-sm font-extrabold text-ink">
                          {t('publicStores.certificatesHeading')}
                        </h3>
                        <div className="flex flex-wrap gap-2">
                          {certificateDocs.map((doc, idx) => {
                            const docUrl = resolvePublicMediaUrl(doc.s3Key, doc.fileObjectId);
                            return docUrl ? (
                              <a
                                key={doc.id}
                                href={docUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Button variant="secondary" size="sm" icon="file">
                                  {doc.caption ?? `PDF #${idx + 1}`}
                                </Button>
                              </a>
                            ) : null;
                          })}
                        </div>
                      </div>
                    ) : null}

                    {videoEmbeds.length ? (
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {videoEmbeds.map((vid) => (
                          <div key={vid.id} className="space-y-2">
                            <div className="aspect-video overflow-hidden rounded-lg border border-line bg-black">
                              <iframe
                                src={vid.embedUrl}
                                title={vid.caption ?? store.name}
                                className="h-full w-full"
                                loading="lazy"
                                allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
                                allowFullScreen
                              />
                            </div>
                            {vid.caption ? (
                              <p className="text-xs text-muted">{vid.caption}</p>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </section>

                  <section
                    id="profile-reviews"
                    className="scroll-mt-40 space-y-2 rounded-lg border border-line bg-surface p-4 sm:p-5"
                  >
                    <h2 className="text-lg font-extrabold text-ink">
                      {t('companyProfile.profile.reviewsHeading')}
                    </h2>
                    <p className="text-xs text-muted">{t('companyProfile.profile.noReviews')}</p>
                  </section>

                  {/* All products with filters */}
                  <section
                    id="profile-products"
                    className="scroll-mt-40 space-y-4 rounded-lg border border-line bg-surface p-4 sm:p-5"
                  >
                    <h2 className="text-lg font-extrabold text-ink">
                      {t('companyProfile.profile.productsHeading')} ({store.productCount})
                    </h2>
                    <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
                      <FormField label={t('publicPages.catalog.searchLabel')}>
                        {(props) => (
                          <Input
                            {...props}
                            type="search"
                            value={prodQ}
                            onChange={(e) => {
                              setProdQ(e.target.value);
                              setProdPage(1);
                            }}
                            placeholder={t('publicPages.catalog.searchPlaceholder')}
                          />
                        )}
                      </FormField>
                      <FormField label={t('publicPages.catalog.detailCategoryLabel')}>
                        {(props) => (
                          <Select
                            {...props}
                            value={prodCategory}
                            onChange={(e) => {
                              setProdCategory(e.target.value);
                              setProdPage(1);
                            }}
                            options={[
                              { value: '', label: t('publicPages.catalog.categoryAll') },
                              ...store.categories.map((cat) => ({
                                value: cat.slug,
                                label: `${cat.name} (${cat.count})`,
                              })),
                            ]}
                          />
                        )}
                      </FormField>
                    </div>
                    <AsyncStateView
                      isLoading={productsQuery.isLoading}
                      error={productsQuery.error}
                      onRetry={() => void productsQuery.refetch()}
                    >
                      {productsQuery.data && productsQuery.data.items.length > 0 ? (
                        <div className="space-y-4">
                          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                            {productsQuery.data.items.map((item) => (
                              <div key={item.id} className="flex flex-col gap-1.5">
                                <SourcingProductTile product={item} />
                                <Link
                                  to={requestHref(item)}
                                  className="text-center text-[11px] font-bold text-teal hover:underline"
                                >
                                  {t('companyProfile.profile.askAboutProduct')}
                                </Link>
                              </div>
                            ))}
                          </div>
                          <Pagination
                            page={prodPage}
                            totalPages={totalProductPages}
                            onPageChange={(next) => setProdPage(next)}
                          />
                        </div>
                      ) : (
                        <EmptyState title={t('publicPages.catalog.emptyProductsTitle')} />
                      )}
                    </AsyncStateView>
                  </section>
                </div>

                {/* Sticky contact box (desktop) */}
                <aside
                  data-testid="company-contact-box"
                  className="hidden rounded-lg border border-teal/40 bg-surface p-5 shadow-card lg:sticky lg:top-[84px] lg:block"
                >
                  <h2 className="text-base font-extrabold text-ink">
                    {t('companyProfile.profile.contactTitle')}
                  </h2>
                  <p className="mt-1 text-sm font-semibold text-teal">{store.name}</p>
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    {t('companyProfile.profile.contactBody')}
                  </p>
                  <Link to={requestHref()} className="mt-4 block">
                    <Button fullWidth iconRight="arrow">
                      {t('companyProfile.directory.requestViaCvc')}
                    </Button>
                  </Link>
                </aside>
              </div>

              {/* Sticky bottom mobile CTA bar */}
              <div className="pb-safe fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 shadow-lg lg:hidden">
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold text-ink">{store.name}</div>
                  <div className="text-[10px] text-muted">
                    {t('companyProfile.profile.contactTitle')}
                  </div>
                </div>
                <Link to={requestHref()}>
                  <Button size="sm" iconRight="arrow">
                    {t('publicStores.requestQuoteShort')}
                  </Button>
                </Link>
              </div>
            </article>
          ) : null}
        </AsyncStateView>
      )}

      <Drawer
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title={t('publicStores.reportModalTitle')}
      >
        <form onSubmit={handleReportSubmit} className="space-y-4">
          {reportError ? <Notice variant="danger">{reportError}</Notice> : null}

          <FormField label={t('publicStores.reportReasonLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value as PublicStoreReportReason)}
                options={[
                  { value: 'DIRECT_CONTACT', label: t('publicStores.reasonDirectContact') },
                  { value: 'FAKE_INFO', label: t('publicStores.reasonFakeInfo') },
                  { value: 'COPYRIGHT', label: t('publicStores.reasonCopyright') },
                  { value: 'PROHIBITED_GOODS', label: t('publicStores.reasonProhibited') },
                  { value: 'OTHER', label: t('publicStores.reasonOther') },
                ]}
              />
            )}
          </FormField>

          <FormField label={t('publicStores.reportDetailsLabel')} required>
            {(props) => (
              <Textarea
                {...props}
                rows={4}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder={t('publicStores.reportDetailsPlaceholder')}
              />
            )}
          </FormField>

          <FormField label={t('publicStores.reportEmailLabel')}>
            {(props) => (
              <Input
                {...props}
                type="email"
                value={reportEmail}
                onChange={(e) => setReportEmail(e.target.value)}
              />
            )}
          </FormField>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setReportOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={reportDetails.trim().length < 5}
              loading={reportMutation.isPending}
            >
              {t('publicStores.submitReportAction')}
            </Button>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
