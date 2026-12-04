import { Currency } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  Metric,
  Select,
  StatusBadge,
} from '@/components/ui';
import { formatMoney } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import { participantApi } from '../api';
import { CampaignSevenStageStepper } from '../components/CampaignSevenStageStepper';

export default function ParticipantContainerPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialParticipationId = searchParams.get('participationId') ?? '';
  const [selectedId, setSelectedId] = useState(initialParticipationId);

  const listQuery = useQuery({
    queryKey: ['participant', 'my-container', 'list'],
    queryFn: ({ signal }) => participantApi.listMyContainerOverviews({ limit: 50 }, signal),
  });

  const rows = listQuery.data?.items ?? [];

  useEffect(() => {
    if (!selectedId && rows.length > 0 && rows[0]) {
      setSelectedId(rows[0].participationId);
    }
  }, [rows, selectedId]);

  const activeParticipationId = selectedId || rows[0]?.participationId || '';

  const overviewQuery = useQuery({
    queryKey: ['participant', 'my-container', 'detail', activeParticipationId],
    queryFn: ({ signal }) => participantApi.getParticipationOverview(activeParticipationId, signal),
    enabled: Boolean(activeParticipationId),
  });

  const activeCampaignId =
    overviewQuery.data?.campaignId ??
    rows.find((r) => r.participationId === activeParticipationId)?.campaignId ??
    '';

  const timelineQuery = useQuery({
    queryKey: ['participant', 'campaign', activeCampaignId, 'timeline'],
    queryFn: ({ signal }) => participantApi.getCampaignTimeline(activeCampaignId, signal),
    enabled: Boolean(activeCampaignId),
  });

  useRealtimeSubscription({
    onEvent: (event) => {
      if (event === 'notification.new' || event === 'payment.status') {
        void listQuery.refetch();
        if (activeParticipationId) void overviewQuery.refetch();
        if (activeCampaignId) void timelineQuery.refetch();
      }
    },
  });

  const totalEntitled = rows.reduce((sum, r) => sum + r.goods.entitled, 0);
  const totalSold = rows.reduce((sum, r) => sum + r.goods.sold, 0);
  const totalCollected = rows.reduce((sum, r) => sum + r.money.collected, 0);
  const totalProvisionalProfit = rows.reduce((sum, r) => sum + r.money.profitShare, 0);

  const handleSelectChange = (nextId: string) => {
    setSelectedId(nextId);
    const sp = new URLSearchParams(searchParams);
    sp.set('participationId', nextId);
    setSearchParams(sp, { replace: true });
  };

  const detail = overviewQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('participant.container.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('participant.container.subtitle')}</p>
        </div>
        <Button size="sm" iconRight="arrow" onClick={() => navigate('/app/participant/campaigns')}>
          {t('participant.container.exploreCampaigns')}
        </Button>
      </div>

      {/* Aggregate metrics matching GET /me/participations */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Metric label={t('participant.container.metricSlots')} value={String(rows.length)} />
        <Metric
          label={t('participant.container.metricUnitsEntitled')}
          value={totalEntitled.toLocaleString(i18n.language)}
        />
        <Metric
          label={t('participant.container.metricSoldUnits')}
          value={totalSold.toLocaleString(i18n.language)}
        />
        <Metric
          label={t('participant.container.metricCollected')}
          value={formatMoney(String(totalCollected), Currency.VND, i18n.language)}
        />
        <Metric
          label={t('participant.container.metricProvisionalProfit')}
          value={formatMoney(String(totalProvisionalProfit), Currency.VND, i18n.language)}
        />
      </div>

      <AsyncStateView
        isLoading={listQuery.isLoading}
        error={listQuery.error}
        onRetry={() => void listQuery.refetch()}
      >
        {rows.length === 0 ? (
          <EmptyState
            title={t('participant.container.emptyTitle')}
            description={t('participant.container.emptyDescription')}
            action={
              <Button onClick={() => navigate('/app/participant/campaigns')}>
                {t('participant.container.exploreCampaigns')}
              </Button>
            }
          />
        ) : (
          <div className="space-y-6">
            <Card className="p-4">
              <FormField label={t('participant.container.selectSlotLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    value={activeParticipationId}
                    onChange={(e) => handleSelectChange(e.target.value)}
                    options={rows.map((r) => ({
                      value: r.participationId,
                      label: `${r.campaignName} (${r.status})`,
                    }))}
                  />
                )}
              </FormField>
            </Card>

            <AsyncStateView
              isLoading={overviewQuery.isLoading}
              error={overviewQuery.error}
              onRetry={() => void overviewQuery.refetch()}
            >
              {detail ? (
                <div className="space-y-6">
                  {/* Header & Quick Actions */}
                  <Card className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-lg font-extrabold text-ink">{detail.campaignName}</h2>
                          <StatusBadge status={detail.status} />
                          <Badge
                            tone={detail.reconciliation.status === 'MATCHED' ? 'teal' : 'orange'}
                          >
                            {detail.reconciliation.status}
                          </Badge>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {detail.status === 'PENDING_SIGN' || detail.status === 'PENDING_PAYMENT' ? (
                          <Button
                            size="sm"
                            iconRight="arrow"
                            onClick={() =>
                              navigate(
                                `/app/participant/participations/${encodeURIComponent(detail.participationId)}`,
                              )
                            }
                          >
                            {t('participant.container.continueSignPay')}
                          </Button>
                        ) : null}

                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            navigate(
                              `/app/participant/goods?participationId=${encodeURIComponent(detail.participationId)}`,
                            )
                          }
                        >
                          {t('participant.container.goToHandover')}
                        </Button>

                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            navigate(
                              `/app/participant/returns?participationId=${encodeURIComponent(detail.participationId)}`,
                            )
                          }
                        >
                          {t('participant.container.goToReturns')}
                        </Button>

                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            navigate(
                              `/app/participant/settlements?participationId=${encodeURIComponent(detail.participationId)}`,
                            )
                          }
                        >
                          {t('participant.container.goToSettlement')}
                        </Button>
                      </div>
                    </div>
                  </Card>

                  {/* 7-Step Stepper + Stage Reports */}
                  {timelineQuery.data ? (
                    <CampaignSevenStageStepper
                      campaignId={detail.campaignId}
                      currentStage={timelineQuery.data.stage}
                      timeline={timelineQuery.data}
                      showReportDownloads
                    />
                  ) : null}

                  {/* Goods & Money exact figures from GET /me/participations/:id/overview */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <Card className="space-y-4">
                      <CardHeader title={t('participant.container.goodsSummaryHeading')} />
                      <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.unitsBought')}
                          </dt>
                          <dd
                            data-testid="overview-units-bought"
                            className="mt-1 font-mono text-base font-extrabold text-ink"
                          >
                            {detail.goods.bought}
                          </dd>
                        </div>
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.unitsEntitled')}
                          </dt>
                          <dd
                            data-testid="overview-units-entitled"
                            className="mt-1 font-mono text-base font-bold text-teal"
                          >
                            {detail.goods.entitled}
                          </dd>
                        </div>
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.unitsPicked')}
                          </dt>
                          <dd className="mt-1 font-mono text-base font-semibold text-ink">
                            {detail.goods.picked}
                          </dd>
                        </div>
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.unitsConsigned')}
                          </dt>
                          <dd className="mt-1 font-mono text-base font-semibold text-ink">
                            {detail.goods.consigned}
                          </dd>
                        </div>
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.unitsSold')}
                          </dt>
                          <dd
                            data-testid="overview-units-sold"
                            className="mt-1 font-mono text-base font-bold text-teal"
                          >
                            {detail.goods.sold}
                          </dd>
                        </div>
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.unitsOnHand')}
                          </dt>
                          <dd
                            data-testid="overview-units-onhand"
                            className="mt-1 font-mono text-base font-semibold text-ink"
                          >
                            {detail.goods.onHand}
                          </dd>
                        </div>
                      </dl>
                    </Card>

                    <Card className="space-y-4">
                      <CardHeader title={t('participant.container.moneySummaryHeading')} />
                      <dl className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.amountPaidLabel')}
                          </dt>
                          <dd className="mt-1 font-mono text-sm font-bold text-ink">
                            {formatMoney(String(detail.money.paid), Currency.VND, i18n.language)}
                          </dd>
                        </div>
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.collectedRevenueLabel')}
                          </dt>
                          <dd
                            data-testid="overview-money-collected"
                            className="mt-1 font-mono text-sm font-bold text-ink"
                          >
                            {formatMoney(
                              String(detail.money.collected),
                              Currency.VND,
                              i18n.language,
                            )}
                          </dd>
                        </div>
                        <div className="rounded-md border border-teal/30 bg-mint/25 p-3 sm:col-span-2">
                          <dt className="text-[11px] font-semibold text-ink">
                            {t('participant.container.provisionalProfitLabel')}
                          </dt>
                          <dd
                            data-testid="overview-profit-share"
                            className="mt-1 font-mono text-base font-extrabold text-teal"
                          >
                            {formatMoney(
                              String(detail.money.profitShare),
                              Currency.VND,
                              i18n.language,
                            )}
                          </dd>
                        </div>
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.settledAmountLabel')}
                          </dt>
                          <dd className="mt-1 font-mono text-sm font-semibold text-ink">
                            {formatMoney(String(detail.money.settled), Currency.VND, i18n.language)}
                          </dd>
                        </div>
                        <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                          <dt className="text-[11px] text-muted">
                            {t('participant.container.outstandingAmountLabel')}
                          </dt>
                          <dd className="mt-1 font-mono text-sm font-bold text-ink">
                            {formatMoney(
                              String(detail.money.outstanding),
                              Currency.VND,
                              i18n.language,
                            )}
                          </dd>
                        </div>
                      </dl>
                    </Card>
                  </div>
                </div>
              ) : null}
            </AsyncStateView>
          </div>
        )}
      </AsyncStateView>
    </div>
  );
}
