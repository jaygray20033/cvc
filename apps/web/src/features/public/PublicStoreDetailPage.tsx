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
  Card,
  CardHeader,
  Drawer,
  EmptyState,
  FormField,
  ImageGallery,
  Input,
  Notice,
  Pagination,
  Select,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { publicApi, type PublicStoreReportReason, resolvePublicMediaUrl } from './api';
import { ProductCard } from './components/ProductCard';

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

export default function PublicStoreDetailPage() {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const params = useParams<{ slug: string }>();
  const slug = params.slug ?? '';

  const [tab, setTab] = useState<'about' | 'products'>('about');
  const [prodQ, setProdQ] = useState('');
  const [prodCategory, setProdCategory] = useState('');
  const [prodPage, setProdPage] = useState(1);

  // Violation report drawer
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<PublicStoreReportReason>('DIRECT_CONTACT');
  const [reportDetails, setReportDetails] = useState('');
  const [reportEmail, setReportEmail] = useState('');
  const [reportError, setReportError] = useState<string | null>(null);

  const storeQuery = useQuery({
    queryKey: ['public', 'store-detail', slug],
    queryFn: ({ signal }) => publicApi.getStoreBySlug(slug, signal),
    enabled: Boolean(slug),
    retry: (count, err) => {
      if (err instanceof ApiClientError && err.status === 404) return false;
      return count < 1;
    },
  });

  const productsQuery = useQuery({
    queryKey: ['public', 'store-products', slug, { prodQ, prodCategory, prodPage }],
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

  const store = storeQuery.data;
  const isNotFound = storeQuery.error instanceof ApiClientError && storeQuery.error.status === 404;

  const galleryImages = useMemo(() => {
    if (!store) return [];
    return store.media
      .filter((m) => m.type === 'GALLERY')
      .map((m) => {
        const src = resolvePublicMediaUrl(m.s3Key, m.fileObjectId);
        return src ? { src, alt: m.caption ?? store.name } : null;
      })
      .filter((item): item is { src: string; alt: string } => item !== null);
  }, [store]);

  const certificateDocs = useMemo(
    () => (store ? store.media.filter((m) => m.type === 'CERTIFICATE') : []),
    [store],
  );

  const videoEmbeds = useMemo(
    () =>
      store
        ? store.media
            .filter((m) => m.type === 'VIDEO')
            .map((m) => ({
              id: m.id,
              caption: m.caption,
              embedUrl: toSafeEmbedUrl(m.videoUrl),
            }))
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

  const rfqTargetHref = store
    ? `/app/buyer/rfqs/new?store=${encodeURIComponent(store.slug)}&storeName=${encodeURIComponent(store.name)}`
    : '/app/buyer/rfqs/new';

  const handleReportSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (reportDetails.trim().length < 5) return;
    reportMutation.mutate();
  };

  const totalProducts = productsQuery.data?.total ?? 0;
  const totalProductPages = Math.max(1, Math.ceil(totalProducts / PRODUCTS_PAGE_SIZE));

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 pt-8 pb-24 sm:px-6 lg:pb-12">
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
            <div className="space-y-6">
              {/* Storefront Hero Card */}
              <Card className="overflow-hidden p-0">
                <div className="relative h-44 w-full bg-gradient-to-r from-teal/30 via-mint to-surface-alt sm:h-56">
                  {resolvePublicMediaUrl(store.bannerS3Key) ? (
                    <img
                      src={resolvePublicMediaUrl(store.bannerS3Key)!}
                      alt={store.name}
                      className="h-full w-full object-cover"
                    />
                  ) : null}
                  {store.isSponsored ? (
                    <span className="absolute top-3 right-3">
                      <Badge tone="orange">
                        {store.sponsoredLabel ?? t('publicStores.sponsoredBadge')}
                      </Badge>
                    </span>
                  ) : null}
                </div>

                <div className="space-y-4 p-5 sm:p-6">
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                    <div className="flex items-start gap-4">
                      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
                        {resolvePublicMediaUrl(store.logoS3Key) ? (
                          <img
                            src={resolvePublicMediaUrl(store.logoS3Key)!}
                            alt={store.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Icon name="factory" size={28} className="text-teal" />
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h1 className="text-xl font-extrabold text-ink sm:text-2xl">
                            {store.name}
                          </h1>
                          {store.verifiedBadge ? (
                            <Badge tone="teal">{t('publicStores.verifiedBadge')}</Badge>
                          ) : null}
                        </div>

                        {store.tagline ? (
                          <p className="text-sm font-medium text-teal">{store.tagline}</p>
                        ) : null}

                        <div className="flex flex-wrap gap-2 text-xs text-muted">
                          {store.province || store.country ? (
                            <span>
                              {[store.province, store.country].filter(Boolean).join(', ')}
                            </span>
                          ) : null}
                          {store.establishedYear ? (
                            <span>· Est. {store.establishedYear}</span>
                          ) : null}
                          <span>
                            · {t('publicStores.productCountBadge', { count: store.productCount })}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <Link to={rfqTargetHref}>
                        <Button iconRight="arrow">
                          {t('publicStores.requestQuoteForStoreCta')}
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

                  <dl className="grid grid-cols-1 gap-3 rounded-lg border border-line bg-surface-alt/40 p-4 text-xs sm:grid-cols-4">
                    <div>
                      <dt className="text-muted">{t('publicStores.scaleLabel')}</dt>
                      <dd className="mt-0.5 font-bold text-ink">{store.factoryScale ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">MOQ</dt>
                      <dd className="mt-0.5 font-bold text-ink">{store.moqSummary ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('publicStores.leadTimeLabel')}</dt>
                      <dd className="mt-0.5 font-bold text-ink">{store.leadTimeSummary ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('publicStores.industryLabel')}</dt>
                      <dd className="mt-0.5 font-bold text-ink">{store.industrySummary ?? '—'}</dd>
                    </div>
                  </dl>
                </div>
              </Card>

              <Notice variant="info">{t('publicStores.intermediationNote')}</Notice>

              <Tabs
                value={tab}
                onChange={(next) => setTab(next as 'about' | 'products')}
                ariaLabel={store.name}
                items={[
                  {
                    key: 'about',
                    label: t('publicStores.tabAbout'),
                    content: (
                      <div className="space-y-6">
                        <Card className="space-y-3">
                          <CardHeader title={t('publicStores.aboutHeading')} />
                          <p className="whitespace-pre-line text-sm leading-relaxed text-ink">
                            {store.description ?? '—'}
                          </p>
                          {store.certificatesSummary ? (
                            <div className="rounded-md border border-line bg-surface-alt/50 p-3 text-xs">
                              <strong className="text-ink">
                                {t('publicStores.certificatesHeading')}:
                              </strong>{' '}
                              <span className="text-muted">{store.certificatesSummary}</span>
                            </div>
                          ) : null}
                        </Card>

                        {galleryImages.length > 0 ? (
                          <Card className="space-y-3">
                            <CardHeader title={t('publicStores.factoryGalleryHeading')} />
                            <ImageGallery images={galleryImages} />
                          </Card>
                        ) : null}

                        {certificateDocs.length > 0 ? (
                          <Card className="space-y-3">
                            <CardHeader title={t('publicStores.certificatesHeading')} />
                            <div className="flex flex-wrap gap-3">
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
                          </Card>
                        ) : null}

                        {videoEmbeds.length > 0 ? (
                          <Card className="space-y-4">
                            <CardHeader title={t('publicStores.videosHeading')} />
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
                          </Card>
                        ) : null}
                      </div>
                    ),
                  },
                  {
                    key: 'products',
                    label: `${t('publicStores.tabProducts')} (${store.productCount})`,
                    content: (
                      <div className="space-y-5">
                        <Card className="grid grid-cols-1 items-end gap-4 sm:grid-cols-12">
                          <div className="sm:col-span-6">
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
                          </div>
                          <div className="sm:col-span-6">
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
                        </Card>

                        <AsyncStateView
                          isLoading={productsQuery.isLoading}
                          error={productsQuery.error}
                          onRetry={() => void productsQuery.refetch()}
                        >
                          {productsQuery.data && productsQuery.data.items.length > 0 ? (
                            <div className="space-y-5">
                              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                                {productsQuery.data.items.map((item) => (
                                  <ProductCard key={item.id} product={item} />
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
                      </div>
                    ),
                  },
                ]}
              />

              {/* Sticky bottom mobile CTA bar (G9) */}
              <div className="pb-safe fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 shadow-lg lg:hidden">
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold text-ink">{store.name}</div>
                  <div className="text-[10px] text-muted">{t('publicStores.verifiedBadge')}</div>
                </div>
                <Link to={rfqTargetHref}>
                  <Button size="sm" iconRight="arrow">
                    {t('publicStores.requestQuoteShort')}
                  </Button>
                </Link>
              </div>
            </div>
          ) : null}
        </AsyncStateView>
      )}

      {/* Report Violation Drawer (G7 / G9) */}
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
