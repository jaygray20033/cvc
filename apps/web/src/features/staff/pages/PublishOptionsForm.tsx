import type { CnCompanyFile, CnManualReview } from '@cvc/shared';
import type { CnFulfillment } from '@cvc/shared';
import { type CnPreliminaryPayment } from '@cvc/shared';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';

import { AsyncStateView, Button, Card, CardHeader, Notice, useToast } from '@/components/ui';
import type { PublishedSourcingOption } from '@/features/buyer/api';
import { FilePreview } from '@/features/shared/FilePreview';
import { ApiClientError, apiDownloadBlob, apiRequest } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import type { VnIntakeDetailResponse } from '../vn-intake-api';
import { BuyerMaterials, type Material, SharedMaterials } from './BuyerMaterials';
import { CnFulfillmentSummary } from './CnFulfillmentPanel';
import { CnReviewSummary } from './CnVerification';
import { HandoffRevision } from './HandoffRevision';
import { type Approval, useOfferApproval } from './OfferApproval';
import { PublicationHistory } from './PublicationHistory';
import { QuoteSource } from './QuoteSource';
import { ReadyUpdate } from './ReadyUpdate';
import { RevisionReview, type UpdateReview } from './RevisionReview';
import { SalesPreview, SentOptions } from './SalesPreview';
import {
  type OfferComparison,
  OfferCounts,
  offerState,
  VnOfferComparison,
} from './VnOfferComparison';
import { type Pricing, type PricingEditor, VnPricing } from './VnPricing';
export interface Candidate {
  position?: number;
  approval?: Approval | null;
  reviewFiles?: Material[];
  supplierKey?: string;
  companyFiles?: CnCompanyFile[] | null;
  sentToBuyer?: boolean;
  updatedAfterPublication?: boolean;
  updateReview?: UpdateReview;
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
export type Draft = Pricing & {
  mediaFileIds: string[];
  quoteId: string;
  specs: Array<{ key: string; offered: string }>;
};

export function PublishOptionsForm({ detail }: { detail: VnIntakeDetailResponse }) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const client = useQueryClient();
  const request = detail.customerOriginal;
  const quantity = request.quantityUndetermined ? null : request.quantity;
  const editors = useRef(new Map<string, PricingEditor>());

