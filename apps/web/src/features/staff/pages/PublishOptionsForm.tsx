import type { CnManualReview } from '@cvc/shared';
import type { CnFulfillment } from '@cvc/shared';
import { type CnPreliminaryPayment, isCnQuotePrice } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';

import { AsyncStateView, Button, Card, CardHeader, Notice, useToast } from '@/components/ui';
import type { PublishedSourcingOption } from '@/features/buyer/api';
import { OptionsComparison } from '@/features/buyer/components/PublishedOptionsTable';
import { apiDownloadBlob, apiRequest } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';

import type { VnIntakeDetailResponse } from '../vn-intake-api';
import { CnFulfillmentSummary } from './CnFulfillmentPanel';
import { CnTermsSummary } from './CnTerms';
import { CnReviewSummary } from './CnVerification';
import { HandoffRevision } from './HandoffRevision';
import { QuoteSource } from './QuoteSource';
import {
  type OfferComparison,
  OfferCounts,
  offerState,
  VnOfferComparison,
} from './VnOfferComparison';
export interface Candidate {
  supplierKey?: string;
  sentToBuyer?: boolean;
  comparison?: OfferComparison;
  handoffRevision?: import('@cvc/shared').CnRevisionInfo | null;
  batch?: { id: string; revision: number; position: number; handoffNotes: string | null } | null;
  model?: string | null;
  manualReview?: CnManualReview | null;
  fulfillment?: CnFulfillment | null;
  deliveryPlace?: string | null;
  preliminaryPayment?: CnPreliminaryPayment | null;
  specMatchStatus?: string;
  actualDetails?: string | null;
  id: string;
  quantity: number;
  unit: string;
  identityReviewRequired: boolean;
  anonymizedSupplierSummary: PublishedSourcingOption['anonymizedSupplierSummary'];
  unitPriceCny: string;
  exchangeRateVnd: string | null;
  moq: number;
  incoterms: string;
  leadTimeDays: number | null;
  warrantyTerms: string | null;
  specDiffNotes: string | null;
  warehouseSupplier: { legalNameZh: string };
  sourceChannel: string | null;
  sourceNote: string | null;
  validUntil: string | null;
  quotedByUser: { profile: { displayName: string } | null } | null;
  quotedAt: string;
  quoteAttachmentFileIds: string[] | null;
}

function suggestedSpec(q: Candidate, label: string, requested?: string) {
  const index =
    q.comparison?.specs.findIndex((row) => row.label === label && row.requested === requested) ??
    -1;
  return index < 0 ? requested : (q.comparison?.preview.specs[index] ?? '');
}
type Draft = {
  quoteId: string;
  priceCny: string;
  exchangeRate: string;
  notes: string;
  specs: Array<{ key: string; offered: string }>;
};

// Mirror the API's decimal multiplication and half-up rounding to two VND decimals.
function priceVnd(price: string, rate: string) {
  function scaled(value: string, places: number) {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(places, '0'));
  }
  const cents = (scaled(price, 4) * scaled(rate, 2) + 5000n) / 10000n;
  return String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
}

