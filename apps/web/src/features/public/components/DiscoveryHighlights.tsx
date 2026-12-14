import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { ResponsiveImage, Skeleton } from '@/components/ui';

import { type PublicProductItem } from '../api';
import { useCatalogLanguage } from '../catalog-language';
import { type ProductSnapshot, toProductSnapshot, useRecentProducts } from '../product-memory';

/**
 * H1.3 — Discovery cards next to the category rail (PDF page 3): shows up to 3
 * "Đã xem gần đây" products from this browser, topped up with featured
 * products ("Sản phẩm nổi bật") for first-time visitors.
 */
export function DiscoveryHighlights({
  featured,
  loading,
}: {
  featured: PublicProductItem[];
  loading: boolean;
}) {
  const { t } = useTranslation();
  const recent = useRecentProducts();
  const history = recent.slice(0, 3).map((snapshot) => {
    const current = featured.find((p) => p.sku === snapshot.sku);
    return current ? toProductSnapshot(current) : snapshot;
  });
  const fill = featured
    .map(toProductSnapshot)
    .filter((item) => !history.some((viewed) => viewed.sku === item.sku));
  const cards: ProductSnapshot[] = [...history, ...fill].slice(0, 3);
  const heading = history.length
    ? t('publicPages.discovery.recentlyViewed')
    : t('publicPages.discovery.featured');

  return (
    <section
      aria-label={heading}
      data-testid="discovery-highlights"
      className="flex flex-col rounded-lg border border-line bg-surface p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-extrabold text-ink">
          <Icon name={history.length ? 'clock' : 'heart'} size={16} className="text-teal" />
          {heading}
        </h2>
        <Link to="/market" className="text-xs font-bold text-teal hover:underline">
          {t('publicPages.discovery.goToMarket')} →
        </Link>
      </div>

      {loading && cards.length === 0 ? (
        <div className="grid flex-1 grid-cols-3 gap-3">
          <Skeleton className="aspect-[4/5]" />
          <Skeleton className="aspect-[4/5]" />
          <Skeleton className="aspect-[4/5]" />
        </div>
      ) : cards.length === 0 ? (
        <p className="text-xs text-muted">{t('publicPages.discovery.emptyHighlights')}</p>
      ) : (
        <div className="grid flex-1 grid-cols-3 gap-3">
          {cards.map((item, index) => (
            <Highlight key={item.sku} source={item} index={index} />
          ))}
        </div>
      )}
    </section>
  );
}
function Highlight({ source, index }: { source: ProductSnapshot; index: number }) {
  const { value: item, notice } = useCatalogLanguage(source);
  return (
    <div className="min-w-0">
      {' '}
      <Link
        to={`/san-pham/${encodeURIComponent(item.slug)}`}
        className="group flex flex-col overflow-hidden rounded-md border border-line bg-surface-alt"
      >
        {item.imageSrc || item.fileObjectId ? (
          <ResponsiveImage
            fileObjectId={item.fileObjectId}
            fallbackSrc={item.imageSrc}
            alt={item.name}
            priority={index === 0}
            sizes="(max-width: 1024px) 33vw, 18vw"
            className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex aspect-square items-center justify-center text-muted">
            <Icon name="box" size={28} className="text-teal/80" />
          </div>
        )}
        <strong className="line-clamp-2 bg-surface px-2 py-2 text-xs font-bold leading-snug text-ink group-hover:text-teal">
          {item.name}
        </strong>
      </Link>
      {notice}
    </div>
  );
}
