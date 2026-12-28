import { Currency, quoteTotal } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { AsyncStateView, Button, Card, CardHeader, ConfirmDialog, Notice } from '@/components/ui';
import { FilePreview } from '@/features/shared/FilePreview';
import { useNoticeTarget } from '@/features/shared/useNoticeTarget';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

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
  return (
    <FilePreview
      downloadable
      label={label}
      endpoint={`/api/v1/sourcing-requests/${encodeURIComponent(requestId)}/proposals/${encodeURIComponent(optionId)}/files/${encodeURIComponent(fileId)}`}
    />
  );
}
export function PublishedOptionsTable({
  requestId,
  quantity,
}: {
  requestId: string;
  quantity: number | null;
}) {
  const { t, i18n } = useTranslation();
  const target = useNoticeTarget('option');
  const navigate = useNavigate();
  const client = useQueryClient();
  const [selected, setSelected] = useState<PublishedSourcingOption | null>(null);
  const select = useMutation({
    mutationFn: (option: PublishedSourcingOption) =>
      buyerApi.selectProposal(requestId, option.id, option.boardVersion),
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: ['buyer'] });
      navigate('/app/buyer/orders/' + encodeURIComponent(result.orderId));
    },
  });
  const query = useQuery<PublishedSourcingOption[]>({
    queryKey: ['buyer', 'published-options', requestId],
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    // Reconcile revoked previews on visible boards without polling each file.
    refetchInterval: ({ state }) =>
      state.data?.some((option) => option.mediaFileIds?.length) ? 15000 : false,
    gcTime: 0,
    queryFn: ({ signal }) => buyerApi.listProposals(requestId, signal),
  });
  const options = query.data ?? [];
  const current = options.find(
    (o) => o.id === selected?.id && o.boardVersion === selected?.boardVersion,
  );
  const locked = options.some((o) => o.status === 'SELECTED');
  const changed =
    (!!selected && !current) ||
    (select.error instanceof ApiClientError && select.error.code === 'SOURCING_VERSION_CONFLICT');
  const summary =
    current &&
    [
      current.optionLabel,
      current.boardVersion && t('buyer.rfq.boardVersion', { version: current.boardVersion }),
      t('buyer.rfq.estimatedVnd') +
        ' ' +
        formatMoney(current.displayUnitPriceVnd, Currency.VND, i18n.language, 2, 2),
      quantity != null &&
        t('buyer.rfq.goodsTotal') +
          ' ' +
          formatMoney(
            quoteTotal(current.displayUnitPriceVnd, quantity, 2),
            Currency.VND,
            i18n.language,
            2,
            2,
          ),
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <Card>
      <CardHeader title={t('buyer.rfq.optionHeading')} />
      <AsyncStateView
        isLoading={query.isLoading || (!query.isFetchedAfterMount && query.isFetching)}
        error={query.error}
        isEmpty={!options.length}
        emptyTitle={t('buyer.rfq.waitingOptions')}
        onRetry={() => void query.refetch()}
      >
        <OptionsComparison
          target={target}
          requestId={requestId}
          options={options}
          quantity={quantity}
          onSelect={
            locked
              ? undefined
              : (option) => {
                  select.reset();
                  setSelected(option);
                }
          }
        />
        {changed ? (
          <Notice variant="warning">{t('buyer.rfq.boardChanged')}</Notice>
        ) : (
          select.error && <Notice variant="danger">{select.error.message}</Notice>
        )}
        <ConfirmDialog
          open={!!current && !locked}
          onClose={() => setSelected(null)}
          loading={select.isPending || query.isFetching}
          title={t('buyer.rfq.openOption')}
          description={summary}
          confirmLabel={t('buyer.rfq.openOption')}
          onConfirm={() => {
            if (current && !locked && !query.isFetching && !select.isPending)
              select.mutate(current, {
                onError: () => {
                  setSelected(null);
                  void query.refetch();
                },
              });
          }}
        />
      </AsyncStateView>
    </Card>
  );
}

