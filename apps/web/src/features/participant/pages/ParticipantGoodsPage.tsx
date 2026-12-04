import { Currency } from '@cvc/shared';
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
  Metric,
  Notice,
  Select,
  StatusBadge,
  Tabs,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

import { participantApi } from '../api';

export default function ParticipantGoodsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [selectedId, setSelectedId] = useState(searchParams.get('participationId') ?? '');
  const [modeTab, setModeTab] = useState<'pickup' | 'resale'>('resale');
  const [storeId, setStoreId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [pickupNote, setPickupNote] = useState('');
  const [resaleTitle, setResaleTitle] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  const slotsQuery = useQuery({
    queryKey: ['participant', 'my-container', 'list'],
    queryFn: ({ signal }) => participantApi.listMyContainerOverviews({ limit: 50 }, signal),
  });

  const storesQuery = useQuery({
    queryKey: ['participant', 'active-stores'],
    queryFn: ({ signal }) => participantApi.listActiveStores(signal),
  });

  const slots = slotsQuery.data?.items ?? [];
  const stores = storesQuery.data?.items ?? [];

  useEffect(() => {
    if (!selectedId && slots.length > 0 && slots[0]) {
      setSelectedId(slots[0].participationId);
    }
  }, [slots, selectedId]);

  useEffect(() => {
    if (!storeId && stores.length > 0 && stores[0]) {
      setStoreId(stores[0].id);
    }
  }, [stores, storeId]);

  const activeParticipationId = selectedId || slots[0]?.participationId || '';

  const goodsQuery = useQuery({
    queryKey: ['participant', 'goods', activeParticipationId],
    queryFn: ({ signal }) => participantApi.getMyGoods(activeParticipationId, signal),
    enabled: Boolean(activeParticipationId),
  });

  useEffect(() => {
    const items = goodsQuery.data?.entitlement ?? [];
    if (items.length > 0) {
      const next: Record<string, string> = {};
      for (const row of items) {
        next[row.productId] = String(row.remaining);
      }
      setQuantities(next);
    }
  }, [goodsQuery.data]);

  const pickupMutation = useMutation({
    mutationFn: () =>
      participantApi.pickupGoods(activeParticipationId, {
        storeId,
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
        note: pickupNote.trim() || undefined,
      }),
    onSuccess: () => {
      setActionError(null);
      pushToast(t('participant.goods.pickupSuccessToast'));
      void goodsQuery.refetch();
      void slotsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const resaleValidation = useMemo(() => {
    const rows = goodsQuery.data?.entitlement ?? [];
    const perProductErrors: Record<string, string> = {};
    const validItems: Array<{ productId: string; quantity: number }> = [];

    for (const row of rows) {
      const raw = quantities[row.productId] ?? '0';
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        perProductErrors[row.productId] = t('common.required');
        continue;
      }
      // F34 DoD: Strictly forbid selecting more than remaining entitled share!
      if (parsed > row.remaining) {
        perProductErrors[row.productId] = t('participant.goods.qtyExceedsError', {
          entered: parsed,
          max: row.remaining,
        });
        continue;
      }
      if (parsed > 0) {
        validItems.push({ productId: row.productId, quantity: parsed });
      }
    }

    const hasErrors = Object.keys(perProductErrors).length > 0;
    return {
      perProductErrors,
      validItems,
      canSubmit: !hasErrors && validItems.length > 0 && Boolean(storeId),
    };
  }, [goodsQuery.data?.entitlement, quantities, storeId, t]);

  const resaleMutation = useMutation({
    mutationFn: () =>
      participantApi.sendGoodsToResale(activeParticipationId, {
        storeId,
        title: resaleTitle.trim() || undefined,
        items: resaleValidation.validItems,
      }),
    onSuccess: () => {
      setActionError(null);
      pushToast(t('participant.goods.resaleSuccessToast'));
      void goodsQuery.refetch();
      void slotsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const goods = goodsQuery.data;

  const handleSelectSlot = (nextId: string) => {
    setSelectedId(nextId);
    const sp = new URLSearchParams(searchParams);
    sp.set('participationId', nextId);
    setSearchParams(sp, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('participant.goods.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('participant.goods.subtitle')}</p>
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
              <FormField label={t('participant.goods.selectParticipationLabel')}>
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
              isLoading={goodsQuery.isLoading}
              error={goodsQuery.error}
              onRetry={() => void goodsQuery.refetch()}
            >
              {goods ? (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <Metric
                      label={t('participant.goods.entitledTotal')}
                      value={String(goods.totals.entitled)}
                    />
                    <Metric
                      label={t('participant.goods.handedOutTotal')}
                      value={String(goods.totals.handedOut)}
                    />
                    <Metric
                      label={t('participant.goods.remainingTotal')}
                      value={String(goods.totals.remaining)}
                    />
                  </div>

                  {!goods.canPickup || goods.totals.remaining <= 0 ? (
                    <Notice variant="info">
                      {goods.blockedReason ?? t('participant.goods.splitNotReadyNotice')}
                    </Notice>
                  ) : (
                    <Card className="space-y-4">
                      <Tabs
                        value={modeTab}
                        onChange={(k) => setModeTab(k as 'pickup' | 'resale')}
                        items={[
                          {
                            key: 'resale',
                            label: t('participant.goods.modeResaleTab'),
                            content: (
                              <div className="space-y-4">
                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                  <FormField
                                    label={t('participant.goods.resaleStoreLabel')}
                                    required
                                  >
                                    {(props) => (
                                      <Select
                                        {...props}
                                        value={storeId}
                                        onChange={(e) => setStoreId(e.target.value)}
                                        options={stores.map((st) => ({
                                          value: st.id,
                                          label: `${st.name}${st.province ? ` — ${st.province}` : ''}`,
                                        }))}
                                      />
                                    )}
                                  </FormField>

                                  <FormField label={t('participant.goods.resaleTitleLabel')}>
                                    {(props) => (
                                      <Input
                                        {...props}
                                        value={resaleTitle}
                                        onChange={(e) => setResaleTitle(e.target.value)}
                                      />
                                    )}
                                  </FormField>
                                </div>

                                <div className="space-y-3 border-t border-line pt-3">
                                  {goods.entitlement
                                    .filter((row) => row.remaining > 0)
                                    .map((row) => (
                                      <div
                                        key={row.productId}
                                        className="grid grid-cols-1 items-start gap-3 rounded-md border border-line bg-surface-alt/40 p-3 sm:grid-cols-12"
                                      >
                                        <div className="text-xs sm:col-span-6">
                                          <div className="font-bold text-ink">
                                            {row.name ?? row.productId}
                                          </div>
                                          {row.sku ? (
                                            <div className="font-mono text-[11px] text-muted">
                                              {row.sku}
                                            </div>
                                          ) : null}
                                        </div>
                                        <div className="sm:col-span-6">
                                          <FormField
                                            label={t('participant.goods.qtyInputLabel', {
                                              max: row.remaining,
                                            })}
                                            error={resaleValidation.perProductErrors[row.productId]}
                                          >
                                            {(props) => (
                                              <Input
                                                {...props}
                                                type="number"
                                                min={0}
                                                max={row.remaining}
                                                value={quantities[row.productId] ?? '0'}
                                                onChange={(e) =>
                                                  setQuantities((prev) => ({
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

                                <Button
                                  loading={resaleMutation.isPending}
                                  disabled={!resaleValidation.canSubmit || resaleMutation.isPending}
                                  onClick={() => resaleMutation.mutate()}
                                >
                                  {t('participant.goods.submitResaleAction')}
                                </Button>
                              </div>
                            ),
                          },
                          {
                            key: 'pickup',
                            label: t('participant.goods.modePickupTab'),
                            disabled: goods.hasPickup,
                            content: (
                              <div className="space-y-4">
                                <Notice variant="info">
                                  {t('participant.goods.pickupWholeShareHint', {
                                    remaining: goods.totals.remaining,
                                  })}
                                </Notice>

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                  <FormField
                                    label={t('participant.goods.pickupStoreLabel')}
                                    required
                                  >
                                    {(props) => (
                                      <Select
                                        {...props}
                                        value={storeId}
                                        onChange={(e) => setStoreId(e.target.value)}
                                        options={stores.map((st) => ({
                                          value: st.id,
                                          label: `${st.name}${st.address ? ` — ${st.address}` : ''}`,
                                        }))}
                                      />
                                    )}
                                  </FormField>

                                  <FormField label={t('participant.goods.scheduledAtLabel')}>
                                    {(props) => (
                                      <Input
                                        {...props}
                                        type="datetime-local"
                                        value={scheduledAt}
                                        onChange={(e) => setScheduledAt(e.target.value)}
                                      />
                                    )}
                                  </FormField>
                                </div>

                                <FormField label={t('participant.goods.pickupNoteLabel')}>
                                  {(props) => (
                                    <Input
                                      {...props}
                                      value={pickupNote}
                                      onChange={(e) => setPickupNote(e.target.value)}
                                    />
                                  )}
                                </FormField>

                                <Button
                                  loading={pickupMutation.isPending}
                                  disabled={!storeId || pickupMutation.isPending}
                                  onClick={() => pickupMutation.mutate()}
                                >
                                  {t('participant.goods.submitPickupAction')}
                                </Button>
                              </div>
                            ),
                          },
                        ]}
                      />
                    </Card>
                  )}

                  {/* Allocations & Active Listings */}
                  <Card className="space-y-4">
                    <CardHeader title={t('participant.goods.historyHeading')} />
                    {goods.allocations.length === 0 && goods.listings.length === 0 ? (
                      <p className="text-xs text-muted">{t('participant.goods.historyEmpty')}</p>
                    ) : (
                      <div className="space-y-3 text-xs">
                        {goods.allocations.map((al) => (
                          <div
                            key={al.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-3"
                          >
                            <div>
                              <div className="font-bold text-ink">
                                {al.kind} — {al.store.name}
                              </div>
                              <div className="text-[11px] text-muted">
                                {formatDateTime(al.allocatedAt, i18n.language)}
                              </div>
                            </div>
                            <StatusBadge status={al.status} />
                          </div>
                        ))}

                        {goods.listings.map((ls) => (
                          <div
                            key={ls.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-teal/30 bg-mint/20 p-3"
                          >
                            <div>
                              <div className="font-bold text-ink">{ls.store.name}</div>
                              <div className="text-[11px] text-muted">
                                {formatMoney(String(ls.salePrice), Currency.VND, i18n.language)} ·{' '}
                                {ls.quantityRemaining}
                              </div>
                            </div>
                            <StatusBadge status={ls.isActive ? 'ACTIVE' : 'CLOSED'} />
                          </div>
                        ))}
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
