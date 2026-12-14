import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AsyncStateView, Button, Card, CardHeader, Notice, useToast } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime } from '@/lib/format';

import type { VnIntakeDetailResponse } from '../vn-intake-api';
import { QuoteSource } from './QuoteSource';

interface Candidate {
  id: string;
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

export function PublishOptionsForm({ detail }: { detail: VnIntakeDetailResponse }) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const client = useQueryClient();
  const request = detail.customerOriginal;
  const base = `/api/v1/staff/vn-intake/${encodeURIComponent(request.requestId)}`;
  const candidates = useQuery({
    queryKey: ['staff', 'proposal-candidates', request.requestId],
    queryFn: ({ signal }) => apiRequest<Candidate[]>(base + '/proposal-candidates', { signal }),
  });
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const reminder = request.preferredReplyChannels
    .filter((c) => c === 'ZALO' || c === 'PHONE')
    .join(', ');
  const publish = useMutation({
    mutationFn: async (drafts: Array<{ quoteId: string }>) => {
      const options = await Promise.all(
        drafts.map(async (draft) => ({
          ...draft,
          mediaFileIds: await Promise.all(
            (files[draft.quoteId] ?? []).map(
              async (file) => (await uploadPlatformFile(file, 'general')).fileId,
            ),
          ),
        })),
      );
      return apiRequest(base + '/proposals', { method: 'POST', body: { options } });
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
    const data = new FormData(event.currentTarget);
    const options = selected.map((id) => ({
      quoteId: id,
      priceCny: data.get(id + '-price'),
      exchangeRate: data.get(id + '-rate'),
      notes: data.get(id + '-notes'),
      specs: specs.map((_, i) => ({
        key: 'spec_' + (i + 1),
        offered: data.get(id + '-spec-' + i),
      })),
    }));
    publish.mutate(options);
  }
  return (
    <Card>
      <CardHeader title={t('buyer.rfq.optionHeading')} />
      <AsyncStateView
        isLoading={candidates.isLoading}
        error={candidates.error}
        onRetry={() => void candidates.refetch()}
      >
        <form onSubmit={submit} className="space-y-3">
          {candidates.data?.map((q) => (
            <fieldset key={q.id} className="space-y-2 rounded border p-3">
              <label>
                <input
                  type="checkbox"
                  checked={selected.includes(q.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, q.id] : selected.filter((id) => id !== q.id),
                    )
                  }
                />{' '}
                {q.warehouseSupplier.legalNameZh} · {q.unitPriceCny} CNY · MOQ {q.moq} ·{' '}
                {q.incoterms}
              </label>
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
                    ? t('cnSourcing.quoteFilesCount', { count: q.quoteAttachmentFileIds.length })
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p>{[q.warrantyTerms, q.specDiffNotes].filter(Boolean).join(' · ')}</p>
              {selected.includes(q.id) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label>
                    {t('buyer.rfq.colUnitPrice')} (CNY){' '}
                    <input
                      name={q.id + '-price'}
                      required
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      defaultValue={q.unitPriceCny}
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
                      <input name={q.id + '-spec-' + i} required defaultValue={spec.value} />
                    </label>
                  ))}
                  <label>
                    {t('buyer.rfq.advice')} <textarea name={q.id + '-notes'} maxLength={2000} />
                  </label>
                </div>
              )}
            </fieldset>
          ))}
          {reminder && <p>{t('buyer.rfq.contactReminder', { channels: reminder })}</p>}
          {publish.error && <Notice variant="danger">{publish.error.message}</Notice>}
          <Button type="submit" disabled={!selected.length || publish.isPending}>
            {t('buyer.rfq.publishOptions')}
          </Button>
        </form>
      </AsyncStateView>
    </Card>
  );
}
