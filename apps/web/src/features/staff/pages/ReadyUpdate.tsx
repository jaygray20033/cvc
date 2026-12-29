import { quoteTotal, vnUnitPrice } from '@cvc/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useToast } from '@/components/ui';
import { apiRequest } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';

import type { Candidate, Draft } from './PublishOptionsForm';
import type { UpdateReview } from './RevisionReview';

export function ReadyUpdate({
  q,
  base,
  quantity,
  review,
  labels,
  approved,
}: {
  q: Candidate;
  base: string;
  quantity: number | null;
  review: UpdateReview;
  labels: string[];
  approved: Draft;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const { pushToast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const code = String((q.position ?? 0) + 1).padStart(2, '0');
  const action = useMutation({
    mutationFn: (mode: 'send' | 'edit') => {
      const token = q.approval?.token;
      if (mode === 'send')
        return apiRequest(base + '/proposal-updates', {
          method: 'POST',
          body: { token, quoteId: q.id, confirmed: true },
        });
      const { quoteId, priceCny, exchangeRate, specs, notes, terms } = approved;
      return apiRequest(base + '/proposal-update-drafts', {
        method: 'POST',
        body: {
          token,
          option: { quoteId, priceCny, exchangeRate, specs, notes, terms },
          extraSpecs: review.draft?.extraSpecs ?? [],
        },
      });
    },
    onSuccess: (_, mode) => {
      if (mode === 'send') pushToast(t('updateReview.sent', { code }));
    },
    onSettled: async () => {
      await Promise.all(
        [
          ['staff', 'proposal-candidates'],
          ['staff', 'vn-intake'],
          ['staff', 'sent-options', base],
          ['publication-files', base],
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
  const money = (v: string) => formatMoney(v, 'VND', i18n.language, 2, 2);
  const rows = (o: Draft) => {
    const u = vnUnitPrice(o.priceCny, o.exchangeRate)!;
    return [
      formatMoney(o.priceCny, 'CNY', i18n.language, 4),
      o.exchangeRate,
      money(u),
      ...(quantity === null ? [] : [money(quoteTotal(u, quantity, 2)!)]),
      String(o.terms.moq),
      String(o.terms.leadTimeDays),
      o.terms.incoterms,
      o.terms.deliveryConditions,
      o.terms.paymentTerms,
      o.terms.warrantyTerms,
      o.notes,
    ];
  };
  const titles = [
    t('buyer.rfq.buyerPrice'),
    t('salesPreview.rate'),
    t('buyer.rfq.estimatedVnd'),
    ...(quantity === null ? [] : [t('buyer.rfq.goodsTotal')]),
    t('buyer.rfq.colMoq'),
    t('cnSourcing.leadTimeDaysLabel'),
    'Incoterms',
    t('vnPrice.deliveryConditions'),
    t('vnPrice.paymentTerms'),
    t('buyer.rfq.warranty'),
    t('buyer.rfq.advice'),
  ];
  const old = rows(review.sent),
    next = rows(approved);
  for (const [i, s] of approved.specs.entries()) {
    titles.push(labels[i] ?? s.key);
    old.push(review.sent.specs.find((x) => x.key === s.key)?.offered ?? '');
    next.push(s.offered);
  }
  const extra = review.draft?.extraSpecs ?? [];
  for (const name of new Set([...(review.sentExtras ?? []), ...extra].map((s) => s.name))) {
    titles.push(name);
    old.push(review.sentExtras?.find((s) => s.name === name)?.value ?? '');
    next.push(extra.find((s) => s.name === name)?.value ?? '');
  }
  const files = approved.mediaFileIds ?? [];
  return (
    <fieldset
      disabled={action.isPending || action.isSuccess}
      className="min-w-0 space-y-3 rounded-lg border border-teal p-3 text-sm [overflow-wrap:anywhere]"
    >
      <legend className="font-semibold text-teal">{t('updateReview.pending', { code })}</legend>
      <table className="w-full table-fixed text-left max-sm:block max-sm:[&_thead]:block max-sm:[&_tbody]:block max-sm:[&_tr]:grid max-sm:[&_tr]:grid-cols-2 max-sm:[&_tbody_th]:col-span-2 max-sm:[&_td]:p-1 max-sm:[&_td]:text-xs max-sm:[&_tr]:border-b max-sm:[&_tr]:border-line">
        <thead>
          <tr>
            <th className="max-sm:sr-only">{t('cnRevision.field')}</th>
            <th className="p-1">{t('updateReview.received')}</th>
            <th className="p-1">{t('updateReview.next')}</th>
          </tr>
        </thead>
        <tbody>
          {titles.map((label, i) => (
            <tr key={i} className={old[i] !== next[i] ? 'bg-amber-50 text-amber-950' : ''}>
              <th scope="row" className="p-2">
                {label}
              </th>
              <td className="p-2">{old[i] || '—'}</td>
              <td className="p-2">{next[i] || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <strong>{t('material.title', { count: files.length })}</strong>
      <ol>
        {files.map((id) => {
          const index = q.reviewFiles?.findIndex((f) => f.id === id) ?? -1;
          const file = q.reviewFiles?.[index];
          return file ? (
            <li key={id}>
              {t('material.file', { index: index + 1 })} · {t('cnProduct.' + file.group)}
            </li>
          ) : null;
        })}
      </ol>
      {action.isError && <p role="alert">{t('cnRevision.failed')}</p>}
      {confirm && <p className="font-semibold">{t('updateReview.confirm', { code })}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-md border border-line px-3 py-2"
          onClick={() => (confirm ? setConfirm(false) : action.mutate('edit'))}
        >
          {t(confirm ? 'cnRevision.cancel' : 'updateReview.edit')}
        </button>
        <button
          type="button"
          className="rounded-md bg-teal px-3 py-2 text-white"
          onClick={() => (confirm ? action.mutate('send') : setConfirm(true))}
        >
          {t(confirm ? 'updateReview.send' : 'updateReview.review')}
        </button>
      </div>
    </fieldset>
  );
}
