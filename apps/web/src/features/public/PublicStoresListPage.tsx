import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { SeoHead } from '@/components/seo/SeoHead';
import { Breadcrumb, Button } from '@/components/ui';

import { SupplierStoresExplorer } from './components/SupplierStoresExplorer';

export default function PublicStoresListPage() {
  const { t } = useTranslation();

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <SeoHead
        title={t('publicStores.seoTitle')}
        description={t('publicStores.seoDesc')}
        canonicalPath="/gian-hang"
      />

      <Breadcrumb
        items={[
          { label: t('nav.home'), to: '/' },
          { label: t('nav.market'), to: '/market' },
          { label: t('publicStores.title') },
        ]}
      />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <div className="text-[11px] font-bold tracking-widest uppercase text-teal">
            {t('publicStores.eyebrow')}
          </div>
          <h1 className="mt-1 text-2xl font-extrabold text-ink sm:text-3xl">
            {t('publicStores.title')}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">{t('publicStores.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/market">
            <Button variant="secondary" icon="box">
              {t('publicPages.catalog.tabProducts')}
            </Button>
          </Link>
          <Link to="/register?intent=supplier">
            <Button iconRight="arrow">{t('publicPages.catalog.storesBecomeSupplierCta')}</Button>
          </Link>
        </div>
      </div>

      <SupplierStoresExplorer showBanners />
    </div>
  );
}
