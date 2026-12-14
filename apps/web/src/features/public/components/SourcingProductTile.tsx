import { buildProductSlug } from '@cvc/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { ResponsiveImage } from '@/components/ui';
import { cn } from '@/lib/cn';

import { type PublicProductItem, resolvePublicMediaUrl } from '../api';
import { useCatalogLanguage } from '../catalog-language';
import { useSavedProducts } from '../product-memory';
import { buildRfqPrefillPath } from '../rfq-prefill';

/**
 * H1.3 — Compact Alibaba-style tile for the full-width 6-column home grid
 * ("Sản phẩm CVC đã tìm nguồn"). Shows image, name, short spec and the CVC
 * dossier badge. Never shows purchase price or the original supplier.
 */
export function SourcingProductTile({
  product: source,
  priority = false,
}: {
  product: PublicProductItem;
  priority?: boolean;
}) {
  const { t } = useTranslation();
  const { isSaved, toggle } = useSavedProducts();
  const { value: product, notice } = useCatalogLanguage(source);
  const saved = isSaved(product.sku);
  const detailPath = `/san-pham/${encodeURIComponent(buildProductSlug(source.name, source.sku))}`;
  const image = product.images[0];
  const imgSrc = image ? resolvePublicMediaUrl(image.s3Key) : null;

  return (
    <article
      data-testid="sourcing-product-tile"
      className="group relative flex h-full flex-col overflow-hidden rounded-lg border border-line bg-surface transition-shadow hover:shadow-elevated"
    >
      <button
        type="button"
        onClick={() => toggle(source)}
        aria-pressed={saved}
        aria-label={
          saved
            ? t('publicPages.discovery.unsaveAria', { name: product.name })
            : t('publicPages.discovery.saveAria', { name: product.name })
        }
        className={cn(
          'absolute top-2 right-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border bg-surface/90 shadow-sm backdrop-blur transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal',
          saved ? 'border-danger/40 text-danger' : 'border-line text-muted hover:text-danger',
        )}
      >
        <Icon name="heart" size={15} className={saved ? 'fill-current' : undefined} />
      </button>

      <Link to={detailPath} className="relative block bg-surface-alt" tabIndex={-1} aria-hidden>
        {imgSrc || image?.fileObjectId ? (
          <ResponsiveImage
            fileObjectId={image?.fileObjectId}
            fallbackSrc={imgSrc}
            alt=""
            priority={priority}
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, (max-width: 1280px) 25vw, 16vw"
            className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex aspect-square w-full flex-col items-center justify-center gap-1.5 text-muted">
            <Icon name="box" size={28} className="text-teal/80" />
          </div>
        )}
      </Link>

      <div className="flex flex-1 flex-col gap-1.5 p-2.5 sm:p-3">
        <Link
          to={detailPath}
          className="line-clamp-2 text-[13px] font-bold leading-snug text-ink hover:text-teal"
        >
          {product.name}
        </Link>
        {notice}
        {product.spec ? (
          <p className="line-clamp-1 text-[11px] text-muted">{product.spec}</p>
        ) : null}
        <div className="mt-auto flex items-center gap-1 pt-1 text-[10.5px] font-semibold text-teal">
          <Icon name="check" size={12} />
          <span className="truncate">{t('publicPages.discovery.dossierBadge')}</span>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-line pt-2 text-[11px] font-bold">
          <Link to={detailPath} className="text-teal hover:underline">
            {t('publicPages.discovery.viewDossier')}
          </Link>
          <Link
            to={buildRfqPrefillPath({ title: product.name, sku: product.sku })}
            className="truncate text-muted hover:text-teal"
          >
            {t('publicPages.discovery.findSimilar')}
          </Link>
        </div>
      </div>
    </article>
  );
}

/** Grid wrapper: 2 cols mobile → 3 → 4 → 6 on wide desktop (PDF page 4). */
export function SourcingProductGrid({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-testid="sourcing-product-grid"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-6"
    >
      {children}
    </div>
  );
}
