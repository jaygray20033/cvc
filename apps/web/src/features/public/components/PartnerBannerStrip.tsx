import { useTranslation } from 'react-i18next';

import { Icon } from '@/components/icons/Icon';
import { Badge } from '@/components/ui';

import { type PublicPartnerBanner, resolvePublicMediaUrl } from '../api';

export function PartnerBannerStrip({ banners }: { banners: PublicPartnerBanner[] }) {
  const { t } = useTranslation();

  if (banners.length === 0) return null;

  return (
    <section
      aria-label={t('publicPages.catalog.partnersLabel')}
      className="rounded-lg border border-line bg-surface p-4 shadow-card"
    >
      <div className="mb-3 flex items-center gap-2 text-xs font-bold text-ink">
        <Icon name="globe" size={16} className="text-teal" />
        <span>{t('publicPages.catalog.partnersLabel')}</span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {banners.map((banner) => {
          const logoUrl = banner.logo
            ? resolvePublicMediaUrl(banner.logo.s3Key, banner.logo.id)
            : null;
          const isShipping = banner.partnerType === 'SHIPPING';
          const content = (
            <div className="flex items-center gap-3 rounded-md border border-line bg-surface-alt/60 p-3 transition hover:border-teal">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={banner.name}
                  loading="lazy"
                  className="h-10 w-10 shrink-0 rounded object-contain bg-surface p-1"
                />
              ) : (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-mint text-teal">
                  <Icon name={isShipping ? 'truck' : 'store'} size={18} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-bold text-ink">{banner.name}</div>
                <div className="mt-1">
                  <Badge tone={isShipping ? 'blue' : 'teal'}>
                    {isShipping
                      ? t('publicPages.catalog.partnerShippingBadge')
                      : t('publicPages.catalog.partnerSupplierBadge')}
                  </Badge>
                </div>
              </div>
            </div>
          );

          if (banner.linkUrl && /^https?:\/\//i.test(banner.linkUrl)) {
            return (
              <a
                key={banner.id}
                href={banner.linkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block"
              >
                {content}
              </a>
            );
          }
          return <div key={banner.id}>{content}</div>;
        })}
      </div>
    </section>
  );
}
