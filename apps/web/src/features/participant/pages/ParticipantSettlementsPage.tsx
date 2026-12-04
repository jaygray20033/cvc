import { Currency } from '@cvc/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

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
} from '@/components/ui';
import { formatDateTime, formatMoney } from '@/lib/format';

import { participantApi } from '../api';

export default function ParticipantSettlementsPage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const [selectedId, setSelectedId] = useState(searchParams.get('participationId') ?? '');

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

  const settlementQuery = useQuery({
    queryKey: ['participant', 'settlement', activeParticipationId],
    queryFn: ({ signal }) =>
      participantApi.getParticipationSettlement(activeParticipationId, { format: 'json' }, signal),
    enabled: Boolean(activeParticipationId),
  });

  const handleExportCsv = async () => {
    if (!activeParticipationId) return;
    const res = await participantApi.getParticipationSettlement(activeParticipationId, {
      format: 'csv',
    });
    if (!res.csv) return;
    const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `settlement-${activeParticipationId}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSelectSlot = (nextId: string) => {
    setSelectedId(nextId);
    const sp = new URLSearchParams(searchParams);
    sp.set('participationId', nextId);
    setSearchParams(sp, { replace: true });
  };

  const statement = settlementQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('participant.settlements.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('participant.settlements.subtitle')}</p>
        </div>

        {activeParticipationId ? (
          <Button
            size="sm"
            variant="secondary"
            icon="download"
            onClick={() => void handleExportCsv()}
          >
            {t('participant.settlements.downloadCsvAction')}
          </Button>
        ) : null}
      </div>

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
              <FormField label={t('participant.settlements.selectParticipationLabel')}>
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
              isLoading={settlementQuery.isLoading}
              error={settlementQuery.error}
              onRetry={() => void settlementQuery.refetch()}
            >
              {statement ? (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-base font-bold text-ink">{statement.campaignName}</h2>
                    <Badge tone={statement.reconciliation.status === 'MATCHED' ? 'teal' : 'orange'}>
                      {statement.reconciliation.status === 'MATCHED'
                        ? t('participant.settlements.reconMatched')
                        : t('participant.settlements.reconVariance')}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Metric
                      label={t('participant.container.amountPaidLabel')}
                      value={formatMoney(
                        String(statement.totals.paid),
                        Currency.VND,
                        i18n.language,
                      )}
                    />
                    <Metric
                      label={t('participant.container.collectedRevenueLabel')}
                      value={formatMoney(
                        String(statement.totals.collected),
                        Currency.VND,
                        i18n.language,
                      )}
                    />
                    <Metric
                      label={t('participant.container.provisionalProfitLabel')}
                      value={formatMoney(
                        String(statement.totals.profitShare),
                        Currency.VND,
                        i18n.language,
                      )}
                    />
                    <Metric
                      label={t('participant.container.outstandingAmountLabel')}
                      value={formatMoney(
                        String(statement.totals.outstanding),
                        Currency.VND,
                        i18n.language,
                      )}
                    />
                  </div>

                  <Card className="space-y-4">
                    <CardHeader title={statement.campaignName} />
                    {statement.lines.length === 0 ? (
                      <EmptyState title={t('participant.settlements.emptyLines')} />
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-line text-[11px] font-semibold text-muted">
                              <th className="py-2 pr-3">{t('participant.settlements.colTime')}</th>
                              <th className="py-2 pr-3">{t('participant.settlements.colType')}</th>
                              <th className="py-2 pr-3">{t('participant.settlements.colLabel')}</th>
                              <th className="py-2 pr-3 text-right">
                                {t('participant.settlements.colUnits')}
                              </th>
                              <th className="py-2 text-right">
                                {t('participant.settlements.colAmount')}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {statement.lines.map((ln, idx) => (
                              <tr key={`${ln.refId}-${idx}`} className="border-b border-line/60">
                                <td className="py-2.5 pr-3 text-muted">
                                  {ln.at ? formatDateTime(ln.at, i18n.language) : '—'}
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-[11px] text-ink">
                                  {ln.type}
                                </td>
                                <td className="py-2.5 pr-3 text-ink">{ln.label}</td>
                                <td className="py-2.5 pr-3 text-right font-mono text-ink">
                                  {ln.units}
                                </td>
                                <td className="py-2.5 text-right font-mono font-bold text-ink">
                                  {formatMoney(String(ln.amount), Currency.VND, i18n.language)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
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
