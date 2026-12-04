import { Currency } from '@cvc/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Breadcrumb,
  Card,
  CardHeader,
  EmptyState,
  StatusBadge,
  Tabs,
} from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import { buyerApi } from '../api';
import { DealRoomWorkspace } from '../components/DealRoomWorkspace';
import { OrderClaimsPanel } from '../components/OrderClaimsPanel';
import { OrderContractTab } from '../components/OrderContractTab';
import { OrderPaymentsTab } from '../components/OrderPaymentsTab';
import { OrderProgressStepper } from '../components/OrderProgressStepper';
import { OrderSamplesTab } from '../components/OrderSamplesTab';
import { OrderShippingTab } from '../components/OrderShippingTab';

const VALID_TABS = new Set([
  'deal',
  'samples',
  'contract',
  'payments',
  'shipping',
  'claims',
  'progress',
]);

export default function BuyerOrderDetailPage() {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab') ?? 'deal';
  const activeTab = VALID_TABS.has(rawTab) ? rawTab : 'deal';

  const setActiveTab = (nextTab: string) => {
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'deal') next.delete('tab');
    else next.set('tab', nextTab);
    setSearchParams(next);
  };

  const orderQuery = useQuery({
    queryKey: ['buyer', 'order', id],
    queryFn: ({ signal }) => buyerApi.getOrder(id, signal),
    enabled: Boolean(id),
  });

  const order = orderQuery.data;

  useRealtimeSubscription({
    dealRoomId: order?.dealRoomId ?? null,
    enabled: Boolean(order?.dealRoomId),
    onEvent: (event) => {
      if (
        event === 'order.status' ||
        event === 'order.production' ||
        event === 'sample.status' ||
        event === 'payment.status' ||
        event === 'shipment.status' ||
        event === 'claim.status'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', id] });
      }
    },
  });

  const currEnum =
    order && String(order.currency).toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND;

  return (
    <div className="space-y-6">
      <Breadcrumb
        items={[
          { label: t('nav.dashboard'), to: '/app/buyer/overview' },
          { label: t('nav.orders'), to: '/app/buyer/orders' },
          { label: order?.orderNo ?? id },
        ]}
      />

      <AsyncStateView
        isLoading={orderQuery.isLoading}
        error={orderQuery.error}
        onRetry={() => void orderQuery.refetch()}
      >
        {!order ? (
          <EmptyState title={t('buyer.orders.detailNotFound')} />
        ) : (
          <>
            <Card className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="font-mono text-2xl font-extrabold text-ink">{order.orderNo}</h1>
                  <StatusBadge status={order.status} />
                </div>
                <p className="mt-1 text-xs text-muted">
                  {t('buyer.orders.colTotal')}:{' '}
                  <span className="font-bold text-ink">
                    {formatMoney(order.totalAmount, currEnum, i18n.language)}
                  </span>{' '}
                  · {t('buyer.orders.colDeposit')}:{' '}
                  <span className="font-bold text-ink">
                    {formatMoney(order.depositAmount, currEnum, i18n.language)}
                  </span>
                </p>
              </div>
            </Card>

            {/* F23 8-Stage Order Stepper */}
            <OrderProgressStepper order={order} onNavigateTab={setActiveTab} />

            {/* F22 – F28 Order & Deal Room Tabs */}
            <Tabs
              value={activeTab}
              onChange={setActiveTab}
              ariaLabel={order.orderNo}
              items={[
                {
                  key: 'deal',
                  label: t('buyer.orders.tabDeal'),
                  content: order.dealRoomId ? (
                    <DealRoomWorkspace
                      roomId={order.dealRoomId}
                      orderCurrency={String(order.currency)}
                    />
                  ) : (
                    <EmptyState title={t('common.noResults')} />
                  ),
                },
                {
                  key: 'samples',
                  label: t('buyer.orders.tabSamples'),
                  content: (
                    <OrderSamplesTab
                      orderId={order.id}
                      orderStatus={order.status}
                      initialSamples={order.samples ?? []}
                    />
                  ),
                },
                {
                  key: 'contract',
                  label: t('buyer.orders.tabContract'),
                  content: <OrderContractTab orderId={order.id} dealRoomId={order.dealRoomId} />,
                },
                {
                  key: 'payments',
                  label: t('buyer.orders.tabPayments'),
                  content: (
                    <OrderPaymentsTab
                      orderId={order.id}
                      orderStatus={order.status}
                      dealRoomId={order.dealRoomId}
                    />
                  ),
                },
                {
                  key: 'shipping',
                  label: t('buyer.orders.tabShipping'),
                  content: (
                    <OrderShippingTab
                      orderId={order.id}
                      orderStatus={order.status}
                      initialShipments={order.shipments ?? []}
                      onOpenClaimTab={() => setActiveTab('claims')}
                    />
                  ),
                },
                {
                  key: 'claims',
                  label: t('buyer.orders.tabClaims'),
                  content: <OrderClaimsPanel orderId={order.id} />,
                },
                {
                  key: 'progress',
                  label: t('buyer.orders.tabProgress'),
                  content: (
                    <Card>
                      <CardHeader title={t('buyer.orders.tabProgress')} />
                      {order.events && order.events.length > 0 ? (
                        <ol className="divide-y divide-line text-xs">
                          {order.events.map((ev) => (
                            <li
                              key={ev.id}
                              className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                            >
                              <span className="font-medium text-ink">{ev.message}</span>
                              <span className="text-[11px] text-muted">
                                {formatDateTime(ev.createdAt, i18n.language)}
                              </span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <EmptyState title={t('common.noResults')} />
                      )}
                    </Card>
                  ),
                },
              ]}
            />
          </>
        )}
      </AsyncStateView>
    </div>
  );
}
