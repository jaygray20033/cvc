import { buildProductSlug, extractSkuFromProductSlug } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { buildProductJsonLd, SeoHead } from '@/components/seo/SeoHead';
import { AsyncStateView, Badge, Breadcrumb, Button, EmptyState } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/cn';

import { publicApi, type PublicProductItem, resolvePublicMediaUrl } from './api';
import { useCatalogLanguage } from './catalog-language';
import { type GalleryImage, ProductGallery, ProductLightbox } from './components/ProductGallery';
import { SourcingProductGrid, SourcingProductTile } from './components/SourcingProductTile';
import { rememberViewedProduct, useSavedProducts } from './product-memory';
import { buildRfqPrefillPath } from './rfq-prefill';

type Attribute = { label: string; value: string };

/** Specs table rows; falls back to splitting the short `spec` line ("A: x • B: y"). */
function buildAttributes(product: PublicProductItem): Attribute[] {
  if (product.specs.length) return product.specs.map((s) => ({ label: s.key, value: s.value }));
  return String(product.spec ?? '')
    .split(/[•;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = part.match(/^([^:]{1,40}):\s*(.+)$/s);
      return match
        ? { label: match[1].trim(), value: match[2].trim() }
        : { label: '', value: part };
    });
}

function safeVideoUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * F14 + H1.4 — Alibaba-style product dossier (PDF pages 7–9).
 * Left: gallery, highlights, options, specs, description, packaging, related.
 * Right (desktop, sticky): "Trao đổi nhu cầu với CVC" request box.
 * Phones: fixed bottom "Gửi yêu cầu tìm hàng" bar.
 * Public-safe: never shows purchase price or the original supplier contact.
 */
