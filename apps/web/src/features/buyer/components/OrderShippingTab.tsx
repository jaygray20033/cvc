import { SHIPPING_STOP_SUGGESTIONS } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  FormField,
  Input,
  Notice,
  StatusBadge,
  Stepper,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDate, formatDateTime } from '@/lib/format';

import { buyerApi, type ShipmentRecord } from '../api';

const DAY_MS = 86_400_000;

function computeStaleDays(shipment: ShipmentRecord): number {
  const stops = shipment.stops ?? [];
  const latestStop = stops[stops.length - 1]?.occurredAt;
  const baseline = latestStop ?? shipment.shippedAt ?? shipment.updatedAt ?? shipment.createdAt;
  const elapsed = Date.now() - new Date(baseline).getTime();
  return Math.floor(elapsed / DAY_MS);
}

export function OrderShippingTab({
  orderId,
  orderStatus,
  initialShipments,
  onOpenClaimTab,
}: {
  orderId: string;
  orderStatus: string;
  initialShipments: ShipmentRecord[];
  onOpenClaimTab: () => void;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [receiptNote, setReceiptNote] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  const shipmentsQuery = useQuery({
    queryKey: ['buyer', 'order', orderId, 'shipments'],
    queryFn: ({ signal }) => buyerApi.listOrderShipments(orderId, signal),
  });

  const confirmMutation = useMutation({
    mutationFn: () =>
      buyerApi.confirmOrderReceipt(orderId, {
        note: receiptNote.trim() ? receiptNote.trim() : undefined,
      }),
    onSuccess: () => {
      setConfirmOpen(false);
      setReceiptNote('');
      setActionError(null);
      pushToast(t('buyer.shipping.receiptConfirmedToast'));
      void shipmentsQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', orderId] });
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'orders'] });
    },
    onError: (err) => {
      setConfirmOpen(false);
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const handleOpenProof = async (shipmentId: string) => {
    try {
      const res = await buyerApi.getShipmentProofDownload(shipmentId);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const shipments = shipmentsQuery.data?.items ?? initialShipments;
  const staleThresholdDays = shipmentsQuery.data?.staleThresholdDays ?? 3;

  return (
    <div className="space-y-6">
      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      <AsyncStateView
        isLoading={shipmentsQuery.isLoading && initialShipments.length === 0}
        error={shipmentsQuery.error}
        isEmpty={shipments.length === 0}
        emptyTitle={t('buyer.shipping.emptyShipments')}
        onRetry={() => void shipmentsQuery.refetch()}
      >
        <div className="space-y-5">
          {shipments.map((shipment) => {
            const staleDays = computeStaleDays(shipment);
            const isStale = shipment.status !== 'DELIVERED' && staleDays >= staleThresholdDays;

            const stopCount = shipment.stops?.length ?? 0;
            const shippingSteps = SHIPPING_STOP_SUGGESTIONS.map((s, idx) => ({
              key: s.code,
              label: s.label,
              state: (shipment.status === 'DELIVERED' || idx < stopCount
                ? 'done'
                : idx === stopCount
                  ? 'current'
                  : 'pending') as 'done' | 'current' | 'pending',
            }));

            return (
              <Card key={shipment.id} className="space-y-4">
                <CardHeader
                  title={`${shipment.carrier} · ${shipment.trackingNo}`}
                  actions={
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={shipment.status} />
                      {shipment.trackingUrl ? (
                        <a href={shipment.trackingUrl} target="_blank" rel="noopener noreferrer">
                          <Button size="sm" variant="secondary" iconRight="arrow">
                            {t('buyer.shipping.openCarrierSite')}
                          </Button>
                        </a>
                      ) : null}
                      {shipment.proofFileObjectId ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleOpenProof(shipment.id)}
                        >
                          {t('buyer.shipping.downloadSlipProof')}
                        </Button>
                      ) : null}
                    </div>
                  }
                />

                {/* F27 DoD: gentle warning when milestones have gone stale */}
                {isStale ? (
                  <Notice variant="warning" title={t('buyer.shipping.staleWarningTitle')}>
                    {t('buyer.shipping.staleWarningBody', { days: staleDays })}
                  </Notice>
                ) : null}

                <dl className="grid grid-cols-1 gap-3 rounded-md bg-surface-alt p-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">{t('buyer.shipping.carrierLabel')}</dt>
                    <dd className="mt-0.5 font-bold text-ink">{shipment.carrier}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">{t('buyer.shipping.shippedAtLabel')}</dt>
                    <dd className="mt-0.5 font-bold text-ink">
                      {shipment.shippedAt ? formatDate(shipment.shippedAt, i18n.language) : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">{t('buyer.shipping.expectedAtLabel')}</dt>
                    <dd className="mt-0.5 font-bold text-ink">
                      {shipment.expectedAt ? formatDate(shipment.expectedAt, i18n.language) : '—'}
                    </dd>
                  </div>
                </dl>

                <div>
                  <h4 className="text-xs font-bold text-ink">{t('buyer.shipping.stopsHeading')}</h4>
                  <Stepper steps={shippingSteps} ariaLabel={t('buyer.shipping.stopsHeading')} />

                  {shipment.stops && shipment.stops.length > 0 ? (
                    <ol className="mt-2 divide-y divide-line/70 text-xs">
                      {shipment.stops.map((stop) => {
                        const actorLabel =
                          stop.enteredBy?.name ??
                          stop.enteredBy?.email ??
                          stop.enteredById ??
                          'CVC';
                        return (
                          <li
                            key={stop.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                          >
                            <div>
                              <div className="font-semibold text-ink">
                                {stop.description}
                                {stop.location ? ` (${stop.location})` : ''}
                              </div>
                              <div className="text-[11px] text-muted">
                                {t('buyer.shipping.updatedByMeta', {
                                  actor: actorLabel,
                                  time: formatDateTime(stop.occurredAt, i18n.language),
                                })}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  ) : null}
                </div>
              </Card>
            );
          })}
        </div>
      </AsyncStateView>

      {/* Confirm Goods Receipt Card + Open Claim shortcut */}
      {orderStatus === 'SHIPPING' ? (
        <Card className="space-y-4 border-teal/40 bg-mint/30">
          <div>
            <h3 className="text-base font-extrabold text-ink">
              {t('buyer.shipping.confirmReceiptCardTitle')}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {t('buyer.shipping.confirmReceiptCardBody')}
            </p>
          </div>

          <FormField label={t('buyer.shipping.confirmReceiptNoteLabel')}>
            {(props) => (
              <Input
                {...props}
                value={receiptNote}
                onChange={(e) => setReceiptNote(e.target.value)}
              />
            )}
          </FormField>

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => setConfirmOpen(true)} icon="check">
              {t('buyer.shipping.confirmReceiptAction')}
            </Button>
            <Button variant="secondary" onClick={onOpenClaimTab}>
              {t('buyer.shipping.openClaimShortcut')}
            </Button>
          </div>
        </Card>
      ) : null}

      {/* F27 DoD: Confirmation dialog clearly stating consequences before confirming receipt */}
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        loading={confirmMutation.isPending}
        title={t('buyer.shipping.confirmDialogTitle')}
        description={t('buyer.shipping.confirmDialogBody')}
        confirmLabel={t('buyer.shipping.confirmReceiptAction')}
        onConfirm={() => confirmMutation.mutate()}
      />
    </div>
  );
}