export function OptionsComparison({
  target,
  requestId,
  quantity,
  options,
  onSelect,
  fileNames,
}: {
  target?: ReturnType<typeof useNoticeTarget>;
  requestId?: string;
  quantity: number | null;
  options: PublishedSourcingOption[];
  onSelect?: (option: PublishedSourcingOption) => void;
  fileNames?: Record<string, string[]>;
}) {
  const { t, i18n } = useTranslation();

  const rows: [string, (option: PublishedSourcingOption) => string | number | null | undefined][] =
    [
      [t('vnCompare.name'), (o) => o.anonymizedSupplierSummary?.name],
      [t('vnCompare.companyAddress'), (o) => o.anonymizedSupplierSummary?.companyAddress],
      [t('vnCompare.category'), (o) => o.anonymizedSupplierSummary?.categoryVi],
      [t('vnCompare.product'), (o) => o.anonymizedSupplierSummary?.productNameVi],
      [t('vnCompare.quantity'), () => quantity?.toLocaleString(i18n.language)],
      [t('vnCompare.unit'), (o) => o.anonymizedSupplierSummary?.unit],
      [
        t('buyer.rfq.colUnitPrice'),
        (o) =>
          o.displayUnitPriceCny &&
          formatMoney(o.displayUnitPriceCny, Currency.CNY, i18n.language, 4),
      ],
      [
        t('salesPreview.rate'),
        (o) =>
          o.anonymizedSupplierSummary?.estimatedRate &&
          formatMoney(o.anonymizedSupplierSummary.estimatedRate, Currency.VND, i18n.language, 2, 2),
      ],
      [
        t('buyer.rfq.estimatedVnd'),
        (o) => formatMoney(o.displayUnitPriceVnd, Currency.VND, i18n.language, 2, 2),
      ],
      ...(quantity == null
        ? []
        : [
            [
              t('buyer.rfq.goodsTotal'),
              (o: PublishedSourcingOption) =>
                formatMoney(
                  quoteTotal(o.displayUnitPriceVnd, quantity, 2),
                  Currency.VND,
                  i18n.language,
                  2,
                  2,
                ),
            ] as [string, (o: PublishedSourcingOption) => string],
          ]),
      [t('buyer.rfq.colMoq'), (o) => o.moq?.toLocaleString(i18n.language)],
      [
        t('buyer.rfq.colTerms'),
        (o) => [o.incoterms, o.deliveryConditions].filter(Boolean).join(' · '),
      ],
      [t('vnPrice.paymentTerms'), (o) => o.paymentTerms],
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
    <div
      tabIndex={0}
      role="region"
      aria-label={t('buyer.rfq.optionHeading')}
      className="min-w-0 max-w-full overflow-x-auto [container-type:inline-size] [--criterion:min(35cqi,9rem)] scroll-pl-[var(--criterion)] focus-visible:outline-teal [&_th]:[overflow-wrap:anywhere]"
    >
      {options.length > 1 && (
        <p className="sticky left-0 mb-2 text-xs text-muted">{t('buyer.rfq.scrollOptions')}</p>
      )}
      <table
        style={{
          minWidth: '100%',
          width: `calc(var(--criterion) + ${options.length} * min(65cqi, 18rem))`,
        }}
        className="table-fixed border-separate border-spacing-0 text-left text-sm"
      >
        <colgroup>
          <col style={{ width: 'var(--criterion)' }} />
          <col span={options.length} />
        </colgroup>
        <thead>
          <tr>
            <th style={{ left: 0, zIndex: 1 }} className="sticky bg-white p-3">
              {t('buyer.rfq.criterion')}
            </th>
            {options.map((o) => (
              <th
                {...target?.(o.optionCode)}
                key={o.id}
                scope="col"
                className="data-[notice-target]:ring-2 data-[notice-target]:ring-inset data-[notice-target]:ring-teal bg-surface-alt p-3"
              >
                {o.optionLabel}
                {requestId && o.publishedAt && (
                  <time className="block text-xs font-normal text-muted" dateTime={o.publishedAt}>
                    {formatDateTime(o.publishedAt, i18n.language)}
                  </time>
                )}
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
              <td className="max-w-72 p-3 [overflow-wrap:anywhere]" key={o.id}>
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
                <td
                  key={o.id}
                  className="max-w-72 whitespace-pre-wrap border-b border-line p-3 [overflow-wrap:anywhere]"
                >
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
                className="sticky max-w-36 border-b bg-white p-3 [overflow-wrap:anywhere]"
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
                        {!row.matches && row.requested && ` (← ${row.requested} ${row.unit})`}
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
                  <Button
                    className="h-auto min-h-10 max-w-full whitespace-normal [overflow-wrap:anywhere]"
                    onClick={() => onSelect(option)}
                  >
                    {t('buyer.rfq.openOption')}
                  </Button>
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
