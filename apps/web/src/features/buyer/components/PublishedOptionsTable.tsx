import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { AsyncStateView, Button, Card, CardHeader, ConfirmDialog, Notice } from '@/components/ui';
import { formatMoney } from '@/lib/format';

import { buyerApi, type PublishedSourcingOption } from '../api';

export function PublishedOptionsTable({
  requestId,
  quantity,
}: {
  requestId: string;
  quantity: number | null;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [selected, setSelected] = useState<PublishedSourcingOption | null>(null);
  const select = useMutation({
    mutationFn: (id: string) => buyerApi.selectProposal(requestId, id),
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: ['buyer'] });
      navigate('/app/buyer/orders/' + encodeURIComponent(result.orderId));
    },
  });
  const query = useQuery({
    queryKey: ['buyer', 'published-options', requestId],
    queryFn: ({ signal }) => buyerApi.listProposals(requestId, signal),
  });
  const options = query.data ?? [];
  if (query.isSuccess && !options.length) return null;
  const rows: [string, (option: PublishedSourcingOption) => string | number | null | undefined][] =
    [
      [
        t('buyer.rfq.colUnitPrice'),
        (o) =>
          o.displayUnitPriceCny && formatMoney(o.displayUnitPriceCny, Currency.CNY, i18n.language),
      ],
      [
        t('buyer.rfq.estimatedVnd'),
        (o) => formatMoney(o.displayUnitPriceVnd, Currency.VND, i18n.language),
      ],
      [
        t('buyer.rfq.goodsTotal'),
        (o) => {
          if (quantity == null) return null;
          const [whole, fraction = ''] = o.displayUnitPriceVnd.split('.');
          const cents = BigInt(whole + fraction.padEnd(2, '0')) * BigInt(quantity);
          return ((cents + 50n) / 100n).toLocaleString(i18n.language);
        },
      ],
      [t('buyer.rfq.colMoq'), (o) => o.moq],
      [t('buyer.rfq.colTerms'), (o) => o.incoterms],
      [t('buyer.rfq.colLeadTime'), (o) => o.leadTimeDays],
      [t('buyer.rfq.warranty'), (o) => o.warrantyTerms],
      [t('buyer.rfq.province'), (o) => o.anonymizedSupplierSummary?.province],
      [t('buyer.rfq.established'), (o) => o.anonymizedSupplierSummary?.establishedYear],
      [t('buyer.rfq.scale'), (o) => o.anonymizedSupplierSummary?.factoryScale],
      [t('buyer.rfq.certificates'), (o) => o.anonymizedSupplierSummary?.certificationsSummary],
      [
        t('buyer.rfq.licence'),
        (o) => (o.anonymizedSupplierSummary?.legalVerified ? t('buyer.rfq.verified') : null),
      ],
      [t('buyer.rfq.advice'), (o) => o.cvcAdvisorNotes],
    ];
  const specLabels = new Map(
    options.flatMap((option) =>
      (option.specComparisonRows ?? []).map((row) => [row.key, row.label] as const),
    ),
  );
  return (
    <Card>
      <CardHeader title={t('buyer.rfq.optionHeading')} />
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-left text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 bg-white p-3">{t('buyer.rfq.criterion')}</th>
                {options.map((o) => (
                  <th key={o.id} scope="col" className="min-w-44 bg-surface-alt p-3">
                    {o.optionLabel}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, value]) => (
                <tr key={label}>
                  <th
                    scope="row"
                    className="sticky left-0 max-w-36 border-b border-line bg-white p-3"
                  >
                    {label}
                  </th>
                  {options.map((o) => (
                    <td key={o.id} className="border-b border-line p-3">
                      {value(o) ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
              {Array.from(specLabels, ([key, label]) => (
                <tr key={key}>
                  <th scope="row" className="sticky left-0 border-b bg-white p-3">
                    {label}
                  </th>
                  {options.map((option) => {
                    const row = option.specComparisonRows?.find((s) => s.key === key);
                    return (
                      <td className="border-b p-3" key={option.id}>
                        {row ? (
                          <span className={row.matches ? 'bg-green-100 p-1' : 'bg-yellow-100 p-1'}>
                            {t(row.matches ? 'buyer.rfq.specExact' : 'buyer.rfq.specDifferent')} ·{' '}
                            {row.offered} {row.unit}
                            {!row.matches && ` (← ${row.requested} ${row.unit})`}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <th scope="row" className="sticky left-0 bg-white p-3">
                  {t('common.actions')}
                </th>
                {options.map((option) => (
                  <td key={option.id} className="p-3">
                    <Button onClick={() => setSelected(option)}>{t('buyer.rfq.openOption')}</Button>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        {select.error && <Notice variant="danger">{select.error.message}</Notice>}
        <ConfirmDialog
          open={!!selected}
          onClose={() => setSelected(null)}
          loading={select.isPending}
          title={t('buyer.rfq.openOption')}
          description={selected?.optionLabel}
          confirmLabel={t('buyer.rfq.openOption')}
          onConfirm={() => {
            if (selected) select.mutate(selected.id, { onError: () => setSelected(null) });
          }}
        />
      </AsyncStateView>
    </Card>
  );
}
