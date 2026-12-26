import type { OrderStatusCode } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Badge, Button } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';

type History = {
  total: number;
  active: number;
  completed: number;
  cancelled: number;
  items: Array<{
    samples?: { sampleNo: string; requestedAt: string; status: string }[];
    orderNo: string;
    createdAt: string;
    status: OrderStatusCode;
    guestJoinedAt: string | null;
    product: { nameVi: string; nameZh: string | null } | null;
  }>;
};

export function SupplierCooperation({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['supplier-cooperation', id, page],
    gcTime: 0,
    queryFn: ({ signal }) =>
      apiRequest<History>(
        `/api/v1/staff/sourcing-warehouse/suppliers/${encodeURIComponent(id)}/cooperation?page=${page}&limit=5`,
        { signal },
      ),
  });
  const data = query.data;
  return (
    <section className="space-y-2 border-t border-line pt-3">
      <h3 className="font-semibold">{t('supplierDirectory.cooperation')}</h3>
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        isEmpty={data?.total === 0}
        emptyTitle={t('supplierDirectory.noOrders')}
      >
        {data && (
          <>
            <div className="flex flex-wrap gap-2">
              <Badge tone="blue">
                {t('supplierDirectory.active')} · {data.active}
              </Badge>
              <Badge tone="teal">
                {t('supplierDirectory.completed')} · {data.completed}
              </Badge>
              <Badge tone="gray">
                {t('supplierDirectory.cancelled')} · {data.cancelled}
              </Badge>
            </div>
            <ol className="divide-y divide-line">
              {data.items.map((o) => (
                <li key={o.orderNo} className="py-2">
                  <p className="font-medium">
                    {o.orderNo} · {t(`supplierDirectory.${o.status}`)}
                  </p>
                  <p>
                    {new Date(o.createdAt).toLocaleDateString(i18n.language)} ·{' '}
                    {(i18n.language.startsWith('zh') && o.product?.nameZh) ||
                      o.product?.nameVi ||
                      '—'}
                  </p>
                  {o.samples?.map((sample) => (
                    <p key={sample.sampleNo}>
                      {t('cnLibrary.sample')} · {sample.sampleNo} ·{' '}
                      {new Date(sample.requestedAt).toLocaleDateString(i18n.language)} ·{' '}
                      {t('cnLibrary.' + sample.status)}
                    </p>
                  ))}
                  {o.guestJoinedAt && (
                    <p className="text-xs text-muted">
                      {t('supplierDirectory.guestJoined')} ·{' '}
                      {new Date(o.guestJoinedAt).toLocaleString(i18n.language)}
                    </p>
                  )}
                </li>
              ))}
            </ol>
            {data.total > 5 && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  {t('common.previousPage')}
                </Button>
                <Button
                  size="sm"
                  disabled={page * 5 >= data.total}
                  onClick={() => setPage(page + 1)}
                >
                  {t('common.nextPage')}
                </Button>
              </div>
            )}
          </>
        )}
      </AsyncStateView>
    </section>
  );
}
