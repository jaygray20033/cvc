import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  EmptyState,
  FormField,
  Input,
  Modal,
  Notice,
  NumberInput,
  StatusBadge,
  Table,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDate, formatMoney } from '@/lib/format';

import { supplierApi, type SupplierRfqItem } from '../api';

function isRfqClosedForQuoting(rfq: SupplierRfqItem): boolean {
  if (rfq.status === 'EXPIRED' || rfq.status === 'CONVERTED' || rfq.status === 'CLOSED') {
    return true;
  }
  if (rfq.status === 'SELECTED') {
    return true;
  }
  if (rfq.expiresAt && new Date(rfq.expiresAt).getTime() <= Date.now()) {
    return true;
  }
  return false;
}

export default function SupplierRequestsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [filterMode, setFilterMode] = useState<'ACTIVE' | 'ALL'>('ACTIVE');
  const [pageError, setPageError] = useState<string | null>(null);

  // Quote modal state
  const [quotingRfq, setQuotingRfq] = useState<SupplierRfqItem | null>(null);
  const [unitPriceRaw, setUnitPriceRaw] = useState('');
  const [currency, setCurrency] = useState<'CNY' | 'VND'>('VND');
  const [moq, setMoq] = useState(100);
  const [leadTimeDays, setLeadTimeDays] = useState(15);
  const [validUntil, setValidUntil] = useState('');
  const [deliveryTerms, setDeliveryTerms] = useState('');
  const [note, setNote] = useState('');

  const requestsQuery = useQuery({
    queryKey: ['supplier', 'requests', filterMode],
    queryFn: ({ signal }) =>
      supplierApi.listRequests(
        {
          status: filterMode === 'ALL' ? 'ALL' : undefined,
          page: 1,
          limit: 50,
        },
        signal,
      ),
  });

  const openQuoteModal = (rfq: SupplierRfqItem) => {
    setQuotingRfq(rfq);
    if (rfq.myQuote) {
      setUnitPriceRaw(String(Number(rfq.myQuote.unitPrice)));
      setCurrency(rfq.myQuote.currency === 'CNY' ? 'CNY' : 'VND');
      setMoq(rfq.myQuote.moq);
      setLeadTimeDays(rfq.myQuote.leadTimeDays);
      setValidUntil(rfq.myQuote.validUntil ? rfq.myQuote.validUntil.slice(0, 10) : '');
      setDeliveryTerms(rfq.myQuote.deliveryTerms ?? '');
      setNote(rfq.myQuote.note ?? '');
    } else {
      setUnitPriceRaw('');
      setCurrency(rfq.currency === 'CNY' ? 'CNY' : 'VND');
      setMoq(Math.min(100, rfq.quantity ?? 100));
      setLeadTimeDays(15);
      setValidUntil('');
      setDeliveryTerms('FOB');
      setNote('');
    }
  };

  const saveQuoteMutation = useMutation({
    mutationFn: () => {
      if (!quotingRfq) throw new Error('Missing RFQ');
      const payload = {
        unitPrice: Number(unitPriceRaw),
        currency,
        moq,
        leadTimeDays,
        validUntil: validUntil ? new Date(`${validUntil}T23:59:59Z`).toISOString() : undefined,
        deliveryTerms: deliveryTerms.trim() || undefined,
        note: note.trim() || undefined,
      };
      if (quotingRfq.myQuote && quotingRfq.myQuote.status === 'SUBMITTED') {
        return supplierApi.updateQuote(quotingRfq.myQuote.id, payload);
      }
      return supplierApi.submitQuote(quotingRfq.id, payload);
    },
    onSuccess: () => {
      setPageError(null);
      setQuotingRfq(null);
      pushToast(t('supplier.requests.quoteSavedToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'requests'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: (quoteId: string) => supplierApi.withdrawQuote(quoteId),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('supplier.requests.quoteWithdrawnToast'));
      void queryClient.invalidateQueries({ queryKey: ['supplier', 'requests'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const items = requestsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('supplier.requests.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('supplier.requests.subtitle')}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={filterMode === 'ACTIVE' ? 'primary' : 'secondary'}
            onClick={() => setFilterMode('ACTIVE')}
          >
            {t('supplier.requests.filterActive')}
          </Button>
          <Button
            size="sm"
            variant={filterMode === 'ALL' ? 'primary' : 'secondary'}
            onClick={() => setFilterMode('ALL')}
          >
            {t('supplier.requests.filterAll')}
          </Button>
        </div>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Card>
        <AsyncStateView
          isLoading={requestsQuery.isLoading}
          error={requestsQuery.error}
          isEmpty={items.length === 0}
          emptyTitle={t('supplier.requests.emptyTitle')}
          onRetry={() => void requestsQuery.refetch()}
        >
          {items.length === 0 ? (
            <EmptyState
              title={t('supplier.requests.emptyTitle')}
              description={t('supplier.requests.emptyBody')}
            />
          ) : (
            <Table
              rowKey={(r) => r.id}
              rows={items}
              columns={[
                {
                  key: 'req',
                  header: 'RFQ',
                  render: (r) => (
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-ink">{r.requestNo}</span>
                        {r.invited ? (
                          <Badge tone="teal">{t('supplier.requests.invitedBadge')}</Badge>
                        ) : (
                          <Badge tone="blue">{t('supplier.requests.categoryMatchBadge')}</Badge>
                        )}
                      </div>
                      <div className="font-bold text-ink">{r.title}</div>
                      {r.content ? <p className="text-xs text-muted">{r.content}</p> : null}
                    </div>
                  ),
                },
                {
                  key: 'qty',
                  header: t('pos.quantityLabel'),
                  align: 'right',
                  render: (r) => (r.quantity !== null ? String(r.quantity) : '—'),
                },
                {
                  key: 'target',
                  header: t('supplier.requests.targetPriceLabel'),
                  align: 'right',
                  render: (r) =>
                    r.targetPrice !== null
                      ? formatMoney(
                          Number(r.targetPrice),
                          r.currency || Currency.VND,
                          i18n.language,
                        )
                      : '—',
                },
                {
                  key: 'expires',
                  header: t('supplier.requests.expiresAtLabel'),
                  render: (r) => (r.expiresAt ? formatDate(r.expiresAt, i18n.language) : '—'),
                },
                {
                  key: 'myQuote',
                  header: t('common.status'),
                  render: (r) => (
                    <div className="space-y-1">
                      <StatusBadge status={r.status} />
                      {r.myQuote ? (
                        <div className="text-xs">
                          <StatusBadge status={r.myQuote.status} />{' '}
                          <span className="font-semibold text-ink">
                            {formatMoney(
                              Number(r.myQuote.unitPrice),
                              r.myQuote.currency,
                              i18n.language,
                            )}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  ),
                },
                {
                  key: 'actions',
                  header: t('common.actions'),
                  align: 'right',
                  render: (r) => {
                    const closed = isRfqClosedForQuoting(r);
                    return (
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button size="sm" disabled={closed} onClick={() => openQuoteModal(r)}>
                            {r.myQuote && r.myQuote.status === 'SUBMITTED'
                              ? t('supplier.requests.editQuoteModal')
                              : t('supplier.requests.openQuoteModal')}
                          </Button>
                          {r.myQuote && r.myQuote.status === 'SUBMITTED' && !closed ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={withdrawMutation.isPending}
                              onClick={() => withdrawMutation.mutate(r.myQuote!.id)}
                            >
                              {t('supplier.requests.withdrawQuoteAction')}
                            </Button>
                          ) : null}
                        </div>
                        {closed ? (
                          <span className="text-[11px] text-amber-700">
                            {t('supplier.requests.expiredDisabledHint')}
                          </span>
                        ) : null}
                      </div>
                    );
                  },
                },
              ]}
            />
          )}
        </AsyncStateView>
      </Card>

      <Modal
        open={Boolean(quotingRfq)}
        onClose={() => setQuotingRfq(null)}
        title={t('supplier.requests.modalTitle', { reqNo: quotingRfq?.requestNo ?? '' })}
      >
        {quotingRfq ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField label={t('supplier.requests.unitPriceLabel')} required>
                {(props) => (
                  <NumberInput
                    {...props}
                    currency={currency === 'CNY' ? Currency.CNY : Currency.VND}
                    value={unitPriceRaw}
                    onChange={setUnitPriceRaw}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.products.currencyLabel')}>
                {(props) => (
                  <select
                    {...props}
                    className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as 'CNY' | 'VND')}
                  >
                    <option value="VND">VND</option>
                    <option value="CNY">CNY</option>
                  </select>
                )}
              </FormField>

              <FormField label={t('supplier.requests.moqInputLabel')} required>
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min={1}
                    max={quotingRfq.quantity ?? 1_000_000}
                    value={moq}
                    onChange={(e) => setMoq(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.requests.leadTimeInputLabel')} required>
                {(props) => (
                  <Input
                    {...props}
                    type="number"
                    min={0}
                    max={365}
                    value={leadTimeDays}
                    onChange={(e) =>
                      setLeadTimeDays(Math.max(0, Math.floor(Number(e.target.value) || 0)))
                    }
                  />
                )}
              </FormField>

              <FormField label={t('supplier.requests.validUntilLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    type="date"
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('supplier.requests.deliveryTermsLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={deliveryTerms}
                    onChange={(e) => setDeliveryTerms(e.target.value)}
                  />
                )}
              </FormField>
            </div>

            <FormField label={t('supplier.requests.noteInputLabel')}>
              {(props) => (
                <Textarea
                  {...props}
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </FormField>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setQuotingRfq(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                disabled={
                  !unitPriceRaw ||
                  Number(unitPriceRaw) <= 0 ||
                  (quotingRfq.quantity !== null && moq > quotingRfq.quantity) ||
                  saveQuoteMutation.isPending
                }
                loading={saveQuoteMutation.isPending}
                onClick={() => saveQuoteMutation.mutate()}
              >
                {t('supplier.requests.submitQuoteAction')}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
