import { ORDER_DISPLAY_STAGES, type OrderStatusCode } from '@cvc/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Notice,
  StatusBadge,
  Stepper,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';

import { buyerApi, type OrderDetailRecord } from '../api';

export function OrderProgressStepper({
  order,
  onNavigateTab,
}: {
  order: OrderDetailRecord;
  onNavigateTab?: (tab: string) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [transitionError, setTransitionError] = useState<ApiClientError | null>(null);

  const transitionMutation = useMutation({
    mutationFn: (to: OrderStatusCode) => buyerApi.transitionOrder(order.id, { to }),
    onSuccess: () => {
      setTransitionError(null);
      setConfirmCancelOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'order', order.id] });
      void queryClient.invalidateQueries({ queryKey: ['buyer', 'orders'] });
    },
    onError: (err) => {
      setConfirmCancelOpen(false);
      setTransitionError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'ORDER_TRANSITION_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    },
  });

  const stageHints = [
    t('buyer.stepper.stageHint1'),
    t('buyer.stepper.stageHint2'),
    t('buyer.stepper.stageHint3'),
    t('buyer.stepper.stageHint4'),
    t('buyer.stepper.stageHint5'),
    t('buyer.stepper.stageHint6'),
    t('buyer.stepper.stageHint7'),
    t('buyer.stepper.stageHint8'),
  ];

  const stageActors = [
    t('buyer.stepper.actorBoth'),
    t('buyer.stepper.actorBuyer'),
    t('buyer.stepper.actorBoth'),
    t('buyer.stepper.actorBuyer'),
    t('buyer.stepper.actorSupplier'),
    t('buyer.stepper.actorBuyer'),
    t('buyer.stepper.actorSupplier'),
    t('buyer.stepper.actorBuyer'),
  ];

  const currentIdx = Math.max(0, Math.min(7, (order.stageIndex ?? 1) - 1));
  const steps =
    order.stepper && order.stepper.length === 8
      ? order.stepper
      : ORDER_DISPLAY_STAGES.map((st, idx) => ({
          index: st.index,
          key: st.key,
          label: st.label,
          state: (idx < currentIdx ? 'done' : idx === currentIdx ? 'current' : 'pending') as
            'done' | 'current' | 'pending',
        }));

  // F23 DoD: action buttons ONLY appear when `order.allowedTransitions` grants permission
  // to the current user's role in the current state.
  const allowed = new Set<OrderStatusCode>(order.allowedTransitions ?? []);

  const transitionLabelFor = (to: OrderStatusCode): string => {
    switch (to) {
      case 'SAMPLING':
        return t('buyer.stepper.transitionToSampling');
      case 'DEPOSIT':
        return t('buyer.stepper.transitionToDeposit');
      case 'RECEIVED':
        return t('buyer.stepper.transitionToReceived');
      case 'COMPLETED':
        return t('buyer.stepper.transitionToCompleted');
      case 'CANCELLED':
        return t('buyer.stepper.transitionCancel');
      default:
        return to;
    }
  };

  const nonCancelTransitions = (order.allowedTransitions ?? []).filter(
    (code) => code !== 'CANCELLED',
  );

  return (
    <Card className="space-y-4">
      <CardHeader
        title={t('buyer.stepper.heading')}
        subtitle={t('buyer.stepper.currentStatusLabel', { status: order.status })}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue">{stageActors[currentIdx]}</Badge>
            <StatusBadge status={order.status} />
          </div>
        }
      />

      {transitionError ? <Notice variant="danger">{transitionError.message}</Notice> : null}

      <Stepper steps={steps} ariaLabel={t('buyer.stepper.heading')} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-surface-alt p-3.5 text-xs">
        <p className="max-w-2xl leading-relaxed text-ink">{stageHints[currentIdx]}</p>

        <div className="flex flex-wrap items-center gap-2">
          {order.status === 'SAMPLING' && onNavigateTab ? (
            <Button size="sm" variant="secondary" onClick={() => onNavigateTab('samples')}>
              {t('buyer.orders.tabSamples')}
            </Button>
          ) : null}
          {order.status === 'CONTRACT' && onNavigateTab ? (
            <Button size="sm" variant="secondary" onClick={() => onNavigateTab('contract')}>
              {t('buyer.orders.tabContract')}
            </Button>
          ) : null}
          {(order.status === 'DEPOSIT' || order.status === 'FINAL_PAYMENT') && onNavigateTab ? (
            <Button size="sm" variant="secondary" onClick={() => onNavigateTab('payments')}>
              {t('buyer.orders.tabPayments')}
            </Button>
          ) : null}
          {order.status === 'SHIPPING' && onNavigateTab ? (
            <Button size="sm" variant="secondary" onClick={() => onNavigateTab('shipping')}>
              {t('buyer.orders.tabShipping')}
            </Button>
          ) : null}

          {nonCancelTransitions.map((targetStatus) => (
            <Button
              key={targetStatus}
              size="sm"
              loading={transitionMutation.isPending}
              onClick={() => transitionMutation.mutate(targetStatus)}
            >
              {transitionLabelFor(targetStatus)}
            </Button>
          ))}

          {allowed.has('CANCELLED') ? (
            <Button
              size="sm"
              variant="danger"
              loading={transitionMutation.isPending}
              onClick={() => setConfirmCancelOpen(true)}
            >
              {t('buyer.stepper.transitionCancel')}
            </Button>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={confirmCancelOpen}
        onClose={() => setConfirmCancelOpen(false)}
        danger
        loading={transitionMutation.isPending}
        title={t('buyer.stepper.transitionCancel')}
        description={order.orderNo}
        confirmLabel={t('buyer.stepper.transitionCancel')}
        onConfirm={() => transitionMutation.mutate('CANCELLED')}
      />
    </Card>
  );
}