export default function ProductDetailPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const params = useParams<{ slug?: string; sku?: string }>();
  const rawSlugOrSku = params.slug ?? params.sku ?? '';
  const sku = extractSkuFromProductSlug(rawSlugOrSku);

  const [photoIndex, setPhotoIndex] = useState(0);
  const [detailZoomIndex, setDetailZoomIndex] = useState<number | null>(null);
  const [choices, setSelected] = useState<Record<number, number>>({});
  const [quantity, setQuantity] = useState('');
  const [notes, setNotes] = useState('');
  const [quantityError, setQuantityError] = useState<string | null>(null);
  const quantityRef = useRef<HTMLInputElement | null>(null);
  const { isSaved, toggle } = useSavedProducts();

  const productQuery = useQuery({
    queryKey: ['public', 'product', i18n.language, sku],
    queryFn: ({ signal }) => publicApi.getProductBySku(sku, signal),
    enabled: Boolean(sku),
    retry: (failureCount, err) => {
      if (err instanceof ApiClientError && err.status === 404) return false;
      return failureCount < 1;
    },
  });

  const { value: product, notice } = useCatalogLanguage(productQuery.data);

  const relatedQuery = useQuery({
    queryKey: ['public', 'products', i18n.language, 'related', product?.category?.slug ?? '', sku],
    queryFn: ({ signal }) =>
      publicApi.listProducts({ category: product?.category?.slug, limit: 7 }, signal),
    enabled: Boolean(product),
    staleTime: 5 * 60_000,
  });

  // Reset per-product UI state when navigating between products.
  useEffect(() => {
    setPhotoIndex(0);
    setSelected({});
    setQuantity('');
    setNotes('');
    setQuantityError(null);
  }, [sku]);

  useEffect(() => {
    if (productQuery.data) rememberViewedProduct(productQuery.data);
  }, [productQuery.data]);

  const canonicalSlug = productQuery.data
    ? buildProductSlug(productQuery.data.name, productQuery.data.sku)
    : rawSlugOrSku;
  const canonicalPath = `/san-pham/${encodeURIComponent(canonicalSlug)}`;

  const galleryImages = useMemo<GalleryImage[]>(() => {
    if (!product) return [];
    return product.images
      .map((img, i) => {
        // Same resolution order as the old page: public-media key first, then file service.
        const src =
          resolvePublicMediaUrl(img.s3Key) ?? resolvePublicMediaUrl(null, img.fileObjectId);
        return src ? { src, alt: img.alt ?? `${product.name} — ${i + 1}` } : null;
      })
      .filter((item): item is GalleryImage => item !== null);
  }, [product]);

  const attributes = useMemo(() => (product ? buildAttributes(product) : []), [product]);
  const options = product?.options ?? [];
  const videoUrl = safeVideoUrl(product?.videoUrl);
  const details = product
    ? (
        [
          [t('publicPages.productDetail.packaging'), product.packagingInfo],
          [t('publicPages.productDetail.delivery'), product.deliveryInfo],
          [t('publicPages.productDetail.certification'), product.certificationInfo],
        ] as Array<[string, string | null | undefined]>
      ).filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()))
    : [];
  const description = product?.description?.trim() || '';
  const related = (relatedQuery.data?.items ?? []).filter((p) => p.sku !== sku).slice(0, 6);

  const jsonLd = useMemo(() => {
    if (!product) return undefined;
    return buildProductJsonLd({
      sku: product.sku,
      name: product.name,
      description: description || product.spec || product.name,
      category: product.category?.name ?? null,
      images: galleryImages.map((g) => g.src),
      canonicalPath,
    });
  }, [canonicalPath, description, galleryImages, product]);

  const isNotFound =
    productQuery.error instanceof ApiClientError && productQuery.error.status === 404;

  const selected = options.map((option, i) => option.values[choices[i] ?? -1]);
  const selectedOptions = options
    .map((opt, i) => (selected[i] ? `${opt.label}: ${selected[i]}` : null))
    .filter((value): value is string => Boolean(value));

  const submitRequest = (e?: FormEvent) => {
    e?.preventDefault();
    if (!product) return;
    const qty = Number(quantity);
    if (!quantity || !Number.isInteger(qty) || qty < 1) {
      setQuantityError(t('publicPages.productDetail.quantityRequired'));
      quantityRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      quantityRef.current?.focus();
      return;
    }
    setQuantityError(null);
    navigate(
      buildRfqPrefillPath({
        title: product.name,
        sku: product.sku,
        quantity: qty,
        note: notes,
        options: selectedOptions,
        storeSlug: product.store?.slug,
        storeName: product.store?.name,
        referenceProductId: product.id,
        categoryId: product.category?.id,
        categoryName: product.category?.name,
        categorySlug: product.category?.slug,
      }),
    );
  };

  const requestLabel = product?.store
    ? t('publicPages.productDetail.requestViaCvc')
    : t('publicPages.productDetail.requestSourcing');

  const jump = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 pt-6 pb-28 sm:px-6 lg:pb-12">
      <SeoHead
        title={
          product ? `${product.name} (${product.sku}) | CVC` : t('publicPages.catalog.seoTitle')
        }
        description={description || product?.spec || t('publicPages.catalog.seoDesc')}
        canonicalPath={canonicalPath}
        ogType="product"
        jsonLd={jsonLd}
      />

      <Breadcrumb
        items={[
          { label: t('nav.home'), to: '/' },
          product?.store
            ? {
                label: product.store.name,
                to: `/gian-hang/${encodeURIComponent(product.store.slug)}`,
              }
            : { label: t('publicPages.productDetail.breadcrumbCases'), to: '/market' },
          ...(product?.category
            ? [
                {
                  label: product.category.name,
                  to: `/market?category=${encodeURIComponent(product.category.slug)}`,
                },
              ]
            : []),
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
            <div
              className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start"
              data-testid="product-detail-layout"
            >
              <div className="min-w-0 space-y-6">
                {/* Intro: gallery + key info */}
                <section className="grid grid-cols-1 gap-6 rounded-lg border border-line bg-surface p-4 md:grid-cols-2 sm:p-5">
                  <div className="space-y-3">
                    {galleryImages.length > 0 ? (
                      <ProductGallery
                        images={galleryImages}
                        index={photoIndex}
                        onIndexChange={setPhotoIndex}
                      />
                    ) : (
                      <div className="flex aspect-square flex-col items-center justify-center gap-2 rounded-lg border border-line bg-surface-alt text-muted">
                        <Icon name="box" size={40} className="text-teal/80" />
                        <span className="text-xs">{t('publicPages.productDetail.noImage')}</span>
                      </div>
                    )}
                    {videoUrl ? (
                      <a
                        href={videoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-teal hover:underline"
                      >
                        <Icon name="play" size={14} />
                        {t('publicPages.productDetail.watchVideo')} ↗
                      </a>
                    ) : null}
                  </div>

                  <div className="space-y-4">
                    <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
                      {product.category?.name ?? t('nav.market')} ·{' '}
                      {product.store
                        ? t('publicPages.productDetail.eyebrowStore')
                        : t('publicPages.productDetail.eyebrowCase')}
                    </div>
                    <h1 className="text-xl font-extrabold leading-snug text-ink sm:text-2xl">
                      {product.name}
                    </h1>
                    {notice}

                    {product.store ? (
                      <Link
                        to={`/gian-hang/${encodeURIComponent(product.store.slug)}`}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-teal hover:underline"
                      >
                        <Icon name="store" size={14} />
                        {t('publicStores.fromStoreLabel', { name: product.store.name })}
                        {product.store.verifiedBadge ? (
                          <Badge tone="teal">{t('publicStores.verifiedBadge')}</Badge>
                        ) : null}
                      </Link>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-mint px-2.5 py-1 text-[11px] font-bold text-teal">
                        <Icon name="check" size={13} />
                        {t('publicPages.productDetail.caseStatus')}
                      </span>
                    )}

                    {product.spec && product.specs.length > 0 ? (
                      <p className="text-sm leading-relaxed text-muted">{product.spec}</p>
                    ) : null}

                    {attributes.length > 0 ? (
                      <div>
                        <h2 className="mb-1.5 text-sm font-bold text-ink">
                          {t('publicPages.productDetail.highlights')}
                        </h2>
                        <ul className="space-y-1 text-[13px] text-ink">
                          {attributes.slice(0, 4).map((attr, i) => (
                            <li key={`${attr.label}-${i}`} className="flex gap-1.5">
                              <span aria-hidden className="text-teal">
                                •
                              </span>
                              <span>
                                {attr.label ? <strong>{attr.label}</strong> : null}
                                {attr.label ? ' · ' : null}
                                {attr.value}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone="gray">
                        {t('publicPages.catalog.moqBadge', { moq: product.moq })}
                      </Badge>
                      {product.leadTimeDays ? (
                        <Badge tone="blue">
                          {t('publicPages.catalog.leadTimeBadge', { days: product.leadTimeDays })}
                        </Badge>
                      ) : null}
                    </div>

                    {options.map((opt, i) => (
                      <div key={`${opt.label}-${i}`} className="space-y-1.5">
                        <div className="text-xs font-bold text-ink">
                          {opt.label}
                          {selected[i] ? (
                            <span className="ml-1.5 font-semibold text-teal">{selected[i]}</span>
                          ) : null}
                        </div>
                        <div
                          role="radiogroup"
                          aria-label={opt.label}
                          className="flex flex-wrap gap-2"
                        >
                          {opt.values.map((value, j) => {
                            const active = selected[i] === value;
                            return (
                              <button
                                key={value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                data-testid="product-option-chip"
                                onClick={() =>
                                  setSelected((prev) => ({ ...prev, [i]: active ? -1 : j }))
                                }
                                className={cn(
                                  'rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors',
                                  active
                                    ? 'border-teal bg-mint text-teal'
                                    : 'border-line bg-surface text-ink hover:border-teal/60',
                                )}
                              >
                                {value}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                    <Button
                      variant="secondary"
                      size="sm"
                      icon="heart"
                      aria-pressed={isSaved(product.sku)}
                      onClick={() => toggle(productQuery.data!)}
                    >
                      {isSaved(product.sku)
                        ? t('publicPages.productDetail.saved')
                        : t('publicPages.productDetail.save')}
                    </Button>
                  </div>
                </section>

                {/* In-page jump nav */}
                <nav
                  aria-label={t('publicPages.productDetail.sectionsAria')}
                  className="sticky top-[108px] z-10 -mx-1 flex gap-1 overflow-x-auto rounded-lg border border-line bg-surface/95 p-1 backdrop-blur lg:top-[68px]"
                >
                  {[
                    attributes.length
                      ? ['pd-specs', t('publicPages.productDetail.navSpecs')]
                      : null,
                    description || galleryImages.length > 1
                      ? ['pd-description', t('publicPages.productDetail.navDescription')]
                      : null,
                    details.length
                      ? ['pd-details', t('publicPages.productDetail.navDetails')]
                      : null,
                    related.length
                      ? ['pd-related', t('publicPages.productDetail.navRelated')]
                      : null,
                  ]
                    .filter((entry): entry is [string, string] => entry !== null)
                    .map(([id, label]) => (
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

                {attributes.length ? (
                  <section
                    id="pd-specs"
                    className="scroll-mt-40 rounded-lg border border-line bg-surface p-4 sm:p-5"
                  >
                    <h2 className="mb-3 text-lg font-extrabold text-ink">
                      {t('publicPages.catalog.detailSpecsHeading')}
                    </h2>
                    <table
                      className="w-full border-collapse text-[13px]"
                      data-testid="product-specs"
                    >
                      <tbody>
                        {attributes.map((attr, i) => (
                          <tr
                            key={`${attr.label}-${i}`}
                            className="border-t border-line first:border-t-0"
                          >
                            {attr.label ? (
                              <>
                                <th
                                  scope="row"
                                  className="w-2/5 bg-surface-alt px-3 py-2 text-left font-semibold text-muted"
                                >
                                  {attr.label}
                                </th>
                                <td className="px-3 py-2 text-ink">{attr.value}</td>
                              </>
                            ) : (
                              <td colSpan={2} className="px-3 py-2 text-ink">
                                {attr.value}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                ) : null}

                {description || galleryImages.length > 1 ? (
                  <section
                    id="pd-description"
                    className="scroll-mt-40 space-y-3 rounded-lg border border-line bg-surface p-4 sm:p-5"
                  >
                    <h2 className="text-lg font-extrabold text-ink">
                      {t('publicPages.productDetail.descriptionHeading')}
                    </h2>
                    {description ? (
                      <p className="whitespace-pre-line text-sm leading-relaxed text-ink">
                        {description}
                      </p>
                    ) : null}
                    {galleryImages.length > 1 ? (
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {galleryImages.slice(1).map((img, i) => (
                          <button
                            key={`${img.src}-${i}`}
                            type="button"
                            onClick={() => setDetailZoomIndex(i + 1)}
                            aria-label={t('publicPages.productDetail.zoomImageN', { n: i + 2 })}
                            className="overflow-hidden rounded-md border border-line bg-surface-alt"
                          >
                            <img
                              src={img.src}
                              alt={img.alt}
                              loading="lazy"
                              className="aspect-square w-full object-cover"
                            />
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {details.length ? (
                  <section
                    id="pd-details"
                    className="scroll-mt-40 rounded-lg border border-line bg-surface p-4 sm:p-5"
                  >
                    <h2 className="mb-3 text-lg font-extrabold text-ink">
                      {t('publicPages.productDetail.detailsHeading')}
                    </h2>
                    <dl className="divide-y divide-line text-[13px]">
                      {details.map(([label, value]) => (
                        <div key={label} className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-3">
                          <dt className="font-semibold text-muted">{label}</dt>
                          <dd className="whitespace-pre-line text-ink sm:col-span-2">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ) : null}

                <p className="text-[11px] text-muted">{t('publicPages.catalog.privacyNote')}</p>

                {related.length ? (
                  <section id="pd-related" className="scroll-mt-40 space-y-3">
                    <div className="flex items-end justify-between gap-3">
                      <h2 className="text-lg font-extrabold text-ink">
                        {t('publicPages.productDetail.relatedHeading')}
                      </h2>
                      <Link to="/market" className="text-xs font-bold text-teal hover:underline">
                        {t('publicPages.discovery.goToMarket')} →
                      </Link>
                    </div>
                    <SourcingProductGrid>
                      {related.map((item) => (
                        <SourcingProductTile key={item.id} product={item} />
                      ))}
                    </SourcingProductGrid>
                  </section>
                ) : null}
              </div>

              {/* Sticky request box (desktop) / inline form (mobile) */}
              <aside
                aria-labelledby="pd-request-title"
                data-testid="product-request-box"
                className="rounded-lg border border-teal/40 bg-surface p-4 shadow-card sm:p-5 lg:sticky lg:top-[84px]"
              >
                <h2 id="pd-request-title" className="text-base font-extrabold text-ink">
                  {t('publicPages.productDetail.requestTitle')}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  {t('publicPages.productDetail.requestBody')}
                </p>
                <form onSubmit={submitRequest} className="mt-4 space-y-3" noValidate>
                  <div className="rounded-md bg-surface-alt px-3 py-2 text-xs">
                    <div className="font-bold text-ink">{product.name}</div>
                    {selectedOptions.length ? (
                      <div className="mt-0.5 text-teal">{selectedOptions.join(' · ')}</div>
                    ) : options.length ? (
                      <div className="mt-0.5 text-muted">
                        {t('publicPages.productDetail.pickOptionHint')}
                      </div>
                    ) : null}
                  </div>
                  <label className="block text-xs font-bold text-ink">
                    {t('publicPages.productDetail.quantityLabel')}
                    <input
                      ref={quantityRef}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      value={quantity}
                      onChange={(e) => {
                        setQuantity(e.target.value);
                        if (quantityError) setQuantityError(null);
                      }}
                      placeholder={t('publicPages.productDetail.quantityPlaceholder')}
                      aria-invalid={Boolean(quantityError)}
                      aria-describedby="pd-qty-hint"
                      data-testid="product-request-quantity"
                      className={cn(
                        'mt-1 block w-full rounded-md border bg-surface px-3 py-2 text-sm font-normal text-ink outline-none focus:ring-2 focus:ring-teal',
                        quantityError ? 'border-danger' : 'border-line',
                      )}
                    />
                    <span
                      id="pd-qty-hint"
                      className={cn(
                        'mt-1 block text-[11px] font-normal',
                        quantityError ? 'text-danger' : 'text-muted',
                      )}
                    >
                      {quantityError ??
                        t('publicPages.productDetail.moqHint', { moq: product.moq })}
                    </span>
                  </label>
                  <label className="block text-xs font-bold text-ink">
                    {t('publicPages.productDetail.notesLabel')}
                    <textarea
                      rows={3}
                      maxLength={1000}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={t('publicPages.productDetail.notesPlaceholder')}
                      data-testid="product-request-notes"
                      className="mt-1 block w-full resize-y rounded-md border border-line bg-surface px-3 py-2 text-sm font-normal text-ink outline-none focus:ring-2 focus:ring-teal"
                    />
                  </label>
                  <Button
                    type="submit"
                    fullWidth
                    iconRight="arrow"
                    data-testid="product-request-submit"
                  >
                    {requestLabel}
                  </Button>
                  {!isAuthenticated ? (
                    <p className="text-center text-[11px] text-muted">
                      {t('publicPages.productDetail.loginHint')}
                    </p>
                  ) : null}
                </form>
              </aside>
            </div>
          ) : null}
        </AsyncStateView>
      )}

      {product ? (
        <div
          data-testid="product-mobile-bar"
          className="pb-safe fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t border-line bg-surface px-4 pt-2.5 shadow-elevated lg:hidden"
        >
          <button
            type="button"
            onClick={() => toggle(productQuery.data!)}
            aria-pressed={isSaved(product.sku)}
            aria-label={
              isSaved(product.sku)
                ? t('publicPages.productDetail.saved')
                : t('publicPages.productDetail.save')
            }
            className={cn(
              'mb-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border',
              isSaved(product.sku) ? 'border-danger/40 text-danger' : 'border-line text-muted',
            )}
          >
            <Icon
              name="heart"
              size={18}
              className={isSaved(product.sku) ? 'fill-current' : undefined}
            />
          </button>
          <Button className="mb-2.5 h-11 flex-1" iconRight="arrow" onClick={() => submitRequest()}>
            {requestLabel}
          </Button>
        </div>
      ) : null}

      {detailZoomIndex !== null && galleryImages.length ? (
        <ProductLightbox
          images={galleryImages}
          index={detailZoomIndex}
          onIndexChange={setDetailZoomIndex}
          onClose={() => setDetailZoomIndex(null)}
        />
      ) : null}
    </div>
  );
}
