import { buildProductSlug, extractSkuFromProductSlug } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { buildProductJsonLd, SeoHead } from '@/components/seo/SeoHead';
import {
  AsyncStateView,
  Badge,
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ImageGallery,
  Notice,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { publicApi, resolvePublicMediaUrl } from './api';

export default function ProductDetailPage() {
  const { t } = useTranslation();
  const params = useParams<{ slug?: string; sku?: string }>();
  const rawSlugOrSku = params.slug ?? params.sku ?? '';
  const sku = extractSkuFromProductSlug(rawSlugOrSku);

  const productQuery = useQuery({
    queryKey: ['public', 'product', sku],
    queryFn: ({ signal }) => publicApi.getProductBySku(sku, signal),
    enabled: Boolean(sku),
    retry: (failureCount, err) => {
      if (err instanceof ApiClientError && err.status === 404) return false;
      return failureCount < 1;
    },
  });

  const product = productQuery.data;
  const canonicalSlug = product ? buildProductSlug(product.name, product.sku) : rawSlugOrSku;
  const canonicalPath = `/san-pham/${encodeURIComponent(canonicalSlug)}`;

  const galleryImages = useMemo(() => {
    if (!product) return [];
    return product.images
      .map((img) => {
        const src = resolvePublicMediaUrl(img.s3Key);
        return src ? { src, alt: img.alt ?? product.name } : null;
      })
      .filter((item): item is { src: string; alt: string } => item !== null);
  }, [product]);

  const jsonLd = useMemo(() => {
    if (!product) return undefined;
    return buildProductJsonLd({
      sku: product.sku,
      name: product.name,
      description: product.spec ?? product.name,
      category: product.category?.name ?? null,
      images: galleryImages.map((g) => g.src),
      canonicalPath,
    });
  }, [canonicalPath, galleryImages, product]);

  const isNotFound =
    productQuery.error instanceof ApiClientError && productQuery.error.status === 404;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <SeoHead
        title={
          product ? `${product.name} (${product.sku}) | CVC` : t('publicPages.catalog.seoTitle')
        }
        description={product?.spec ?? t('publicPages.catalog.seoDesc')}
        canonicalPath={canonicalPath}
        ogType="product"
        jsonLd={jsonLd}
      />

      <Breadcrumb
        items={[
          { label: t('nav.home'), to: '/' },
          { label: t('nav.market'), to: '/market' },
          { label: product?.name ?? sku },
        ]}
      />

      {isNotFound ? (
        <EmptyState
          title={t('publicPages.catalog.detailNotFoundTitle')}
          description={t('publicPages.catalog.detailNotFoundBody')}
          action={
            <Link to="/market">
              <Button variant="secondary" icon="chevronLeft">
                {t('publicPages.catalog.detailBack')}
              </Button>
            </Link>
          }
        />
      ) : (
        <AsyncStateView
          isLoading={productQuery.isLoading}
          error={productQuery.error}
          onRetry={() => void productQuery.refetch()}
        >
          {product ? (
            <div className="space-y-8">
              <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
                <div className="space-y-4 lg:col-span-6">
                  {galleryImages.length > 0 ? (
                    <>
                      <div className="overflow-hidden rounded-lg border border-line bg-surface">
                        <img
                          src={galleryImages[0].src}
                          alt={galleryImages[0].alt}
                          className="aspect-[4/3] w-full object-cover"
                        />
                      </div>
                      <ImageGallery images={galleryImages} />
                    </>
                  ) : (
                    <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-lg border border-line bg-surface-alt text-muted">
                      <Icon name="box" size={40} className="text-teal/80" />
                      <span className="font-mono text-xs">{product.sku}</span>
                    </div>
                  )}
                </div>

                <div className="space-y-5 lg:col-span-6">
                  <div className="flex flex-wrap items-center gap-2">
                    {product.category ? (
                      <Link to={`/market?category=${encodeURIComponent(product.category.slug)}`}>
                        <Badge tone="teal">{product.category.name}</Badge>
                      </Link>
                    ) : null}
                    <Badge tone="gray">
                      {t('publicPages.catalog.moqBadge', { moq: product.moq })}
                    </Badge>
                  </div>

                  <div>
                    <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">{product.name}</h1>
                    {product.spec ? (
                      <p className="mt-2 text-sm leading-relaxed text-muted">{product.spec}</p>
                    ) : null}
                  </div>

                  <dl className="grid grid-cols-1 gap-3 rounded-lg border border-line bg-surface p-4 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-muted">{t('publicPages.catalog.detailSkuLabel')}</dt>
                      <dd className="mt-0.5 font-mono font-bold text-ink">{product.sku}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('publicPages.catalog.detailCategoryLabel')}</dt>
                      <dd className="mt-0.5 font-bold text-ink">{product.category?.name ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('publicPages.catalog.detailMoqLabel')}</dt>
                      <dd className="mt-0.5 font-bold text-ink">{product.moq}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('publicPages.catalog.detailLeadTimeLabel')}</dt>
                      <dd className="mt-0.5 font-bold text-ink">
                        {product.leadTimeDays
                          ? t('publicPages.catalog.leadTimeBadge', { days: product.leadTimeDays })
                          : t('publicPages.catalog.detailLeadTimeFallback')}
                      </dd>
                    </div>
                  </dl>

                  {product.store ? (
                    <Card className="flex flex-wrap items-center justify-between gap-3 border-teal/30 bg-surface p-3.5">
                      <div className="flex items-center gap-2.5 text-xs">
                        <Icon name="store" size={18} className="text-teal" />
                        <div>
                          <div className="font-bold text-ink">
                            {t('publicStores.fromStoreLabel', { name: product.store.name })}
                          </div>
                          {product.store.verifiedBadge ? (
                            <div className="text-[11px] text-teal">
                              {t('publicStores.verifiedBadge')}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <Link to={`/gian-hang/${encodeURIComponent(product.store.slug)}`}>
                        <Button size="sm" variant="soft" iconRight="arrow">
                          {t('publicStores.viewStoreAction')}
                        </Button>
                      </Link>
                    </Card>
                  ) : null}

                  <Notice variant="info">{t('publicPages.catalog.privacyNote')}</Notice>

                  <Card className="space-y-3 bg-mint/40">
                    <h2 className="text-sm font-bold text-ink">
                      {t('publicPages.catalog.detailCtaCardTitle')}
                    </h2>
                    <p className="text-xs leading-relaxed text-muted">
                      {t('publicPages.catalog.detailCtaCardBody')}
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      {product.store ? (
                        <Link
                          to={`/app/buyer/rfqs/new?store=${encodeURIComponent(product.store.slug)}&storeName=${encodeURIComponent(product.store.name)}&title=${encodeURIComponent(product.name)}`}
                        >
                          <Button iconRight="arrow">
                            {t('publicStores.requestQuoteForStoreCta')}
                          </Button>
                        </Link>
                      ) : null}
                      <Link
                        to={`/app/buyer/rfqs/new?title=${encodeURIComponent(product.name)}&sku=${encodeURIComponent(product.sku)}`}
                      >
                        <Button variant={product.store ? 'secondary' : 'primary'} iconRight="arrow">
                          {product.store
                            ? t('publicStores.findSimilarProductCta')
                            : t('publicPages.catalog.requestSourcingCta')}
                        </Button>
                      </Link>
                      <Link to="/market">
                        <Button variant="secondary" icon="chevronLeft">
                          {t('publicPages.catalog.detailBack')}
                        </Button>
                      </Link>
                    </div>
                  </Card>
                </div>
              </div>

              <Card className="space-y-4">
                <h2 className="text-lg font-extrabold text-ink">
                  {t('publicPages.catalog.detailSpecsHeading')}
                </h2>
                {product.specs.length > 0 ? (
                  <dl className="divide-y divide-line text-xs">
                    {product.specs.map((spec) => (
                      <div
                        key={`${spec.key}-${spec.value}`}
                        className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-3"
                      >
                        <dt className="font-semibold text-muted">{spec.key}</dt>
                        <dd className="text-ink sm:col-span-2">{spec.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="text-xs text-muted">{t('publicPages.catalog.detailNoSpecs')}</p>
                )}
              </Card>
            </div>
          ) : null}
        </AsyncStateView>
      )}
    </div>
  );
}
