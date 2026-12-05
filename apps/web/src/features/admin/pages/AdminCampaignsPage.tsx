import {
  CAMPAIGN_ECONOMICS_DISCLAIMER,
  CAMPAIGN_STAGE_ORDER,
  campaignUnitEconomics,
  Currency,
} from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Drawer,
  FormField,
  Input,
  Metric,
  Notice,
  NumberInput,
  Select,
  StatusBadge,
  Table,
  Textarea,
  useToast,
} from '@/components/ui';
import { type AdminCampaignItem, staffApi } from '@/features/staff/api';
import { ApiClientError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';

import { adminApi } from '../api';

export default function AdminCampaignsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [pageError, setPageError] = useState<string | null>(null);

  // Campaign builder + live economics parameters (F52 DoD)
  const [name, setName] = useState('');
  const [productId, setProductId] = useState('');
  const [capacity, setCapacity] = useState(500);
  const [costPriceRaw, setCostPriceRaw] = useState('100000');
  const [retailPriceRaw, setRetailPriceRaw] = useState('200000');
  const [logisticsRaw, setLogisticsRaw] = useState('10000');
  const [participantPct, setParticipantPct] = useState(40);
  const [retailerPct, setRetailerPct] = useState(40);
  const [cvcPct, setCvcPct] = useState(20);

  // Two-step confirmation dialogs (F52 DoD)
  const [closingCamp, setClosingCamp] = useState<AdminCampaignItem | null>(null);
  const [cancellingCamp, setCancellingCamp] = useState<AdminCampaignItem | null>(null);
  const [cancelReason, setCancelReason] = useState('Minimum threshold not met');

  // Stage advance drawer
  const [managingCamp, setManagingCamp] = useState<AdminCampaignItem | null>(null);
  const [nextStage, setNextStage] = useState('PRODUCTION');
  const [stageNote, setStageNote] = useState('');

  const campaignsQuery = useQuery({
    queryKey: ['admin', 'campaigns'],
    queryFn: ({ signal }) => adminApi.listCampaigns({}, signal),
  });

  const productsQuery = useQuery({
    queryKey: ['admin', 'products-picker'],
    queryFn: ({ signal }) => staffApi.listCatalogProductsForPicker(signal),
  });

  // F52 DoD: Instant deterministic economics preview using @cvc/shared `campaignUnitEconomics`
  // so changing ANY cost or share rate immediately displays a different preview breakdown!
  const livePreview = useMemo(() => {
    try {
      const costPrice = Number(costPriceRaw || '0');
      const retailPrice = Number(retailPriceRaw || '0');
      const logisticsCost = Number(logisticsRaw || '0');
      const pRate = participantPct / 100;
      const rRate = retailerPct / 100;
      const cRate = cvcPct / 100;
      if (costPrice <= 0 || retailPrice <= 0 || Math.abs(pRate + rRate + cRate - 1) > 0.001) {
        return null;
      }
      return campaignUnitEconomics({
        costPrice,
        retailPrice,
        logisticsCost,
        storageCost: 0,
        otherCost: 0,
        participantShareRate: pRate,
        retailerShareRate: rRate,
        cvcFeeRate: cRate,
      });
    } catch {
      return null;
    }
  }, [costPriceRaw, retailPriceRaw, logisticsRaw, participantPct, retailerPct, cvcPct]);

  const createMutation = useMutation({
    mutationFn: () =>
      staffApi.createCampaign({
        name: name.trim(),
        capacity,
        costPrice: Number(costPriceRaw || '0'),
        retailPrice: Number(retailPriceRaw || '0'),
        logisticsCost: Number(logisticsRaw || '0'),
        participantShareRate: participantPct / 100,
        retailerShareRate: retailerPct / 100,
        cvcFeeRate: cvcPct / 100,
        lines: productId ? [{ productId, plannedQty: capacity }] : undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setName('');
      pushToast(t('staff.sales.campaignCreatedToast'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'campaigns'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) => staffApi.publishCampaign(id),
    onSuccess: () => {
      pushToast(t('admin.campaigns.updatedToast'));
      void campaignsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const closeMutation = useMutation({
    mutationFn: () => {
      if (!closingCamp) throw new Error('Missing campaign');
      return adminApi.closeCampaign(closingCamp.id, { decision: 'AUTO' });
    },
    onSuccess: () => {
      setClosingCamp(null);
      pushToast(t('admin.campaigns.updatedToast'));
      void campaignsQuery.refetch();
    },
    onError: (err) => {
      setClosingCamp(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => {
      if (!cancellingCamp) throw new Error('Missing campaign');
      return adminApi.cancelCampaign(cancellingCamp.id, { reason: cancelReason.trim() });
    },
    onSuccess: () => {
      setCancellingCamp(null);
      pushToast(t('admin.campaigns.updatedToast'));
      void campaignsQuery.refetch();
    },
    onError: (err) => {
      setCancellingCamp(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const advanceMutation = useMutation({
    mutationFn: () => {
      if (!managingCamp) throw new Error('Missing campaign');
      return adminApi.advanceCampaignStage(managingCamp.id, {
        to: nextStage,
        note: stageNote.trim() || undefined,
      });
    },
    onSuccess: () => {
      setManagingCamp(null);
      setStageNote('');
      pushToast(t('admin.campaigns.updatedToast'));
      void campaignsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !livePreview) return;
    createMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('admin.campaigns.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('admin.campaigns.subtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="space-y-4 lg:col-span-7">
          <CardHeader title={t('staff.sales.createCampaignTitle')} />
          <form
            onSubmit={handleCreate}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
            noValidate
          >
            <FormField label={t('supplier.products.colName')} required fullWidth>
              {(props) => (
                <Input {...props} value={name} onChange={(e) => setName(e.target.value)} />
              )}
            </FormField>

            <FormField label={t('supplier.products.colCategory')}>
              {(props) => (
                <Select
                  {...props}
                  value={productId}
                  onChange={(e) => setProductId(e.target.value)}
                  options={[
                    { value: '', label: '—' },
                    ...(productsQuery.data?.items ?? []).map((p) => ({
                      value: p.id,
                      label: `${p.sku} · ${p.name}`,
                    })),
                  ]}
                />
              )}
            </FormField>

            <FormField label="Capacity">
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={1}
                  value={capacity}
                  onChange={(e) => setCapacity(Math.max(1, Number(e.target.value) || 1))}
                />
              )}
            </FormField>

            <FormField label="Cost Price (VND)">
              {(props) => (
                <NumberInput
                  {...props}
                  currency={Currency.VND}
                  value={costPriceRaw}
                  onChange={setCostPriceRaw}
                />
              )}
            </FormField>

            <FormField label="Retail Price (VND)">
              {(props) => (
                <NumberInput
                  {...props}
                  currency={Currency.VND}
                  value={retailPriceRaw}
                  onChange={setRetailPriceRaw}
                />
              )}
            </FormField>

            <FormField label="Logistics Cost (VND)">
              {(props) => (
                <NumberInput
                  {...props}
                  currency={Currency.VND}
                  value={logisticsRaw}
                  onChange={setLogisticsRaw}
                />
              )}
            </FormField>

            <FormField label="Participant Share (%)">
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={0}
                  max={100}
                  value={participantPct}
                  onChange={(e) => setParticipantPct(Number(e.target.value) || 0)}
                />
              )}
            </FormField>

            <FormField label="Retailer Share (%)">
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={0}
                  max={100}
                  value={retailerPct}
                  onChange={(e) => setRetailerPct(Number(e.target.value) || 0)}
                />
              )}
            </FormField>

            <FormField label="CVC Fee (%)">
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={0}
                  max={100}
                  value={cvcPct}
                  onChange={(e) => setCvcPct(Number(e.target.value) || 0)}
                />
              )}
            </FormField>

            <div className="col-span-full">
              <Button
                type="submit"
                disabled={!name.trim() || !livePreview || createMutation.isPending}
                loading={createMutation.isPending}
              >
                {t('admin.campaigns.createDraftAction')}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="space-y-4 lg:col-span-5">
          <CardHeader
            title={t('admin.campaigns.previewCardTitle')}
            subtitle={t('admin.campaigns.previewHint')}
          />
          {livePreview ? (
            <div className="space-y-3" data-testid="campaign-economics-preview">
              <div className="grid grid-cols-2 gap-3">
                <Metric
                  label="Expected Profit / Unit"
                  value={formatMoney(livePreview.expectedProfit, Currency.VND, i18n.language)}
                />
                <Metric
                  label="Participant Share / Unit"
                  value={formatMoney(livePreview.participantShare, Currency.VND, i18n.language)}
                />
                <Metric
                  label="Retailer Share / Unit"
                  value={formatMoney(livePreview.retailerShare, Currency.VND, i18n.language)}
                />
                <Metric
                  label="CVC Fee / Unit"
                  value={formatMoney(livePreview.cvcShare, Currency.VND, i18n.language)}
                />
              </div>
              <p className="text-[11px] text-muted">{CAMPAIGN_ECONOMICS_DISCLAIMER}</p>
            </div>
          ) : (
            <Notice variant="warning">Share % must sum to 100%.</Notice>
          )}
        </Card>
      </div>

      <Card>
        <AsyncStateView
          isLoading={campaignsQuery.isLoading}
          error={campaignsQuery.error}
          onRetry={() => void campaignsQuery.refetch()}
        >
          <Table
            rowKey={(r) => r.id}
            rows={campaignsQuery.data?.items ?? []}
            columns={[
              {
                key: 'name',
                header: t('supplier.products.colName'),
                render: (r) => <span className="font-bold text-ink">{r.name}</span>,
              },
              {
                key: 'stage',
                header: 'Stage',
                render: (r) => <Badge tone="blue">{r.stage}</Badge>,
              },
              {
                key: 'progress',
                header: 'Committed',
                align: 'right',
                render: (r) => `${r.committed ?? 0} / ${r.capacity}`,
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => <StatusBadge status={r.status} />,
              },
              {
                key: 'actions',
                header: t('common.actions'),
                align: 'right',
                render: (r) => (
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {r.status === 'DRAFT' ? (
                      <Button size="sm" onClick={() => publishMutation.mutate(r.id)}>
                        {t('admin.campaigns.publishAction')}
                      </Button>
                    ) : null}
                    {r.status === 'ACTIVE' && r.stage === 'REGISTRATION' ? (
                      <Button size="sm" variant="secondary" onClick={() => setClosingCamp(r)}>
                        Close Lot
                      </Button>
                    ) : null}
                    {r.status !== 'CANCELLED' && r.stage !== 'DISTRIBUTION' ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setManagingCamp(r);
                            const idx = CAMPAIGN_STAGE_ORDER.indexOf(
                              r.stage as (typeof CAMPAIGN_STAGE_ORDER)[number],
                            );
                            const nxt = CAMPAIGN_STAGE_ORDER[idx + 1] ?? 'DISTRIBUTION';
                            setNextStage(nxt);
                          }}
                        >
                          {t('admin.campaigns.advanceStageAction')}
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => setCancellingCamp(r)}>
                          {t('common.cancel')}
                        </Button>
                      </>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        </AsyncStateView>
      </Card>

      {/* F52 DoD: Two-Step Confirmation for Closing Registration */}
      <ConfirmDialog
        open={Boolean(closingCamp)}
        onClose={() => setClosingCamp(null)}
        onConfirm={() => closeMutation.mutate()}
        title={t('admin.campaigns.closeConfirmTitle')}
        description={t('admin.campaigns.closeConfirmDesc')}
        loading={closeMutation.isPending}
      />

      {/* F52 DoD: Two-Step Confirmation for Cancelling Campaign */}
      <ConfirmDialog
        open={Boolean(cancellingCamp)}
        onClose={() => setCancellingCamp(null)}
        onConfirm={() => cancelMutation.mutate()}
        title={t('admin.campaigns.cancelConfirmTitle')}
        description={
          <div className="space-y-3">
            <p>{t('admin.campaigns.cancelConfirmDesc')}</p>
            <Input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
          </div>
        }
        danger
        loading={cancelMutation.isPending}
      />

      {/* 7-Stage Advance Drawer */}
      <Drawer
        open={Boolean(managingCamp)}
        onClose={() => setManagingCamp(null)}
        title={managingCamp ? `${managingCamp.name} (${managingCamp.stage})` : 'Campaign'}
      >
        {managingCamp ? (
          <div className="space-y-4 text-xs">
            <FormField label="Next Stage">
              {(props) => (
                <Select
                  {...props}
                  value={nextStage}
                  onChange={(e) => setNextStage(e.target.value)}
                  options={CAMPAIGN_STAGE_ORDER.map((st) => ({ value: st, label: st }))}
                />
              )}
            </FormField>
            <FormField label="Progress Report Note">
              {(props) => (
                <Textarea
                  {...props}
                  rows={3}
                  value={stageNote}
                  onChange={(e) => setStageNote(e.target.value)}
                />
              )}
            </FormField>
            <Button
              fullWidth
              loading={advanceMutation.isPending}
              onClick={() => advanceMutation.mutate()}
            >
              {t('admin.campaigns.advanceStageAction')}
            </Button>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
