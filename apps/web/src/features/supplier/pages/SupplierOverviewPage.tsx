import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { AsyncStateView, Button, Card, CardHeader, Metric } from '@/components/ui';

import { supplierApi } from '../api';

export default function SupplierOverviewPage() {
  const { t } = useTranslation();

  const productsQuery = useQuery({
    queryKey: ['supplier', 'products', 1],
    queryFn: ({ signal }) => supplierApi.listProducts({ page: 1, limit: 50 }, signal),
  });

  const requestsQuery = useQuery({
    queryKey: ['supplier', 'requests', 'ACTIVE'],
    queryFn: ({ signal }) => supplierApi.listRequests({ page: 1, limit: 20 }, signal),
  });

  const ordersQuery = useQuery({
    queryKey: ['supplier', 'orders'],
    queryFn: ({ signal }) => supplierApi.listOrders({ page: 1, limit: 20 }, signal),
  });

  const products = productsQuery.data?.items ?? [];
  const publishedCount = products.filter((p) => p.visible && p.approved).length;
  const openRfqs = requestsQuery.data?.total ?? 0;
  const activeOrders = (ordersQuery.data?.items ?? []).filter(
    (o) => !['COMPLETED', 'CANCELLED'].includes(o.status),
  ).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('supplier.overview.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('supplier.overview.subtitle')}</p>
      </div>

      <AsyncStateView
        isLoading={productsQuery.isLoading || requestsQuery.isLoading || ordersQuery.isLoading}
        error={productsQuery.error ?? requestsQuery.error ?? ordersQuery.error}
        onRetry={() => {
          void productsQuery.refetch();
          void requestsQuery.refetch();
          void ordersQuery.refetch();
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Metric
            label={t('supplier.overview.metricProducts')}
            value={String(productsQuery.data?.total ?? products.length)}
          />
          <Metric label={t('supplier.overview.metricPublished')} value={String(publishedCount)} />
          <Metric label={t('supplier.overview.metricOpenRfqs')} value={String(openRfqs)} />
          <Metric label={t('supplier.overview.metricActiveOrders')} value={String(activeOrders)} />
        </div>

        <Card className="mt-6 space-y-4">
          <CardHeader title={t('common.actions')} />
          <div className="flex flex-wrap gap-3">
            <Link to="/app/supplier/products">
              <Button icon="factory">{t('nav.supplier')}</Button>
            </Link>
            <Link to="/app/supplier/storefront">
              <Button variant="secondary" icon="store">
                {t('nav.storefront')}
              </Button>
            </Link>
            <Link to="/app/supplier/requests">
              <Button variant="secondary" icon="file">
                {t('nav.supplierRequests')}
              </Button>
            </Link>
            <Link to="/app/supplier/orders">
              <Button variant="secondary" icon="truck">
                {t('nav.orders')}
              </Button>
            </Link>
            <Link to="/app/supplier/profile">
              <Button variant="secondary" icon="building">
                {t('nav.supplierProfile')}
              </Button>
            </Link>
          </div>
        </Card>
      </AsyncStateView>
    </div>
  );
}