export function PublishOptionsForm({ detail }: { detail: VnIntakeDetailResponse }) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const client = useQueryClient();
  const request = detail.customerOriginal;
  const readOnly = detail.intakeSheet.status === 'PROPOSALS_PUBLISHED';
  const base = `/api/v1/staff/vn-intake/${encodeURIComponent(request.requestId)}`;
  const candidates = useQuery({
    queryKey: [
      'staff',
      'proposal-candidates',
      request.requestId,
      detail.viewerContext.userId,
      detail.intakeSheet.version,
    ],
    queryFn: ({ signal }) => apiRequest<Candidate[]>(base + '/proposal-candidates', { signal }),
  });
  const downloadQuote = useMutation({
    mutationFn: async (path: string) => {
      const { url, mime } = await apiRequest<{ url: string; mime: string }>(base + path);
      const { blob } = await apiDownloadBlob(url);
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      const ext = mime.endsWith('.sheet')
        ? 'xlsx'
        : mime.endsWith('ms-excel')
          ? 'xls'
          : mime.split('/')[1];
      link.download = 'quote.' + ext;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    },
    onError: () => pushToast(t('cnFulfillment.downloadError'), 'error'),
  });
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const location = useLocation();
  const target = new URLSearchParams(location.search).get('handoff');
  const [opened, setOpened] = useState<{ key: string; id: string }>();
  const active =
    opened?.key === location.key
      ? opened.id
      : candidates.data?.find((q) => target && q.handoffRevision?.optionId === target)?.id;
  const open = (id: string) => setOpened({ key: location.key, id });
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<{
    drafts: Draft[];
    preview: PublishedSourcingOption[];
  } | null>(null);
  const [error, setError] = useState('');
  const [uploads] = useState(() => new WeakMap<File, string>());
  async function upload(file: File) {
    const id = uploads.get(file) ?? (await uploadPlatformFile(file, 'general')).fileId;
    uploads.set(file, id);
    for (let n = 0; n < 20; n++) {
      const result = await apiRequest<{ scanStatus: string }>(
        '/api/v1/files/' + encodeURIComponent(id),
      );
      if (result.scanStatus === 'CLEAN') return id;
      if (!['NOT_SCANNED', 'PENDING'].includes(result.scanStatus)) break;
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    throw new Error(t('buyer.rfq.checkUpload'));
  }
  const reminder = request.preferredReplyChannels
    .filter((c) => c === 'ZALO' || c === 'PHONE')
    .join(', ');
  const publish = useMutation({
    mutationFn: async (drafts: Draft[]) => {
      const options = await Promise.all(
        drafts.map(async (draft) => ({
          ...draft,
          mediaFileIds: await Promise.all((files[draft.quoteId] ?? []).map(upload)),
        })),
      );
      return apiRequest(base + '/proposals', { method: 'POST', body: { options, reviewed: true } });
    },
    onSuccess: () => {
      pushToast(
        t('buyer.rfq.optionsSent') +
          (reminder ? ' · ' + t('buyer.rfq.contactReminder', { channels: reminder }) : ''),
      );
      void client.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
  });
  const specs = request.structuredSpecs.filter(
    (s) => (s.label || s.name)?.trim() && s.value?.trim(),
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || review || publish.isPending || publish.isSuccess) return;
    setError('');
    const data = new FormData(event.currentTarget);
    const read = (name: string) => String(data.get(name) ?? '').trim();
    if (
      selected.some(
        (id) => !candidates.data?.some((q) => q.id === id && !q.handoffRevision?.pending),
      )
    ) {
      setError(t('vnCompare.stale'));
      return;
    }
    const options = selected.map((id) => ({
      quoteId: id,
      priceCny: read(id + '-price'),
      exchangeRate: read(id + '-rate'),
      notes: read(id + '-notes'),
      specs: specs.map((_, i) => ({
        key: 'spec_' + (i + 1),
        offered: read(id + '-spec-' + i),
      })),
    }));
    if (
      !options.length ||
      options.some(
        (o) =>
          !isCnQuotePrice(o.priceCny) ||
          !/^\d{1,10}(?:\.\d{1,2})?$/.test(o.exchangeRate) ||
          !/[1-9]/.test(o.exchangeRate),
      )
    ) {
      setError(t('buyer.rfq.checkAmounts'));
      return;
    }
    const preview: PublishedSourcingOption[] = options.map((draft, index) => {
      const q = candidates.data!.find((c) => c.id === draft.quoteId)!;
      return {
        id: q.id,
        status: 'DRAFT',
        optionLabel: t('cnSourcing.optionCardHeading', { index: index + 1 }),
        displayUnitPriceCny: draft.priceCny,
        displayUnitPriceVnd: priceVnd(draft.priceCny, draft.exchangeRate),
        moq: q.moq,
        incoterms: q.incoterms,
        leadTimeDays: q.leadTimeDays,
        warrantyTerms: q.warrantyTerms,
        cvcAdvisorNotes: draft.notes,
        anonymizedSupplierSummary: q.anonymizedSupplierSummary,
        specComparisonRows: specs.map((s, i) => ({
          key: draft.specs[i].key,
          label: s.label || s.name || '',
          requested: s.value!.trim(),
          offered: draft.specs[i].offered,
          unit: s.unit || '',
          matches: s.value!.trim() === draft.specs[i].offered,
        })),
      };
    });
    setReview({ drafts: options, preview });
  }
  return (
    <Card>
      <CardHeader title={t('buyer.rfq.optionHeading')} />
      <AsyncStateView
        isLoading={candidates.isLoading}
        error={candidates.error}
        onRetry={() => void candidates.refetch()}
      >
        {candidates.data?.length === 0 && (
          <Notice variant="info">{t('buyer.rfq.compareEmpty')}</Notice>
        )}
        <form
          onSubmit={submit}
          className="space-y-3"
          hidden={!!review || publish.isSuccess || !candidates.data?.length}
        >
          {!!candidates.data?.length && <OfferCounts items={candidates.data} />}
          {candidates.data?.map((q, index) => (
            <fieldset
              key={q.id}
              className="min-w-0 space-y-2 rounded-lg border border-line p-3 [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>
                    {t('cnSourcing.optionCardHeading', { index: index + 1 })} {q.model}
                  </strong>
                  <span className="rounded bg-surface-alt px-2 py-1 text-sm">
                    {t('vnCompare.' + offerState(q))}
                  </span>
                </div>
                <button
                  type="button"
                  className="rounded-md border border-teal px-3 py-2 text-sm font-medium text-teal"
                  aria-expanded={active === q.id}
                  aria-controls={'offer-' + q.id}
                  onClick={() => open(active === q.id ? '' : q.id)}
                >
                  {t(active === q.id ? 'vnCompare.close' : 'vnCompare.open')}
                </button>
              </div>
              <label>
                {!readOnly && (
                  <input
                    type="checkbox"
                    disabled={!!q.handoffRevision?.pending}
                    checked={selected.includes(q.id)}
                    onChange={(e) => {
                      if (e.target.checked) open(q.id);
                      if (!e.target.checked) setFiles((prev) => ({ ...prev, [q.id]: [] }));
                      setSelected(
                        e.target.checked
                          ? [...selected, q.id]
                          : selected.filter((id) => id !== q.id),
                      );
                    }}
                  />
                )}{' '}
                {q.comparison?.preview.name && q.comparison.preview.name + ' · '}
                {t('buyer.rfq.internalCost')} {formatMoney(q.unitPriceCny, 'CNY', i18n.language, 4)}{' '}
                · {q.quantity} {q.unit} · MOQ {q.moq} · {q.incoterms}
              </label>
              <div hidden={active !== q.id} id={'offer-' + q.id} className="min-w-0 space-y-3">
                <VnOfferComparison detail={detail} q={q}>
                  {q.handoffRevision && (
                    <HandoffRevision
                      key={q.handoffRevision.pending?.id ?? q.id}
                      info={q.handoffRevision}
                      quote={q}
                      vn
                      onDone={() => setSelected((prev) => prev.filter((id) => id !== q.id))}
                    />
                  )}
                  {q.batch && (
                    <div className="text-sm text-teal">
                      <strong>
                        {t('cnBatch.batch')} #{q.batch.revision} · {q.batch.position + 1}
                      </strong>{' '}
                      {q.model}
                      {q.batch.handoffNotes && (
                        <p className="whitespace-pre-wrap">{q.batch.handoffNotes}</p>
                      )}
                    </div>
                  )}
                  <CnTermsSummary quote={q} />
                  <CnFulfillmentSummary value={q.fulfillment} />
                  <CnReviewSummary review={q.manualReview} />
                  {q.identityReviewRequired && (
                    <Notice variant="warning">{t('cnSourcing.reviewIdentity')}</Notice>
                  )}
                  <p className="text-sm text-muted">
                    {[
                      q.anonymizedSupplierSummary?.province,
                      q.anonymizedSupplierSummary?.establishedYear,
                      q.anonymizedSupplierSummary?.factoryScale,
                      q.anonymizedSupplierSummary?.certificationsSummary,
                      q.anonymizedSupplierSummary?.legalVerified ? t('buyer.rfq.verified') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {q.specMatchStatus === 'NEEDS_REVIEW' && (
                    <div className="rounded border border-amber-400 p-2 [overflow-wrap:anywhere]">
                      <strong>{t('cnSourcing.specMatchNEEDS_REVIEW')}</strong>
                      <p className="whitespace-pre-wrap">{q.actualDetails}</p>
                    </div>
                  )}
                  <QuoteSource channel={q.sourceChannel} note={q.sourceNote} />
                  {q.validUntil && (
                    <p>
                      {t('cnSourcing.validUntil')} {q.validUntil.slice(0, 10)}
                    </p>
                  )}
                  <p className="text-xs text-muted">
                    {[
                      q.quotedByUser?.profile?.displayName,
                      q.quotedAt && formatDateTime(q.quotedAt, i18n.language),
                      q.quoteAttachmentFileIds?.length
                        ? t('cnSourcing.quoteFilesCount', {
                            count: q.quoteAttachmentFileIds.length,
                          })
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {q.quoteAttachmentFileIds?.map((id, i) => (
                    <Button
                      key={id}
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={downloadQuote.isPending}
                      onClick={() =>
                        downloadQuote.mutate(
                          '/quotes/' +
                            encodeURIComponent(q.id) +
                            '/files/' +
                            encodeURIComponent(id),
                        )
                      }
                    >
                      {t('cnFulfillment.download')} {i + 1}
                    </Button>
                  ))}
                  <p>{[q.warrantyTerms, q.specDiffNotes].filter(Boolean).join(' · ')}</p>
                </VnOfferComparison>
              </div>
              {selected.includes(q.id) && (
                <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 [&_label]:min-w-0 [&_input]:mt-1 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-line [&_input]:bg-surface [&_input]:p-2">
                  <label>
                    {t('buyer.rfq.buyerPrice')} (CNY){' '}
                    <input
                      name={q.id + '-price'}
                      required
                      type="number"
                      step="0.0001"
                      min="0.0001"
                    />
                  </label>
                  <label>
                    VND / CNY{' '}
                    <input
                      name={q.id + '-rate'}
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      defaultValue={q.exchangeRateVnd ?? ''}
                    />
                  </label>
                  <label>
                    {t('buyer.rfq.proposalMedia')}{' '}
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) =>
                        setFiles({ ...files, [q.id]: Array.from(e.target.files ?? []) })
                      }
                    />
                  </label>
                  {specs.map((spec, i) => (
                    <label key={i}>
                      {spec.label || spec.name} ({spec.value} {spec.unit}){' '}
                      <input
                        name={q.id + '-spec-' + i}
                        required
                        defaultValue={suggestedSpec(q, spec.label || spec.name || '', spec.value)}
                      />
                    </label>
                  ))}
                  <label>
                    {t('buyer.rfq.advice')}{' '}
                    <textarea
                      className="mt-1 w-full rounded-md border border-line bg-surface p-2"
                      name={q.id + '-notes'}
                      maxLength={2000}
                    />
                  </label>
                </div>
              )}
            </fieldset>
          ))}
          {reminder && <p>{t('buyer.rfq.contactReminder', { channels: reminder })}</p>}
          {error && <Notice variant="danger">{error}</Notice>}
          {readOnly ? (
            <Notice variant="info">{t('vnIntake.optionsSent')}</Notice>
          ) : (
            <Button type="submit" disabled={!selected.length || publish.isPending}>
              {t('buyer.rfq.reviewOptions')}
            </Button>
          )}
        </form>
        {review && !publish.isSuccess && (
          <section className="space-y-4">
            <Notice variant="info" title={t('buyer.rfq.reviewOptions')}>
              {t('buyer.rfq.reviewReminder')}
            </Notice>
            <OptionsComparison
              quantity={request.quantity}
              options={review.preview}
              fileNames={Object.fromEntries(
                Object.entries(files).map(([id, list]) => [id, list.map((file) => file.name)]),
              )}
            />
            {publish.error && <Notice variant="danger">{publish.error.message}</Notice>}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={publish.isPending}
                onClick={() => {
                  setReview(null);
                  publish.reset();
                }}
              >
                {t('common.edit')}
              </Button>
              <Button
                type="button"
                loading={publish.isPending}
                disabled={publish.isPending}
                onClick={() => publish.mutate(review.drafts)}
              >
                {t('buyer.rfq.publishOptions')}
              </Button>
            </div>
          </section>
        )}
        {publish.isSuccess && <Notice variant="info">{t('buyer.rfq.optionsSent')}</Notice>}
      </AsyncStateView>
    </Card>
  );
}
