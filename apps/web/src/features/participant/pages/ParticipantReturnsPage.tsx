import { Currency, RETURN_FLOW_ORDER, returnMoney, type ReturnStateCode } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  Input,
  Notice,
  Select,
  StatusBadge,
  Stepper,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

import { participantApi } from '../api';

export default function ParticipantReturnsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [selectedId, setSelectedId] = useState(searchParams.get('participationId') ?? '');
  const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  const slotsQuery = useQuery({
    queryKey: ['participant', 'my-container', 'list'],
    queryFn: ({ signal }) => participantApi.listMyContainerOverviews({ limit: 50 }, signal),
  });

  const slots = slotsQuery.data?.items ?? [];

  useEffect(() => {
    if (!selectedId && slots.length > 0 && slots[0]) {
      setSelectedId(slots[0].participationId);
    }
  }, [slots, selectedId]);

  const activeParticipationId = selectedId || slots[0]?.participationId || '';

  const eligibilityQuery = useQuery({
    queryKey: ['participant', 'return-eligibility', activeParticipationId],
    queryFn: ({ signal }) => participantApi.getReturnEligibility(activeParticipationId, signal),
    enabled: Boolean(activeParticipationId),
  });

  useEffect(() => {
    const products = eligibilityQuery.data?.products ?? [];
    if (products.length > 0) {
      const next: Record<string, string> = {};
      for (const p of products) {
        next[p.productId] = String(p.eligible);
      }
      setReturnQuantities(next);
    }
  }, [eligibilityQuery.data]);

  // F36 DoD: Live calculation using the exact shared `@cvc/shared` `returnMoney` formula
  // (bonusRate applied strictly to returned goodsValue, never the whole lot!)
  const calc = useMemo(() => {
    const data = eligibilityQuery.data;
    if (!data) return null;

    const selectedItems: Array<{ productId: string; quantity: number; unitPrice: number }> = [];
    let hasInvalid = false;

    for (const p of data.products) {
      const raw = returnQuantities[p.productId] ?? '0';
      const qty = Number(raw);
      if (!Number.isInteger(qty) || qty < 0 || qty > p.eligible) {
        hasInvalid = true;
        continue;
      }
      if (qty > 0) {
        selectedItems.push({ productId: p.productId, quantity: qty, unitPrice: p.unitPrice });
      }
    }

    if (hasInvalid || selectedItems.length === 0) {
      return null;
    }

    try {
      const shippingFee = data.estimate?.shippingFee ?? 0;
      const money = returnMoney(
        selectedItems.map((it) => ({ quantity: it.quantity, unitPrice: it.unitPrice })),
        data.returnBonusRate,
        shippingFee,
      );
      return {
        items: selectedItems.map((it) => ({ productId: it.productId, quantity: it.quantity })),
        money,
      };
    } catch {
      return null;
    }
  }, [eligibilityQuery.data, returnQuantities]);

  const createReturnMutation = useMutation({
    mutationFn: () => {
      if (!calc) throw new Error('Invalid return items');
      return participantApi.createReturnRequest(activeParticipationId, {
        items: calc.items,
        reason: reason.trim() || undefined,
      });
    },
    onSuccess: () => {
      setActionError(null);
      setReason('');
      pushToast(t('participant.returns.returnCreatedToast'));
      void eligibilityQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const cancelReturnMutation = useMutation({
    mutationFn: (returnId: string) => participantApi.cancelReturnRequest(returnId),
    onSuccess: () => {
      void eligibilityQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const handleOpenProof = async (returnId: string) => {
    setActionError(null);
    try {
      const res = await participantApi.getReturnProofUrl(returnId);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const handleSelectSlot = (nextId: string) => {
    setSelectedId(nextId);
    const sp = new URLSearchParams(searchParams);
    sp.set('participationId', nextId);
    setSearchParams(sp, { replace: true });
  };

  const eligibility = eligibilityQuery.data;
  const bonusPct = eligibility ? Math.round(eligibility.returnBonusRate * 10000) / 100 : 3;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('participant.returns.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('participant.returns.subtitle')}</p>
      </div>

      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      <AsyncStateView
        isLoading={slotsQuery.isLoading}
        error={slotsQuery.error}
        onRetry={() => void slotsQuery.refetch()}
      >
        {slots.length === 0 ? (
          <EmptyState title={t('participant.container.emptyTitle')} />
        ) : (
          <div className="space-y-6">
            <Card className="p-4">
              <FormField label={t('participant.returns.selectParticipationLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    value={activeParticipationId}
                    onChange={(e) => handleSelectSlot(e.target.value)}
                    options={slots.map((s) => ({
                      value: s.participationId,
                      label: `${s.campaignName} (${s.status})`,
                    }))}
                  />
                )}
              </FormField>
            </Card>

            <AsyncStateView
              isLoading={eligibilityQuery.isLoading}
              error={eligibilityQuery.error}
              onRetry={() => void eligibilityQuery.refetch()}
            >
              {eligibility ? (
                <div className="space-y-6">
                  {/* Countdown & Window Banner */}
                  <Notice
                    variant={eligibility.windowOpen ? 'info' : 'warning'}
                    title={
                      eligibility.windowOpen
                        ? t('participant.returns.countdownOpenTitle', {
                            afterDays: eligibility.returnAfterDays,
                          })
                        : t('participant.returns.countdownPendingTitle', {
                            days: eligibility.daysUntilEligible,
                          })
                    }
                  >
                    <div className="space-y-1.5 text-xs">
                      <p>{t('participant.returns.bonusFormulaNotice', { rate: bonusPct })}</p>
                      <div className="flex flex-wrap gap-4 pt-1 font-medium text-ink">
                        {eligibility.receivedAt ? (
                          <span>
                            {t('participant.returns.receivedDateLabel')}:{' '}
                            <strong>{formatDateTime(eligibility.receivedAt, i18n.language)}</strong>
                          </span>
                        ) : null}
                        {eligibility.eligibleAt ? (
                          <span>
                            {t('participant.returns.eligibleDateLabel')}:{' '}
                            <strong>{formatDateTime(eligibility.eligibleAt, i18n.language)}</strong>
                          </span>
                        ) : null}
                      </div>
                      {eligibility.blockedReason ? (
                        <p className="font-semibold text-warning">{eligibility.blockedReason}</p>
                      ) : null}
                    </div>
                  </Notice>

                  {/* Eligible Products & Live Return Calculation */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <Card className="space-y-4 lg:col-span-7">
                      <CardHeader title={t('participant.returns.eligibleProductsHeading')} />

                      <div className="space-y-3">
                        {eligibility.products.map((row) => (
                          <div
                            key={row.productId}
                            className="grid grid-cols-1 items-center gap-3 rounded-md border border-line bg-surface-alt/40 p-3 text-xs sm:grid-cols-12"
                          >
                            <div className="sm:col-span-5">
                              <div className="font-bold text-ink">{row.name}</div>
                              <div className="font-mono text-[11px] text-muted">
                                {row.sku} ·{' '}
                                {formatMoney(String(row.unitPrice), Currency.VND, i18n.language)}
                              </div>
                            </div>
                            <div className="sm:col-span-3">
                              <div className="text-[11px] text-muted">
                                {t('participant.returns.colEligible')}
                              </div>
                              <div className="font-mono font-bold text-ink">
                                {row.eligible} / {row.entitled}
                              </div>
                            </div>
                            <div className="sm:col-span-4">
                              <FormField label={t('participant.returns.colReturnQty')}>
                                {(props) => (
                                  <Input
                                    {...props}
                                    type="number"
                                    min={0}
                                    max={row.eligible}
                                    disabled={!eligibility.windowOpen || row.eligible <= 0}
                                    value={returnQuantities[row.productId] ?? '0'}
                                    onChange={(e) =>
                                      setReturnQuantities((prev) => ({
                                        ...prev,
                                        [row.productId]: e.target.value,
                                      }))
                                    }
                                  />
                                )}
                              </FormField>
                            </div>
                          </div>
                        ))}
                      </div>
                    </Card>

                    <Card className="space-y-4 lg:col-span-5">
                      <CardHeader title={t('participant.returns.calcSummaryHeading')} />

                      {calc ? (
                        <dl className="space-y-2.5 rounded-lg border border-teal/30 bg-mint/25 p-4 text-xs">
                          <div className="flex items-center justify-between">
                            <dt className="text-muted">
                              {t('participant.returns.goodsValueLabel')}
                            </dt>
                            <dd
                              data-testid="return-goods-value"
                              className="font-mono font-bold text-ink"
                            >
                              {formatMoney(
                                String(calc.money.goodsValue),
                                Currency.VND,
                                i18n.language,
                              )}
                            </dd>
                          </div>

                          <div className="flex items-center justify-between">
                            <dt className="font-semibold text-ink">
                              {t('participant.returns.bonusAmountLabel', { rate: bonusPct })}
                            </dt>
                            <dd
                              data-testid="return-bonus-amount"
                              className="font-mono font-bold text-teal"
                            >
                              +
                              {formatMoney(
                                String(calc.money.bonusAmount),
                                Currency.VND,
                                i18n.language,
                              )}
                            </dd>
                          </div>

                          <div className="flex items-center justify-between">
                            <dt className="text-muted">
                              {t('participant.returns.shippingFeeLabel')}
                            </dt>
                            <dd className="font-mono text-ink">
                              -
                              {formatMoney(
                                String(calc.money.shippingFee),
                                Currency.VND,
                                i18n.language,
                              )}
                            </dd>
                          </div>

                          <div className="flex items-center justify-between border-t border-teal/20 pt-2">
                            <dt className="font-bold text-ink">
                              {t('participant.returns.netRefundLabel')}
                            </dt>
                            <dd
                              data-testid="return-net-refund"
                              className="font-mono text-base font-extrabold text-teal"
                            >
                              {formatMoney(
                                String(calc.money.refundAmount),
                                Currency.VND,
                                i18n.language,
                              )}
                            </dd>
                          </div>
                        </dl>
                      ) : null}

                      <FormField label={t('participant.returns.reasonLabel')}>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!eligibility.windowOpen}
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                          />
                        )}
                      </FormField>

                      <Button
                        className="w-full"
                        loading={createReturnMutation.isPending}
                        disabled={
                          !eligibility.windowOpen || !calc || createReturnMutation.isPending
                        }
                        onClick={() => createReturnMutation.mutate()}
                      >
                        {t('participant.returns.submitReturnAction')}
                      </Button>
                    </Card>
                  </div>

                  {/* Submitted Return Requests & Stepper */}
                  <Card className="space-y-4">
                    <CardHeader title={t('participant.returns.requestsHeading')} />
                    {eligibility.requests.length === 0 ? (
                      <p className="text-xs text-muted">{t('participant.returns.requestsEmpty')}</p>
                    ) : (
                      <div className="space-y-4">
                        {eligibility.requests.map((req) => {
                          const flowIdx = RETURN_FLOW_ORDER.indexOf(req.status as ReturnStateCode);
                          const steps = RETURN_FLOW_ORDER.map((st, idx) => ({
                            key: st,
                            label: st,
                            state:
                              req.status === 'REFUNDED' || (flowIdx >= 0 && idx < flowIdx)
                                ? ('done' as const)
                                : idx === flowIdx
                                  ? ('current' as const)
                                  : ('pending' as const),
                          }));

                          return (
                            <div
                              key={req.id}
                              className="space-y-3 rounded-lg border border-line p-4 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <StatusBadge status={req.status} />
                                  <span className="font-mono font-bold text-ink">
                                    {formatMoney(
                                      String(req.goodsValue),
                                      Currency.VND,
                                      i18n.language,
                                    )}{' '}
                                    +{' '}
                                    {formatMoney(
                                      String(req.bonusAmount),
                                      Currency.VND,
                                      i18n.language,
                                    )}{' '}
                                    ={' '}
                                    <strong className="text-teal">
                                      {formatMoney(
                                        String(req.refundAmount),
                                        Currency.VND,
                                        i18n.language,
                                      )}
                                    </strong>
                                  </span>
                                </div>

                                <div className="flex flex-wrap gap-2">
                                  {req.status === 'REFUNDED' ? (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => void handleOpenProof(req.id)}
                                    >
                                      {t('participant.returns.viewRefundProof')}
                                    </Button>
                                  ) : null}

                                  {(req.status === 'ELIGIBLE' || req.status === 'REQUESTED') && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      loading={cancelReturnMutation.isPending}
                                      onClick={() => cancelReturnMutation.mutate(req.id)}
                                    >
                                      {t('participant.returns.cancelReturnAction')}
                                    </Button>
                                  )}
                                </div>
                              </div>

                              <Stepper steps={steps} ariaLabel={req.id} />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </Card>
                </div>
              ) : null}
            </AsyncStateView>
          </div>
        )}
      </AsyncStateView>
    </div>
  );
}
