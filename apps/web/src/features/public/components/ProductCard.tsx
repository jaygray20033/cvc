import { buildProductSlug } from '@cvc/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { Badge, Button, Card, ResponsiveImage } from '@/components/ui';

import { type PublicProductItem, resolvePublicMediaUrl } from '../api';
import { useCatalogLanguage } from '../catalog-language';

export function ProductCard({ product: source }: { product: PublicProductItem }) {
  const { t } = useTranslation();
  const { value: product, notice } = useCatalogLanguage(source);
  const slug = buildProductSlug(source.name, source.sku);
  const detailPath = `/san-pham/${encodeURIComponent(slug)}`;
  const primaryImage = product.images[0];
  const imgSrc = primaryImage ? resolvePublicMediaUrl(primaryImage.s3Key) : null;

  return (
    <Card className="flex h-full flex-col justify-between gap-4 p-4">
      <div className="space-y-3">
        <Link
          to={detailPath}
          className="block overflow-hidden rounded-md border border-line bg-surface-alt"
        >
          {imgSrc || primaryImage?.fileObjectId ? (
            <ResponsiveImage
              fileObjectId={primaryImage?.fileObjectId}
              fallbackSrc={imgSrc}
              alt={primaryImage?.alt ?? product.name}
              className="aspect-[4/3] w-full object-cover transition-transform duration-200 hover:scale-[1.02]"
            />
          ) : (
            <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 text-muted">
              <Icon name="box" size={28} className="text-teal/80" />
              <span className="font-mono text-[11px]">{product.sku}</span>
            </div>
          )}
        </Link>

        {notice}
        <div className="flex flex-wrap items-center gap-1.5">
          {product.category ? <Badge tone="teal">{product.category.name}</Badge> : null}
          <Badge tone="gray">{t('publicPages.catalog.moqBadge', { moq: product.moq })}</Badge>
          {product.leadTimeDays ? (
            <Badge tone="blue">
              {t('publicPages.catalog.leadTimeBadge', { days: product.leadTimeDays })}
            </Badge>
          ) : null}
        </div>

        <div>
          <Link to={detailPath} className="text-sm font-bold text-ink hover:text-teal">
            {product.name}
          </Link>
          <div className="mt-0.5 font-mono text-[11px] text-muted">{product.sku}</div>
          {product.store ? (
            <Link
              to={`/gian-hang/${encodeURIComponent(product.store.slug)}`}
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-teal hover:underline"
            >
              <Icon name="store" size={12} />
              <span>{t('publicStores.fromStoreLabel', { name: product.store.name })}</span>
            </Link>
          ) : null}
          {product.spec ? (
            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">{product.spec}</p>
          ) : null}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
        <Link to={detailPath} className="text-xs font-bold text-teal hover:underline">
          {t('publicPages.catalog.viewDetail')} →
        </Link>
        <Link
          to={
            product.store
              ? `/app/buyer/rfqs/new?store=${encodeURIComponent(product.store.slug)}&storeName=${encodeURIComponent(product.store.name)}&title=${encodeURIComponent(product.name)}`
              : `/app/buyer/rfqs/new?title=${encodeURIComponent(product.name)}&sku=${encodeURIComponent(product.sku)}`
          }
        >
          <Button variant="secondary" size="sm">
            {t('publicPages.catalog.requestSourcingCta')}
          </Button>
        </Link>
      </div>
    </Card>
  );
}
