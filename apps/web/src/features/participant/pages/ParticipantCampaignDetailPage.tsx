import { Currency } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardHeader,
  FormField,
  Input,
  Notice,
  NumberInput,
  Progress,
  StatusBadge,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { resolvePublicMediaUrl } from '@/features/public/api';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

import { type CampaignQuoteResponse, participantApi } from '../api';
import { CampaignSevenStageStepper } from '../components/CampaignSevenStageStepper';

function createJoinIdemKey(campaignId: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `join-${campaignId}-${crypto.randomUUID()}`;
  }
  return `join-${campaignId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function ParticipantCampaignDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { meetsKycLevel } = useAuth();

  const [amountInput, setAmountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [quoteData, setQuoteData] = useState<CampaignQuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<ApiClientError | null>(null);
  const joinIdemKeyRef = useRef<string>(createJoinIdemKey(id));

  const detailQuery = useQuery({
    queryKey: ['participant', 'campaign', id],
    queryFn: ({ signal }) => participantApi.getCampaign(id, signal),
    enabled: Boolean(id),
  });

  const timelineQuery = useQuery({
    queryKey: ['participant', 'campaign', id, 'timeline'],
    queryFn: ({ signal }) => participantApi.getCampaignTimeline(id, signal),
    enabled: Boolean(id),
  });

  const mySlotQuery = useQuery({
    queryKey: ['participant', 'my-slot-for-campaign', id],
    queryFn: ({ signal }) => participantApi.listMyParticipations({ campaignId: id }, signal),
    enabled: Boolean(id),
  });

  const quoteMutation = useMutation({
    mutationFn: (rawAmount: string) => participantApi.quoteCampaign(id, rawAmount),
    onSuccess: (res) => {
      setQuoteError(null);
      setJoinError(null);
      setQuoteData(res);
      joinIdemKeyRef.current = createJoinIdemKey(id);
    },
    onError: (err) => {
      setQuoteData(null);
      setQuoteError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const joinMutation = useMutation({
    mutationFn: () =>
      participantApi.joinCampaign(
        id,
        {
          amount: amountInput,
          note: noteInput.trim() || undefined,
        },
        joinIdemKeyRef.current,
      ),
    onSuccess: (res) => {
      setJoinError(null);
      navigate(`/app/participant/participations/${encodeURIComponent(res.participationId)}`);
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setJoinError(err);
        if (err.code === 'CAPACITY_EXCEEDED' || err.code === 'REGISTRATION_CLOSED') {
          void detailQuery.refetch();
          joinIdemKeyRef.current = createJoinIdemKey(id);
        }
      }
    },
  });

  const campaign = detailQuery.data;
  const existingActiveSlot = (mySlotQuery.data?.items ?? []).find(
    (s) => s.status !== 'CANCELLED' && s.status !== 'EXPIRED',
  );

  const isCapacityRaceError =
    joinError?.code === 'CAPACITY_EXCEEDED' || joinError?.code === 'REGISTRATION_CLOSED';
  const raceDetails = (joinError?.details ?? null) as {
    remaining?: number;
    requested?: number;
    participationId?: string;
  } | null;

  return (
    <div className="space-y-6">
      <Breadcrumb
        items={[
          { label: t('participant.campaigns.title'), to: '/app/participant/campaigns' },
          { label: campaign?.name ?? id },
        ]}
      />

      {/* F31 Mandatory Prominent Risk Warning Banner */}
      <Notice variant="warning" title={t('participant.detail.riskBannerTitle')}>
        <p className="text-xs leading-relaxed">{t('participant.detail.riskBannerBody')}</p>
      </Notice>

      <AsyncStateView
        isLoading={detailQuery.isLoading}
        error={detailQuery.error}
        onRetry={() => void detailQuery.refetch()}
      >
        {campaign ? (
          <div className="space-y-6">
            {/* Header & Fill Progress */}
            <Card className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      status={campaign.stage}
                      label={t(`participant.stages.${campaign.stage}`)}
                    />
                    <Badge tone={campaign.registrationOpen ? 'teal' : 'gray'}>
                      {campaign.registrationOpen
                        ? t('participant.campaigns.badgeOpen')
                        : campaign.remaining <= 0
                          ? t('participant.campaigns.badgeFull')
                          : t('participant.campaigns.badgeClosed')}
                    </Badge>
                  </div>
                  <h1 className="text-xl font-extrabold text-ink sm:text-2xl">{campaign.name}</h1>
                  {campaign.deadline ? (
                    <p className="text-xs text-muted">
                      {t('participant.campaigns.deadlineLabel')}:{' '}
                      <strong className="text-ink">
                        {formatDateTime(campaign.deadline, i18n.language)}
                      </strong>
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-ink">
                  {t('participant.campaigns.progressLabel', {
                    committed: campaign.committed,
                    capacity: campaign.capacity,
                    percent:
                      campaign.capacity > 0
                        ? Math.min(100, Math.round((campaign.committed / campaign.capacity) * 100))
                        : 0,
                  })}
                </div>
                <Progress
                  value={campaign.committed}
                  max={campaign.capacity}
                  label={campaign.name}
                />
              </div>
            </Card>

            {/* Main 2-column layout: Left = Lot details & Economics, Right = Quote & Join */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-7">
                {/* Product lines */}
                <Card className="space-y-4">
                  <CardHeader title={t('participant.detail.linesHeading')} />
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-line text-[11px] font-semibold text-muted">
                          <th className="py-2 pr-3">{t('participant.detail.colSku')}</th>
                          <th className="py-2 pr-3">{t('participant.detail.colProduct')}</th>
                          <th className="py-2 pr-3 text-right">
                            {t('participant.detail.colPlannedQty')}
                          </th>
                          <th className="py-2 text-right">
                            {t('participant.detail.colRetailRef')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {campaign.lines.map((line) => {
                          const lineImg = resolvePublicMediaUrl(line.imageS3Key ?? null);
                          return (
                            <tr key={line.productId} className="border-b border-line/60">
                              <td className="py-2.5 pr-3 font-mono font-semibold text-ink">
                                {line.sku}
                              </td>
                              <td className="py-2.5 pr-3">
                                <div className="flex items-center gap-2.5">
                                  {lineImg ? (
                                    <img
                                      src={lineImg}
                                      alt={line.name}
                                      className="h-9 w-9 rounded border border-line object-cover"
                                    />
                                  ) : null}
                                  <div>
                                    <div className="font-semibold text-ink">{line.name}</div>
                                    {typeof line.spec === 'string' && line.spec ? (
                                      <div className="text-[11px] text-muted">{line.spec}</div>
                                    ) : null}
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 pr-3 text-right font-mono text-ink">
                                {line.plannedQty.toLocaleString(i18n.language)}
                              </td>
                              <td className="py-2.5 text-right font-mono font-semibold text-ink">
                                {formatMoney(String(line.unitPrice), Currency.VND, i18n.language)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>

                {/* F31 Economics Breakdown — EVERY profit row explicitly labelled projected / non-guaranteed */}
                <Card className="space-y-4">
                  <CardHeader title={t('participant.detail.economicsHeading')} />

                  <Notice variant="info">{campaign.economics.disclaimer}</Notice>

                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                      <dt className="text-[11px] text-muted">
                        {t('participant.detail.costPriceLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-bold text-ink">
                        {formatMoney(
                          String(campaign.unitEconomics.costPrice),
                          Currency.VND,
                          i18n.language,
                        )}
                      </dd>
                    </div>

                    <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                      <dt className="text-[11px] text-muted">
                        {t('participant.detail.logisticsStorageLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-ink">
                        {formatMoney(
                          String(
                            campaign.unitEconomics.logisticsCost +
                              campaign.unitEconomics.storageCost +
                              campaign.unitEconomics.otherCost,
                          ),
                          Currency.VND,
                          i18n.language,
                        )}
                      </dd>
                    </div>

                    <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                      <dt className="text-[11px] text-muted">
                        {t('participant.detail.totalUnitCostLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-ink">
                        {formatMoney(
                          String(campaign.unitEconomics.totalCost),
                          Currency.VND,
                          i18n.language,
                        )}
                      </dd>
                    </div>

                    <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                      <dt className="text-[11px] text-muted">
                        {t('participant.detail.retailPriceLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-bold text-ink">
                        {formatMoney(
                          String(campaign.unitEconomics.revenue),
                          Currency.VND,
                          i18n.language,
                        )}
                      </dd>
                    </div>

                    <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                      <dt className="text-[11px] text-muted">
                        {t('participant.detail.totalLotValueLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-ink">
                        {formatMoney(
                          String(campaign.economics.totalCost),
                          Currency.VND,
                          i18n.language,
                        )}
                      </dd>
                    </div>

                    <div className="rounded-md border border-line bg-surface-alt/40 p-3">
                      <dt className="text-[11px] text-muted">
                        {t('participant.detail.totalLotRevenueLabel')}
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-ink">
                        {formatMoney(
                          String(campaign.economics.totalRevenue),
                          Currency.VND,
                          i18n.language,
                        )}
                      </dd>
                    </div>
                  </dl>

                  <div className="space-y-2 rounded-md border border-teal/30 bg-mint/25 p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted">
                        {t('participant.detail.unitExpectedProfitLabel')}
                      </span>
                      <span className="font-mono font-bold text-ink">
                        {formatMoney(
                          String(campaign.unitEconomics.expectedProfit),
                          Currency.VND,
                          i18n.language,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {t('participant.detail.participantUnitProfitLabel')}
                      </span>
                      <span className="font-mono font-bold text-teal">
                        {formatMoney(
                          String(campaign.unitEconomics.participantShare),
                          Currency.VND,
                          i18n.language,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted">
                        {t('participant.detail.retailerUnitShareLabel')}
                      </span>
                      <span className="font-mono text-ink">
                        {formatMoney(
                          String(campaign.unitEconomics.retailerShare),
                          Currency.VND,
                          i18n.language,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted">
                        {t('participant.detail.cvcUnitShareLabel')}
                      </span>
                      <span className="font-mono text-ink">
                        {formatMoney(
                          String(campaign.unitEconomics.cvcShare),
                          Currency.VND,
                          i18n.language,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-teal/20 pt-2">
                      <span className="font-semibold text-ink">
                        {t('participant.detail.lotExpectedProfitLabel')}
                      </span>
                      <span className="font-mono font-bold text-ink">
                        {formatMoney(
                          String(campaign.economics.expectedProfit),
                          Currency.VND,
                          i18n.language,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {t('participant.detail.lotParticipantShareLabel')}
                      </span>
                      <span className="font-mono font-bold text-teal">
                        {formatMoney(
                          String(campaign.economics.participantShare),
                          Currency.VND,
                          i18n.language,
                        )}
                      </span>
                    </div>
                  </div>
                </Card>

                {/* 45-Day + 3% Return Terms */}
                <Card className="space-y-2.5">
                  <CardHeader
                    title={t('participant.detail.returnPolicyHeading', {
                      days: campaign.returnAfterDays ?? 45,
                      bonus:
                        Math.round(((campaign.returnBonusRate ?? 0.03) as number) * 10000) / 100,
                    })}
                  />
                  <p className="text-xs leading-relaxed text-muted">
                    {t('participant.detail.returnPolicyBody', {
                      days: campaign.returnAfterDays ?? 45,
                      bonus:
                        Math.round(((campaign.returnBonusRate ?? 0.03) as number) * 10000) / 100,
                    })}
                  </p>
                </Card>

                {/* Market Demand Surveys & Risks */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Card className="space-y-3">
                    <CardHeader title={t('participant.detail.surveysHeading')} />
                    {campaign.surveys && campaign.surveys.length > 0 ? (
                      <ul className="space-y-2 text-xs">
                        {campaign.surveys.map((sv) => (
                          <li
                            key={sv.id}
                            className="rounded-md border border-line bg-surface-alt/40 p-3"
                          >
                            <div className="font-bold text-ink">{sv.title ?? 'Survey'}</div>
                            {sv.payload ? (
                              <pre className="mt-1 overflow-x-auto text-[11px] whitespace-pre-wrap text-muted">
                                {JSON.stringify(sv.payload, null, 2)}
                              </pre>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted">{t('participant.detail.surveysEmpty')}</p>
                    )}
                  </Card>

                  <Card className="space-y-3">
                    <CardHeader title={t('participant.detail.risksHeading')} />
                    {campaign.risks.length > 0 ? (
                      <ul className="space-y-2 text-xs">
                        {campaign.risks.map((rk, idx) => (
                          <li
                            key={`${rk.kind}-${idx}`}
                            className="space-y-1 rounded-md border border-line bg-surface-alt/40 p-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-ink">{rk.kind}</span>
                              <Badge
                                tone={
                                  rk.level === 'HIGH'
                                    ? 'red'
                                    : rk.level === 'MEDIUM'
                                      ? 'orange'
                                      : 'teal'
                                }
                              >
                                {rk.level}
                              </Badge>
                            </div>
                            {rk.note ? <p className="text-ink">{rk.note}</p> : null}
                            {rk.mitigation ? (
                              <p className="text-[11px] text-muted">
                                <strong>{t('participant.detail.mitigationPrefix')}</strong>{' '}
                                {rk.mitigation}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted">{t('participant.detail.risksEmpty')}</p>
                    )}
                  </Card>
                </div>
              </div>

              {/* Right Column: F32 Quote & Join Panel */}
              <div className="space-y-4 lg:col-span-5">
                <Card className="space-y-4">
                  <CardHeader title={t('participant.join.cardTitle')} />

                  {existingActiveSlot ? (
                    <Notice variant="info" title={t('participant.join.alreadyJoinedNotice')}>
                      <div className="mt-2">
                        <Button
                          size="sm"
                          iconRight="arrow"
                          onClick={() =>
                            navigate(
                              `/app/participant/participations/${encodeURIComponent(existingActiveSlot.id)}`,
                            )
                          }
                        >
                          {t('participant.join.openMySlotAction')}
                        </Button>
                      </div>
                    </Notice>
                  ) : null}

                  {isCapacityRaceError ? (
                    <Notice variant="warning" title={t('participant.join.capacityExhaustedTitle')}>
                      <div className="space-y-2.5 text-xs">
                        <p>{joinError?.message}</p>
                        <p>{t('participant.join.capacityExhaustedGuide')}</p>
                        {typeof raceDetails?.remaining === 'number' ? (
                          <div className="font-bold text-ink">
                            {t('participant.join.remainingCapacityLabel', {
                              remaining: raceDetails.remaining,
                            })}
                          </div>
                        ) : null}
                        <div>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => navigate('/app/participant/campaigns?status=OPEN')}
                          >
                            {t('participant.join.backToCampaignsCta')}
                          </Button>
                        </div>
                      </div>
                    </Notice>
                  ) : joinError ? (
                    <Notice variant="danger" title={joinError.message}>
                      {joinError.code === 'ALREADY_JOINED' && raceDetails?.participationId ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            navigate(
                              `/app/participant/participations/${encodeURIComponent(String(raceDetails.participationId))}`,
                            )
                          }
                        >
                          {t('participant.join.openMySlotAction')}
                        </Button>
                      ) : null}
                    </Notice>
                  ) : null}

                  {!campaign.registrationOpen ? (
                    <Notice variant="warning">{t('participant.detail.statusClosedNotice')}</Notice>
                  ) : (
                    <div className="space-y-4">
                      {!meetsKycLevel('BASIC') ? (
                        <Notice variant="info">
                          <div className="space-y-2">
                            <p>{t('participant.join.kycNotice')}</p>
                            <Link
                              to="/app/account/kyc"
                              className="inline-block font-bold text-teal hover:underline"
                            >
                              {t('participant.join.goToKyc')} →
                            </Link>
                          </div>
                        </Notice>
                      ) : null}

                      <FormField
                        label={t('participant.join.amountInputLabel')}
                        required
                        error={quoteError ?? undefined}
                      >
                        {(props) => (
                          <NumberInput
                            {...props}
                            currency={Currency.VND}
                            value={amountInput}
                            onChange={(val) => {
                              setAmountInput(val);
                              setQuoteData(null);
                            }}
                          />
                        )}
                      </FormField>

                      <FormField label={t('participant.join.noteInputLabel')}>
                        {(props) => (
                          <Input
                            {...props}
                            value={noteInput}
                            onChange={(e) => setNoteInput(e.target.value)}
                          />
                        )}
                      </FormField>

                      <Button
                        variant="secondary"
                        size="sm"
                        className="w-full"
                        loading={quoteMutation.isPending}
                        disabled={!amountInput || quoteMutation.isPending || joinMutation.isPending}
                        onClick={() => quoteMutation.mutate(amountInput)}
                      >
                        {t('participant.join.quoteAction')}
                      </Button>

                      {quoteData ? (
                        <div className="space-y-3 rounded-lg border border-teal/40 bg-mint/30 p-4 text-xs">
                          <h3 className="font-bold text-ink">
                            {t('participant.join.quoteResultHeading')}
                          </h3>
                          <dl className="space-y-2">
                            <div className="flex items-center justify-between">
                              <dt className="text-muted">
                                {t('participant.join.wholeUnitsLabel')}
                              </dt>
                              <dd className="font-mono text-sm font-extrabold text-teal">
                                {quoteData.units.toLocaleString(i18n.language)}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between">
                              <dt className="text-muted">{t('participant.join.payableLabel')}</dt>
                              <dd className="font-mono font-bold text-ink">
                                {formatMoney(
                                  String(quoteData.amountPayable),
                                  Currency.VND,
                                  i18n.language,
                                )}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between">
                              <dt className="text-muted">{t('participant.join.leftoverLabel')}</dt>
                              <dd className="font-mono text-ink">
                                {formatMoney(
                                  String(quoteData.leftover),
                                  Currency.VND,
                                  i18n.language,
                                )}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between border-t border-teal/20 pt-2">
                              <dt className="font-semibold text-ink">
                                {t('participant.join.projectedProfitLabel')}
                              </dt>
                              <dd className="font-mono font-bold text-teal">
                                {formatMoney(
                                  String(quoteData.units * campaign.unitEconomics.participantShare),
                                  Currency.VND,
                                  i18n.language,
                                )}
                              </dd>
                            </div>
                          </dl>

                          <div className="text-[11px] font-medium text-muted">
                            {t('participant.join.remainingCapacityLabel', {
                              remaining: quoteData.remaining,
                            })}
                          </div>

                          <Button
                            size="md"
                            className="w-full"
                            iconRight="arrow"
                            loading={joinMutation.isPending}
                            disabled={
                              !quoteData.canJoin ||
                              joinMutation.isPending ||
                              !meetsKycLevel('BASIC')
                            }
                            onClick={() => joinMutation.mutate()}
                          >
                            {joinMutation.isPending
                              ? t('participant.join.joiningLocked')
                              : t('participant.join.confirmJoinAction')}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  )}
                </Card>
              </div>
            </div>

            {/* 7-Stage Timeline Stepper */}
            <CampaignSevenStageStepper
              campaignId={campaign.id}
              currentStage={campaign.stage}
              timeline={timelineQuery.data}
              showReportDownloads
            />
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}
