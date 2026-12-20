import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { AsyncStateView, Button, Card, CardHeader, ConfirmDialog, Notice } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';

import { buyerApi, type PublishedSourcingOption } from '../api';

function ProposalFile({
  requestId,
  optionId,
  fileId,
  label,
}: {
  requestId: string;
  optionId: string;
  fileId: string;
  label: string;
}) {
  const file = useQuery({
    queryKey: ['buyer', 'proposal-file', requestId, optionId, fileId],
    queryFn: ({ signal }) =>
      apiRequest<{ url: string; mime: string }>(
        `/api/v1/sourcing-requests/${encodeURIComponent(requestId)}/proposals/${encodeURIComponent(optionId)}/files/${encodeURIComponent(fileId)}`,
        { signal },
      ),
    staleTime: 180000,
    refetchInterval: 240000,
  });
  if (file.error)
    return (
      <Button onClick={() => void file.refetch()}>
        {label} · {file.error.message}
      </Button>
    );
  if (!file.data) return <span>{label} …</span>;
  return (
    <a className="block text-teal underline" target="_blank" rel="noreferrer" href={file.data.url}>
      {file.data.mime.startsWith('image/') ? (
        <img
          className="max-h-40 w-full object-contain"
          src={file.data.url}
          alt={label}
          loading="lazy"
        />
      ) : (
        label + ' · PDF'
      )}
    </a>
  );
}
export function PublishedOptionsTable({
  requestId,
  quantity,
}: {
  requestId: string;
  quantity: number | null;
}) {
  const { t } = useTranslation();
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
  return (
    <Card>
      <CardHeader title={t('buyer.rfq.optionHeading')} />
      <AsyncStateView
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        <OptionsComparison
          requestId={requestId}
          options={options}
          quantity={quantity}
          onSelect={setSelected}
        />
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

export function OptionsComparison({
  requestId,
  quantity,
  options,
  onSelect,
  fileNames,
}: {
  requestId?: string;
  quantity: number | null;
  options: PublishedSourcingOption[];
  onSelect?: (option: PublishedSourcingOption) => void;
  fileNames?: Record<string, string[]>;
}) {
  const { t, i18n } = useTranslation();
  const rows: [string, (option: PublishedSourcingOption) => string | number | null | undefined][] =
    [
      [
        t('buyer.rfq.colUnitPrice'),
        (o) =>
          o.displayUnitPriceCny &&
          formatMoney(o.displayUnitPriceCny, Currency.CNY, i18n.language, 4),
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
    <div className="overflow-x-auto">
      <table
        style={{ minWidth: '100%', width: 'max-content' }}
        className="border-separate border-spacing-0 text-left text-sm"
      >
        <thead>
          <tr>
            <th style={{ left: 0, zIndex: 1 }} className="sticky bg-white p-3">
              {t('buyer.rfq.criterion')}
            </th>
            {options.map((o) => (
              <th key={o.id} scope="col" className="min-w-44 bg-surface-alt p-3">
                {o.optionLabel}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" style={{ left: 0, zIndex: 1 }} className="sticky bg-white p-3">
              {t('buyer.rfq.proposalMedia')}
            </th>
            {options.map((o) => (
              <td className="p-3" key={o.id}>
                {!requestId
                  ? fileNames?.[o.id]?.join(', ') || '—'
                  : o.mediaFileIds?.length
                    ? o.mediaFileIds.map((fileId, index) => (
                        <ProposalFile
                          key={fileId}
                          fileId={fileId}
                          optionId={o.id}
                          requestId={requestId}
                          label={
                            o.optionLabel + ' · ' + t('buyer.rfq.proposalMedia') + ' ' + (index + 1)
                          }
                        />
                      ))
                    : '—'}
              </td>
            ))}
          </tr>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <th
                scope="row"
                style={{ left: 0, zIndex: 1 }}
                className="sticky max-w-36 border-b border-line bg-white p-3"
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
              <th
                scope="row"
                style={{ left: 0, zIndex: 1 }}
                className="sticky border-b bg-white p-3"
              >
                {label}
              </th>
              {options.map((option) => {
                const row = option.specComparisonRows?.find((s) => s.key === key);
                return (
                  <td className="max-w-72 border-b p-3 [overflow-wrap:anywhere]" key={option.id}>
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
          {onSelect && (
            <tr>
              <th scope="row" style={{ left: 0, zIndex: 1 }} className="sticky bg-white p-3">
                {t('common.actions')}
              </th>
              {options.map((option) => (
                <td key={option.id} className="p-3">
                  <Button onClick={() => onSelect(option)}>{t('buyer.rfq.openOption')}</Button>
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
