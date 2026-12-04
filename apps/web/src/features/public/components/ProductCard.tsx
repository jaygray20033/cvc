import { buildProductSlug } from '@cvc/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import { Badge, Button, Card } from '@/components/ui';

import { type PublicProductItem, resolvePublicMediaUrl } from '../api';

export function ProductCard({ product }: { product: PublicProductItem }) {
  const { t } = useTranslation();
  const slug = buildProductSlug(product.name, product.sku);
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
          {imgSrc ? (
            <img
              src={imgSrc}
              alt={primaryImage?.alt ?? product.name}
              loading="lazy"
              decoding="async"
              className="aspect-[4/3] w-full object-cover transition-transform duration-200 hover:scale-[1.02]"
            />
          ) : (
            <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 text-muted">
              <Icon name="box" size={28} className="text-teal/80" />
              <span className="font-mono text-[11px]">{product.sku}</span>
            </div>
          )}
        </Link>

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
          {product.spec ? (
            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">{product.spec}</p>
          ) : null}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
        <Link to={detailPath} className="text-xs font-bold text-teal hover:underline">
          {t('publicPages.catalog.viewDetail')} →
        </Link>
        <Link to={`/app/buyer/rfqs?sku=${encodeURIComponent(product.sku)}`}>
          <Button variant="secondary" size="sm">
            {t('publicPages.catalog.requestSourcingCta')}
          </Button>
        </Link>
      </div>
    </Card>
  );
}
