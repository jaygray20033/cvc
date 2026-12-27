import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  FormField,
  Input,
  Notice,
  StatusBadge,
  useToast,
} from '@/components/ui';
import { FilePreview } from '@/features/shared/FilePreview';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { formatDate, formatDateTime, formatMoney, formatNumber } from '@/lib/format';
import { formatSpec } from '@/lib/spec-unit';

import { buyerApi, type SourcingQuoteItem } from '../api';
import { PublishedOptionsTable } from '../components/PublishedOptionsTable';

function isQuoteExpired(quote: SourcingQuoteItem): boolean {
  if (quote.expired === true) return true;
  if (!quote.validUntil) return false;
  return new Date(quote.validUntil).getTime() <= Date.now();
}

function formatTargetMoney(
  value: string | number,
  currency: string | null | undefined,
  locale: string,
): string {
  if (String(currency ?? 'VND').toUpperCase() === 'USD') {
    return `${formatNumber(value, locale)} USD`;
  }
  return formatMoney(
    value,
    String(currency ?? 'VND').toUpperCase() === 'CNY' ? Currency.CNY : Currency.VND,
    locale,
  );
}

export default function BuyerRfqDetailPage() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [quoteToSelect, setQuoteToSelect] = useState<SourcingQuoteItem | null>(null);
  const [selectionNote, setSelectionNote] = useState('');
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  const rfqQuery = useQuery({
    queryKey: ['buyer', 'rfq', id],
    queryFn: ({ signal }) => buyerApi.getRfq(id, signal),
    enabled: Boolean(id),
  });

  const quotesQuery = useQuery({
    queryKey: ['buyer', 'rfq-quotes', id],
    queryFn: ({ signal }) => buyerApi.listQuotes(id, signal),
    enabled: Boolean(id),
  });

  const selectMutation = useMutation({
    mutationFn: (quote: SourcingQuoteItem) =>
      buyerApi.selectQuote(id, {
        quoteId: quote.id,
        note: selectionNote.trim() ? selectionNote.trim() : undefined,
      }),
    onSuccess: (res) => {
      pushToast(t('buyer.rfq.selectSuccessToast'));
      setQuoteToSelect(null);
      void queryClient.invalidateQueries({ queryKey: ['buyer'] });
      const targetOrderId = res.order?.id ?? res.orderId;
      if (targetOrderId) {
        navigate(`/app/buyer/orders/${encodeURIComponent(targetOrderId)}`);
      } else {
        void rfqQuery.refetch();
        void quotesQuery.refetch();
      }
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'SELECT_QUOTE_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => buyerApi.cancelRfq(id),
    onSuccess: () => {
      pushToast(t('buyer.rfq.cancelledToast'));
      setCancelDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['buyer'] });
      void rfqQuery.refetch();
    },
    onError: (err) => {
      setCancelDialogOpen(false);
      setActionError(
        err instanceof ApiClientError
          ? err
          : new ApiClientError({
              status: 500,
              code: 'CANCEL_RFQ_ERROR',
              message: t('errors.unexpectedError'),
            }),
      );
    },
  });

  const rfq = rfqQuery.data;
  const quotes = quotesQuery.data?.items ?? quotesQuery.data?.quotes ?? [];
  const canSelectOrCancel = rfq?.status === 'OPEN' || rfq?.status === 'QUOTED';

  return (
    <div className="space-y-6">
      <Breadcrumb
        items={[
          { label: t('nav.dashboard'), to: '/app/buyer/overview' },
          { label: t('nav.rfqs'), to: '/app/buyer/rfqs' },
          { label: rfq?.requestNo ?? id },
        ]}
      />

      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      <AsyncStateView
        isLoading={rfqQuery.isLoading || quotesQuery.isLoading}
        error={rfqQuery.error ?? quotesQuery.error}
        onRetry={() => {
          void rfqQuery.refetch();
          void quotesQuery.refetch();
        }}
      >
        {rfq ? (
          <>
            <Card className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-xl font-extrabold text-ink">
                      {t('buyer.rfq.detailTitle', { code: rfq.requestNo })}
                    </h1>
                    <StatusBadge status={rfq.status} />
                  </div>
                  <p className="mt-1 text-sm font-semibold text-ink">{rfq.title}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {rfq.order?.id ? (
                    <Link to={`/app/buyer/orders/${encodeURIComponent(rfq.order.id)}`}>
                      <Button iconRight="arrow">{t('buyer.rfq.openOrderLink')}</Button>
                    </Link>
                  ) : null}
                  {canSelectOrCancel ? (
                    <Button variant="danger" size="sm" onClick={() => setCancelDialogOpen(true)}>
                      {t('buyer.rfq.cancelRfq')}
                    </Button>
                  ) : null}
                </div>
              </div>

              <section aria-label={t('buyer.rfq.progressHeading')}>
                <h2 className="font-bold text-ink">{t('buyer.rfq.progressHeading')}</h2>
                <ol className="my-3 grid gap-2 sm:grid-cols-5">
                  {[1, 2, 3, 4, 5].map((step) => (
                    <li
                      key={step}
                      aria-current={step === rfq.progressStep ? 'step' : undefined}
                      className={cn(
                        'border-l-4 p-2 text-sm sm:border-l-0 sm:border-t-4',
                        step <= (rfq.progressStep ?? 1)
                          ? 'border-teal font-semibold text-ink'
                          : 'border-line text-muted',
                      )}
                    >
                      {step}. {t(`buyer.rfq.progress${step}`)}
                    </li>
                  ))}
                </ol>
                <p className="text-sm text-muted">{t('buyer.rfq.responseCommitment')}</p>
              </section>

              <dl className="grid grid-cols-1 gap-3 rounded-md bg-surface-alt p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <dt className="text-muted">{t('buyer.rfq.colQuantity')}</dt>
                  <dd className="mt-0.5 font-bold text-ink">
                    {rfq.quantity === null || rfq.quantity === undefined
                      ? rfq.quantityUndetermined
                        ? t('buyer.rfq.form4.quantityUndeterminedLabel')
                        : '—'
                      : `${rfq.quantity.toLocaleString(i18n.language)}${
                          rfq.quantityUnit ? ` ${rfq.quantityUnit}` : ''
                        }`}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">{t('buyer.rfq.colTargetPrice')}</dt>
                  <dd className="mt-0.5 font-bold text-ink">
                    {rfq.targetPrice !== null && rfq.targetPrice !== undefined
                      ? formatTargetMoney(rfq.targetPrice, rfq.targetCurrency, i18n.language)
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">{t('buyer.rfq.categoryLabel')}</dt>
                  <dd className="mt-0.5 font-bold text-ink">
                    {rfq.categoryBreadcrumbSnapshot ||
                      rfq.category?.name ||
                      (rfq.categoryUnknownByCustomer
                        ? t('buyer.rfq.form4.categoryUnknownShort')
                        : '—')}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">{t('buyer.rfq.colDeadline')}</dt>
                  <dd className="mt-0.5 font-bold text-ink">
                    {rfq.expiresAt ? formatDate(rfq.expiresAt, i18n.language) : '—'}
                  </dd>
                </div>
              </dl>

              {rfq.structuredSpecs && rfq.structuredSpecs.length > 0 ? (
                <div className="space-y-2">
                  <h2 className="text-sm font-bold text-ink">
                    {t('buyer.rfq.form4.specFieldsLabel')}
                  </h2>
                  <dl className="grid grid-cols-1 gap-2 rounded-md border border-line p-3.5 text-xs sm:grid-cols-2">
                    {rfq.structuredSpecs.map((spec) => (
                      <div key={`${spec.key}-${spec.label}`}>
                        <dt className="font-semibold text-muted">{spec.label}</dt>
                        <dd className="text-ink">{formatSpec(spec.value, spec.unit)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : (
                <p className="text-xs text-muted">{t('reviewFiles.empty')}</p>
              )}

              {rfq.additionalRequirements ? (
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-ink">
                    {t('buyer.rfq.form4.additionalRequirementsLabel')}
                  </h2>
                  <p className="rounded-md border border-line p-3.5 text-xs whitespace-pre-wrap text-muted">
                    {rfq.additionalRequirements}
                  </p>
                </div>
              ) : null}

              {rfq.referenceLinks && rfq.referenceLinks.length > 0 ? (
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-ink">
                    {t('buyer.rfq.form4.referenceLinksLabel')}
                  </h2>
                  <ul className="list-disc space-y-1 pl-5 text-xs text-teal">
                    {rfq.referenceLinks.map((link) => (
                      <li key={link} className="break-all">
                        <a href={link} target="_blank" rel="noreferrer noopener">
                          {link}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {rfq.content ? (
                <div className="rounded-md border border-line p-3.5 text-xs whitespace-pre-wrap text-muted">
                  {rfq.content}
                </div>
              ) : null}

              {rfq.contactFullName || rfq.preferredReplyChannels?.length || rfq.companyName ? (
                <dl className="grid grid-cols-1 gap-2 rounded-md border border-line p-3.5 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="font-semibold text-muted">
                      {t('buyer.rfq.form4.contactFullNameLabel')}
                    </dt>
                    <dd className="text-ink">
                      {rfq.contactFullName ?? '—'}
                      {rfq.companyName ? ` · ${rfq.companyName}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-muted">
                      {t('buyer.rfq.form4.replyChannelsLabel')}
                    </dt>
                    <dd className="text-ink">
                      {(rfq.preferredReplyChannels ?? []).join(', ') || '—'}
                    </dd>
                  </div>
                </dl>
              ) : null}

              {rfq.attachments && rfq.attachments.length > 0 ? (
                <div className="space-y-2">
                  <h2 className="text-sm font-bold text-ink">
                    {t('buyer.rfq.form4.specDocLabel')}
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {rfq.attachments.map((file, index) =>
                      file.fileObjectId ? (
                        <FilePreview
                          key={file.id}
                          label={(file.kind ?? 'FILE') + ' #' + (index + 1)}
                          endpoint={
                            ['MEDIA', 'SPEC_DOCUMENT'].includes(file.kind ?? '')
                              ? `/api/v1/sourcing-requests/${encodeURIComponent(id ?? '')}/attachments/${encodeURIComponent(file.id)}/files/${encodeURIComponent(file.fileObjectId)}`
                              : '/api/v1/files/' +
                                encodeURIComponent(file.fileObjectId) +
                                '/download'
                          }
                        />
                      ) : (
                        <Badge key={file.id} tone="gray">
                          {t('reviewFiles.unavailable')}
                        </Badge>
                      ),
                    )}
                  </div>
                </div>
              ) : null}
            </Card>

            <PublishedOptionsTable
              key={location.key}
              requestId={id}
              quantity={rfq.quantityUndetermined ? null : rfq.quantity}
            />

            {/* F21 Quote Comparison Table */}
            <Card>
              <CardHeader title={t('buyer.rfq.compareHeading')} />
              {quotes.length > 0 ? (
                <div className="overflow-x-auto rounded-md border border-line">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="bg-surface-alt text-[11px] font-semibold text-muted">
                        <th scope="col" className="px-3.5 py-3">
                          {t('buyer.rfq.colSupplier')}
                        </th>
                        <th scope="col" className="px-3.5 py-3 text-right">
                          {t('buyer.rfq.colUnitPrice')}
                        </th>
                        <th scope="col" className="px-3.5 py-3 text-right">
                          {t('buyer.rfq.colMoq')}
                        </th>
                        <th scope="col" className="px-3.5 py-3 text-right">
                          {t('buyer.rfq.colLeadTime')}
                        </th>
                        <th scope="col" className="px-3.5 py-3">
                          {t('buyer.rfq.colValidUntil')}
                        </th>
                        <th scope="col" className="px-3.5 py-3">
                          {t('buyer.rfq.colTerms')}
                        </th>
                        <th scope="col" className="px-3.5 py-3 text-right">
                          {t('common.actions')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {quotes.map((quote, index) => {
                        const expired = isQuoteExpired(quote);
                        const isSelected =
                          quote.status === 'SELECTED' ||
                          quotesQuery.data?.selectedQuoteId === quote.id;
                        const curr =
                          String(quote.currency).toUpperCase() === 'CNY'
                            ? Currency.CNY
                            : Currency.VND;

                        return (
                          <tr
                            key={quote.id}
                            data-expired={expired ? 'true' : 'false'}
                            className={cn(
                              'border-t border-line/80 transition',
                              expired && 'bg-surface-alt/40 opacity-50',
                              isSelected && 'bg-mint/40',
                            )}
                          >
                            <td className="px-3.5 py-3 font-semibold text-ink">
                              <div>{quote.supplierLabel ?? `#${index + 1}`}</div>
                              {quote.note ? (
                                <div className="mt-0.5 text-[11px] font-normal text-muted">
                                  {quote.note}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-3.5 py-3 text-right font-mono font-bold text-ink">
                              {formatMoney(quote.unitPrice, curr, i18n.language)}
                            </td>
                            <td className="px-3.5 py-3 text-right">
                              {quote.moq.toLocaleString(i18n.language)}
                            </td>
                            <td className="px-3.5 py-3 text-right">{quote.leadTimeDays}d</td>
                            <td className="px-3.5 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>
                                  {quote.validUntil
                                    ? formatDate(quote.validUntil, i18n.language)
                                    : '—'}
                                </span>
                                {expired ? (
                                  <Badge tone="gray">{t('buyer.rfq.expiredQuoteBadge')}</Badge>
                                ) : null}
                              </div>
                            </td>
                            <td className="px-3.5 py-3 text-muted">{quote.deliveryTerms ?? '—'}</td>
                            <td className="px-3.5 py-3 text-right">
                              {isSelected ? (
                                <Badge tone="teal">{t('buyer.rfq.selectedQuoteBadge')}</Badge>
                              ) : (
                                <Button
                                  size="sm"
                                  disabled={expired || !canSelectOrCancel}
                                  onClick={() => {
                                    setActionError(null);
                                    setQuoteToSelect(quote);
                                  }}
                                >
                                  {t('buyer.rfq.selectQuoteAction')}
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState title={t('buyer.rfq.compareEmpty')} />
              )}
            </Card>

            {/* Timeline */}
            {rfq.events && rfq.events.length > 0 ? (
              <Card>
                <CardHeader title={t('buyer.rfq.timelineHeading')} />
                <ol className="space-y-2.5 text-xs">
                  {rfq.events.map((ev) => (
                    <li
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-2 last:border-b-0"
                    >
                      <span className="font-medium text-ink">
                        {ev.message ?? ev.note ?? ev.action ?? ev.type}
                      </span>
                      <span className="text-[11px] text-muted">
                        {formatDateTime(ev.createdAt, i18n.language)}
                      </span>
                    </li>
                  ))}
                </ol>
              </Card>
            ) : null}
          </>
        ) : null}
      </AsyncStateView>

      {/* F21 Confirmation dialog before selecting quote */}
      <ConfirmDialog
        open={quoteToSelect !== null}
        onClose={() => setQuoteToSelect(null)}
        loading={selectMutation.isPending}
        title={t('buyer.rfq.selectConfirmTitle')}
        confirmLabel={t('buyer.rfq.selectQuoteAction')}
        onConfirm={() => {
          if (quoteToSelect) selectMutation.mutate(quoteToSelect);
        }}
        description={
          quoteToSelect ? (
            <div className="space-y-3">
              <p>
                {t('buyer.rfq.selectConfirmBody', {
                  price: formatMoney(
                    quoteToSelect.unitPrice,
                    String(quoteToSelect.currency).toUpperCase() === 'CNY'
                      ? Currency.CNY
                      : Currency.VND,
                    i18n.language,
                  ),
                  moq: quoteToSelect.moq,
                  days: quoteToSelect.leadTimeDays,
                })}
              </p>
              <FormField label={t('buyer.rfq.selectNoteLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={selectionNote}
                    onChange={(e) => setSelectionNote(e.target.value)}
                  />
                )}
              </FormField>
            </div>
          ) : null
        }
      />

      <ConfirmDialog
        open={cancelDialogOpen}
        onClose={() => setCancelDialogOpen(false)}
        danger
        loading={cancelMutation.isPending}
        title={t('buyer.rfq.cancelConfirmTitle')}
        description={t('buyer.rfq.cancelConfirmBody')}
        confirmLabel={t('buyer.rfq.cancelRfq')}
        onConfirm={() => cancelMutation.mutate()}
      />
    </div>
  );
}