  const hasPublication = detail.intakeSheet.status === 'PROPOSALS_PUBLISHED';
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
  const readOnly = hasPublication && !candidates.data?.some((q) => !q.sentToBuyer);
  const prepareCompany = useMutation({
    mutationKey: ['buyer-material'],
    mutationFn: async ({ quote, file }: { quote: string; file: string }) =>
      apiRequest<{ id: string }>(
        base +
          '/quotes/' +
          encodeURIComponent(quote) +
          '/materials/' +
          encodeURIComponent(file) +
          '/prepare-company',
        { method: 'POST' },
      ),
    onSuccess: async ({ id }) => {
      await candidates.refetch();
      window.requestAnimationFrame(() =>
        document.getElementById('review-material-' + id)?.scrollIntoView({ block: 'center' }),
      );
    },
    onError: () => pushToast(t('reviewFiles.decisionFailed'), 'error'),
  });
  const downloadCompany = useMutation({
    mutationFn: async ({ endpoint, name }: { endpoint: string; name: string }) => {
      const { url } = await apiRequest<{ url: string }>(endpoint);
      const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw new Error();
      const href = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = href;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 60000);
    },
    onError: () => pushToast(t('reviewFiles.unavailable'), 'error'),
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
  const saving = useIsMutating({ mutationKey: ['buyer-material'] }) > 0;
  const location = useLocation();
  const target = new URLSearchParams(location.search).get('handoff');
  const [opened, setOpened] = useState<{ key: string; id: string }>();
  const active =
    opened?.key === location.key
      ? opened.id
      : candidates.data?.find((q) => target && q.handoffRevision?.optionId === target)?.id;
  const open = (id: string) => setOpened({ key: location.key, id });
  const approvals = useOfferApproval(base, candidates.data ?? [], () => candidates.refetch());
  const selected = approvals.selected.filter((q) => !q.sentToBuyer);
  const [review, setReview] = useState<{
    drafts: Draft[];
    preview: PublishedSourcingOption[];
    previewVersion: string;
  } | null>(null);

  const previewRequest = useMutation({
    mutationFn: async (drafts: Draft[]) =>
      apiRequest<{ options: PublishedSourcingOption[]; previewVersion: string }>(
        base + '/proposal-preview',
        {
          method: 'POST',
          body: { reviewed: true, options: drafts },
        },
      ),
    onSuccess: ({ options, previewVersion }, drafts) =>
      setReview({ preview: options, previewVersion, drafts }),
    onError: () => void candidates.refetch(),
  });
  const reminder = request.preferredReplyChannels
    .filter((c) => c === 'ZALO' || c === 'PHONE')
    .join(', ');
  const publish = useMutation({
    mutationFn: async ({ drafts, previewVersion }: NonNullable<typeof review>) => {
      return apiRequest(base + '/proposals', {
        method: 'POST',
        body: { options: drafts, reviewed: true, previewVersion },
      });
    },
    onError: (err, { drafts }) => {
      if (err instanceof ApiClientError && err.code === 'SOURCING_VERSION_CONFLICT') {
        setReview(null);
        void candidates.refetch();
        void client.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
        pushToast(err.message, 'error');
        return;
      }
      if (!(err instanceof ApiClientError) || err.code !== 'PROPOSAL_PRIVATE_DATA') return;
      const details = err.details;
      if (
        !details ||
        typeof details !== 'object' ||
        !('index' in details) ||
        typeof details.index !== 'number' ||
        !('field' in details) ||
        typeof details.field !== 'string' ||
        details.field === 'specs'
      )
        return;
      const id = drafts[details.index]?.quoteId;
      if (!id) return;
      setReview(null);
      open(id);
      editors.current.get(id)?.rejectPrivate(details.field);
    },
    onSuccess: async () => {
      pushToast(
        t('buyer.rfq.optionsSent') +
          (reminder ? ' · ' + t('buyer.rfq.contactReminder', { channels: reminder }) : ''),
      );
      setReview(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['staff', 'vn-intake'] }),
        client.invalidateQueries({ queryKey: ['staff', 'proposal-candidates', request.requestId] }),
        client.invalidateQueries({ queryKey: ['staff', 'sent-options', base] }),
        client.invalidateQueries({ queryKey: ['publication-files', base] }),
      ]);
    },
  });
  const specs = request.structuredSpecs.filter(
    (s) => (s.label || s.name)?.trim() && s.value?.trim(),
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || readOnly || review || publish.isPending) return;

    if (!selected.length || approvals.busy) return;
    const options = selected.map((q) => q.approval!.approved!);
    if (!previewRequest.isPending) previewRequest.mutate(options);
  }
  return (
    <Card>
      <CardHeader title={t('buyer.rfq.optionHeading')} />
      {(hasPublication || publish.isSuccess || candidates.data?.some((q) => q.sentToBuyer)) && (
        <>
          <SentOptions
            base={base}
            userId={detail.viewerContext.userId}
            quotes={candidates.data ?? []}
            quantity={quantity}
          />
          <PublicationHistory base={base} userId={detail.viewerContext.userId} />
          <SharedMaterials base={base} userId={detail.viewerContext.userId} />
        </>
      )}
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
          hidden={!!review || publish.isPending || !candidates.data?.length}
        >
          {!!candidates.data?.length && <OfferCounts items={candidates.data} />}
          {candidates.data?.map((q, index) => (
            <fieldset
              key={q.id}
              disabled={approvals.busy || previewRequest.isPending}
              className="min-w-0 space-y-2 rounded-lg border border-line p-3 [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>
                    {t('cnSourcing.optionCardHeading', { index: (q.position ?? index) + 1 })}{' '}
                    {q.model}
                  </strong>
                  <span className="rounded bg-surface-alt px-2 py-1 text-sm">
                    {t('vnCompare.' + offerState(q))}
                  </span>
                  {q.sentToBuyer && q.handoffRevision?.pending && (
                    <span>{t('vnCompare.sent')}</span>
                  )}
                  {q.updateReview?.ready ? (
                    <strong className="text-teal">
                      {t('updateReview.pending', {
                        code: String((q.position ?? index) + 1).padStart(2, '0'),
                      })}
                    </strong>
                  ) : (
                    q.updatedAfterPublication &&
                    !q.handoffRevision?.pending && (
                      <strong className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-amber-900">
                        {t('cnRevision.fresh')}
                      </strong>
                    )
                  )}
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
              {q.handoffRevision?.pending && (
                <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900 whitespace-pre-wrap">
                  {t('cnRevision.pending')} · {t('cnRevision.' + q.handoffRevision.pending.field)} —{' '}
                  {q.handoffRevision.pending.reason}
                </p>
              )}
              <label>
                {!readOnly && !q.sentToBuyer && (
                  <input
                    type="checkbox"
                    disabled={q.sentToBuyer || !approvals.approved(q)}
                    checked={selected.includes(q)}
                    onChange={(e) => approvals.select(q.id, e.target.checked)}
                  />
                )}{' '}
                {!q.sentToBuyer && approvals.approved(q) && (
                  <strong className="text-teal">{t('approval.ready')} · </strong>
                )}
                {q.comparison?.preview.name} · {q.quantity} {q.unit} · MOQ {q.moq} · {q.incoterms}
              </label>
              <div hidden={active !== q.id} id={'offer-' + q.id} className="min-w-0 space-y-3">
                {active === q.id && q.supplierKey && !!q.companyFiles?.length && (
                  <section
                    data-testid="vn-company-files"
                    className="rounded border border-line p-3"
                  >
                    <h3 className="font-semibold">{t('cnCompany.internalFiles')}</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {q.companyFiles.map(({ id, group, name }) => {
                        const endpoint =
                          '/api/v1/staff/sourcing-warehouse/suppliers/' +
                          encodeURIComponent(q.supplierKey!) +
                          '/media/' +
                          encodeURIComponent(id);
                        return (
                          <div key={group + id} className="min-w-0 [overflow-wrap:anywhere]">
                            <FilePreview
                              endpoint={endpoint}
                              label={t('cnCompany.' + group) + ' · ' + name}
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={downloadCompany.isPending}
                              onClick={() => downloadCompany.mutate({ endpoint, name })}
                            >
                              {t('common.download')} · {name}
                            </Button>
                            {!readOnly &&
                              !q.sentToBuyer &&
                              q.handoffRevision &&
                              (group === 'factory' || group === 'profile') && (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={saving || prepareCompany.isPending}
                                  data-testid={'stage-' + group}
                                  onClick={() => prepareCompany.mutate({ quote: q.id, file: id })}
                                >
                                  {t('cnCompany.stage')}
                                </Button>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}
                <VnOfferComparison detail={detail} q={q}>
                  {q.handoffRevision && (
                    <HandoffRevision
                      key={q.handoffRevision.pending?.id ?? q.id}
                      info={q.handoffRevision}
                      quote={q}
                      vn
                      onDone={() => approvals.select(q.id, false)}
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
              {q.updateReview?.ready && q.approval?.approved ? (
                active === q.id && (
                  <ReadyUpdate
                    key={q.approval.token}
                    q={q}
                    base={base}
                    quantity={quantity}
                    review={q.updateReview}
                    approved={q.approval.approved}
                    labels={specs.map((s) => s.label || s.name || '')}
                  />
                )
              ) : q.updateReview ? (
                <RevisionReview
                  q={q}
                  base={base}
                  quantity={quantity}
                  active={active === q.id}
                  review={q.updateReview}
                  labels={specs.map((s) => s.label || s.name || '')}
                />
              ) : (
                <VnPricing
                  ref={(editor) => {
                    if (editor) editors.current.set(q.id, editor);
                    else editors.current.delete(q.id);
                  }}
                  quote={q}
                  quantity={quantity}
                  selected={active === q.id}
                  onEdit={() => approvals.change(q, 'pricing')}
                  active={active === q.id}
                  readOnly={readOnly || !!q.sentToBuyer}
                />
              )}
              {active === q.id && !readOnly && !q.sentToBuyer && q.handoffRevision && (
                <BuyerMaterials
                  path={base + '/quotes/' + encodeURIComponent(q.id) + '/materials/'}
                  files={q.reviewFiles ?? []}
                  changedId={q.handoffRevision.history[0]?.fileId}
                />
              )}
              {!readOnly && !q.sentToBuyer && (
                <div
                  hidden={active !== q.id}
                  className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 [&_label]:min-w-0 [&_input]:mt-1 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-line [&_input]:bg-surface [&_input]:p-2"
                >
                  {specs.map((spec, i) => (
                    <label key={i}>
                      {spec.label || spec.name} ({spec.value} {spec.unit}){' '}
                      <input
                        name={q.id + '-spec-' + i}
                        onChange={() => approvals.change(q, 'product')}
                        defaultValue={
                          q.approval?.approved?.specs[i]?.offered ??
                          suggestedSpec(q, spec.label || spec.name || '', spec.value)
                        }
                      />
                    </label>
                  ))}
                </div>
              )}
              {active === q.id && !readOnly && !q.sentToBuyer && (
                <fieldset disabled={saving}>
                  {approvals.panel(q, () => editors.current.get(q.id), specs.length)}
                </fieldset>
              )}
            </fieldset>
          ))}
          {reminder && <p>{t('buyer.rfq.contactReminder', { channels: reminder })}</p>}

          {previewRequest.error && <Notice variant="danger">{previewRequest.error.message}</Notice>}
          {readOnly ? (
            <Notice variant="info">{t('vnIntake.optionsSent')}</Notice>
          ) : (
            <Button
              type="submit"
              loading={previewRequest.isPending}
              disabled={
                saving ||
                approvals.busy ||
                !selected.length ||
                publish.isPending ||
                previewRequest.isPending
              }
            >
              {t('buyer.rfq.reviewOptions')}
            </Button>
          )}
        </form>
        {review && (
          <section className="space-y-4">
            <Notice variant="info" title={t('buyer.rfq.reviewOptions')}>
              {t('buyer.rfq.reviewReminder')}
            </Notice>
            <SalesPreview
              quantity={quantity}
              options={review.preview}
              quotes={candidates.data ?? []}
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
                onClick={() => publish.mutate(review)}
              >
                {review.preview.some((o) => o.status === 'PUBLISHED')
                  ? t('salesPreview.append', { count: review.drafts.length })
                  : t('buyer.rfq.publishOptions')}
              </Button>
            </div>
          </section>
        )}
        {publish.isSuccess && <Notice variant="info">{t('buyer.rfq.optionsSent')}</Notice>}
      </AsyncStateView>
    </Card>
  );
}
